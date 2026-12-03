import { describe, it, expect, beforeEach, afterEach } from "vite-plus/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { projectConfigPath, projectNotesDir } from "@foretext/core";
import notePlugin from "../src/opencode/index.js";
import { noteAddTool, noteEditTool } from "../src/pi/tools.js";
import { Value } from "typebox/value";

/* ------------------------------- fixtures ------------------------------- */

const seedEntry = (
  root: string,
  id: string,
  title: string,
  type = "note",
  aliases: string[] = [],
): void => {
  const fm = [
    `id: "${id}"`,
    `title: ${JSON.stringify(title)}`,
    `type: ${type}`,
    "tags: []",
    ...(aliases.length > 0 ? [`aliases: ${JSON.stringify(aliases)}`] : []),
    "scope: project",
    "created: 2026-08-16T10:00:00.000Z",
    "updated: 2026-08-16T10:00:00.000Z",
  ].join("\n");
  fs.writeFileSync(
    path.join(projectNotesDir(root), `${id}-entry.md`),
    `---\n${fm}\n---\nBody of ${title}\n`,
  );
};

const mkProject = (): string => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-oc-"));
  fs.mkdirSync(projectNotesDir(tmp), { recursive: true });
  fs.writeFileSync(
    projectConfigPath(tmp),
    JSON.stringify({ version: 1, tracked: true, defaultType: "note" }),
  );
  return tmp;
};

interface AnyTool {
  description: string;
  args: Record<string, unknown>;
  execute: (
    args: unknown,
    context: { directory: string },
  ) => Promise<{
    title?: string;
    output: string;
    metadata?: Record<string, unknown>;
  }>;
}

const loadTools = async (): Promise<Record<string, AnyTool>> => {
  const hooks = (await notePlugin({} as Parameters<typeof notePlugin>[0])) as {
    tool: Record<string, AnyTool>;
  };
  return hooks.tool;
};

const execute = (tool: AnyTool, args: unknown, directory = process.cwd()) =>
  tool.execute(args, { directory });

interface ToolEnv {
  origCwd: string;
  origHome: string | undefined;
  tmp: string;
  home: string;
}

const enterProject = (): ToolEnv => {
  const env: ToolEnv = {
    origCwd: process.cwd(),
    origHome: process.env.HOME,
    tmp: mkProject(),
    home: fs.mkdtempSync(path.join(os.tmpdir(), "foretext-ochome-")),
  };
  process.chdir(env.tmp);
  process.env.HOME = env.home;
  return env;
};

const leaveProject = (env: ToolEnv): void => {
  process.chdir(env.origCwd);
  if (env.origHome === undefined) {
    delete process.env.HOME;
  } else {
    process.env.HOME = env.origHome;
  }
  fs.rmSync(env.tmp, { recursive: true, force: true });
  fs.rmSync(env.home, { recursive: true, force: true });
};

/* ------------------------------- tests ------------------------------- */

describe("note opencode plugin / registration", () => {
  it("registers the five note tools", async () => {
    const tools = await loadTools();
    expect(Object.keys(tools)).toEqual([
      "foretext_context",
      "foretext_search",
      "foretext_show",
      "foretext_add",
      "foretext_edit",
    ]);
    for (const tool of Object.values(tools)) {
      expect(tool.description.length).toBeGreaterThan(40);
      expect(tool.args).toBeDefined();
    }
  });

  it("schemas expose the expected params", async () => {
    const tools = await loadTools();
    expect(Object.keys(tools.foretext_context.args)).toEqual([
      "scope",
      "limit",
      "offset",
      "tokens",
    ]);
    expect(
      z
        .object(tools.foretext_search.args as Record<string, z.ZodType>)
        .safeParse({ query: "auth", explain: true }).success,
    ).toBe(true);
    expect(
      z
        .object(tools.foretext_search.args as Record<string, z.ZodType>)
        .safeParse({ query: "auth", explain: "true" }).success,
    ).toBe(false);
    expect(Object.keys(tools.foretext_search.args)).toContain("query");
    expect(Object.keys(tools.foretext_show.args)).toContain("id");
    expect(Object.keys(tools.foretext_add.args)).toEqual([
      "title",
      "body",
      "type",
      "scope",
      "tags",
      "pinned",
      "status",
      "supersedes",
      "reviewAfter",
      "expires",
      "sourceType",
      "sourceRef",
      "related",
      "aliases",
      "confirmWrite",
      "allowSecrets",
    ]);
    expect(Object.keys(tools.foretext_edit.args)).toEqual([
      "id",
      "scope",
      "title",
      "type",
      "tags",
      "body",
      "pinned",
      "author",
      "status",
      "supersedes",
      "reviewAfter",
      "expires",
      "sourceType",
      "sourceRef",
      "related",
      "aliases",
      "confirmWrite",
      "allowSecrets",
    ]);
  });
});

describe("note opencode plugin / tool execution", () => {
  let env: ToolEnv;
  beforeEach(() => {
    env = enterProject();
  });
  afterEach(() => {
    leaveProject(env);
  });

  it("foretext_context returns the digest with metadata", async () => {
    seedEntry(env.tmp, "0001", "Use pnpm catalogs", "decision");
    const tools = await loadTools();

    const res = await execute(tools.foretext_context, {});
    expect(res.output).toContain("Use pnpm catalogs");
    expect(res.metadata).toMatchObject({ total: 1, isError: false });

    const bounded = await execute(tools.foretext_context, { tokens: 512 });
    expect(bounded.output).toContain("Use pnpm catalogs");
    expect(bounded.metadata).toMatchObject({
      total: 1,
      isError: false,
      budget: { requested: 512, used: Buffer.byteLength(bounded.output), shown: 1 },
    });
  });

  it("resolves project scope from the tool context directory, not process.cwd()", async () => {
    seedEntry(env.tmp, "0001", "Context workspace entry", "decision");
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-oc-other-"));
    process.chdir(other);
    try {
      const tools = await loadTools();
      const res = await execute(tools.foretext_context, { scope: "project" }, env.tmp);
      expect(res.output).toContain("Context workspace entry");
      expect(res.metadata).toMatchObject({ total: 1, isError: false });
    } finally {
      process.chdir(env.tmp);
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it("foretext_search finds entries by keyword", async () => {
    seedEntry(env.tmp, "0001", "Auth uses JWT");
    const tools = await loadTools();

    const res = await execute(tools.foretext_search, { query: "auth" });
    expect(res.output).toContain("Auth uses JWT");
    expect(res.metadata).toMatchObject({ total: 1, isError: false });
  });

  it("foretext_add writes, then foretext_context lists the new entry", async () => {
    const tools = await loadTools();

    const res = await execute(tools.foretext_add, {
      title: "Chose Vitest over Jest",
      body: "native ESM support",
      type: "decision",
      tags: ["testing"],
    });
    expect(res.metadata?.isError).toBe(false);
    expect(fs.existsSync(res.metadata?.path as string)).toBe(true);

    const digest = await execute(tools.foretext_context, {});
    expect(digest.output).toContain("Chose Vitest over Jest");
  });

  it("foretext_add passes lifecycle params through to the store", async () => {
    const tools = await loadTools();

    const res = await execute(tools.foretext_add, {
      title: "Recorded with lifecycle",
      body: "b",
      status: "superseded",
      reviewAfter: "2026-01-01T00:00:00.000Z",
      sourceType: "file",
      sourceRef: "docs/a.md",
    });
    expect(res.metadata?.isError).toBe(false);
    const content = fs.readFileSync(res.metadata?.path as string, "utf8");
    expect(content).toContain("status: superseded");
    expect(content).toContain("reviewAfter: 2026-01-01T00:00:00.000Z");
    expect(content).toContain("sourceType: file");
  });

  it("foretext_edit replaces ordinary fields including pinned and author", async () => {
    seedEntry(env.tmp, "0001", "Original title");
    const tools = await loadTools();

    const res = await execute(tools.foretext_edit, {
      id: "0001",
      title: "Edited title",
      type: "decision",
      tags: ["edited"],
      body: "Edited body",
      pinned: true,
      author: "New Author",
    });
    expect(res.metadata?.isError).toBe(false);
    expect(res.output).toContain("Edited title");
    expect(res.metadata).toMatchObject({ id: "0001", scope: "project", type: "decision" });
    const content = fs.readFileSync(res.metadata?.path as string, "utf8");
    expect(content).toContain("Edited body");
    expect(content).toMatch(/^type: decision$/m);
    expect(content).toMatch(/^pinned: true$/m);
    expect(content).toMatch(/^author: New Author$/m);
    expect(fs.existsSync(path.join(projectNotesDir(env.tmp), "0001-entry.md"))).toBe(false);
  });

  it("foretext_edit sets, changes, and clears all six lifecycle fields", async () => {
    seedEntry(env.tmp, "0001", "Lifecycle target");
    // ENG-17 R5: supersedes targets must exist; R1: re-pointing is rejected,
    // so the change step clears the link before setting the new target.
    seedEntry(env.tmp, "0002", "First target");
    seedEntry(env.tmp, "0003", "Second target");
    const tools = await loadTools();
    const keys = ["status", "supersedes", "reviewAfter", "expires", "sourceType", "sourceRef"];
    const fileOf = async (params: Record<string, unknown>): Promise<string> => {
      const res = await execute(tools.foretext_edit, params);
      expect(res.metadata?.isError).toBe(false);
      return res.metadata?.path as string;
    };

    const setFile = await fileOf({
      id: "0001",
      status: "active",
      supersedes: "0002",
      reviewAfter: "2027-01-01T00:00:00.000Z",
      expires: "2027-06-01T00:00:00.000Z",
      sourceType: "file",
      sourceRef: "docs/a.md",
    });
    let content = fs.readFileSync(setFile, "utf8");
    expect(content).toMatch(/^status: active$/m);
    expect(content).toMatch(/^supersedes: "0002"$/m);
    expect(content).toMatch(/^reviewAfter: 2027-01-01T00:00:00\.000Z$/m);
    expect(content).toMatch(/^expires: 2027-06-01T00:00:00\.000Z$/m);
    expect(content).toMatch(/^sourceType: file$/m);
    expect(content).toMatch(/^sourceRef: docs\/a\.md$/m);

    // clear only the link, then establish the new target (R1: no repointing)
    await fileOf({ id: "0001", supersedes: null });
    const changeFile = await fileOf({
      id: "0001",
      status: "archived",
      supersedes: "0003",
      reviewAfter: "2028-01-01T00:00:00.000Z",
      expires: "2028-06-01T00:00:00.000Z",
      sourceType: "url",
      sourceRef: "https://example.com/a",
    });
    content = fs.readFileSync(changeFile, "utf8");
    expect(content).toMatch(/^status: archived$/m);
    expect(content).toMatch(/^supersedes: "0003"$/m);
    expect(content).toMatch(/^reviewAfter: 2028-01-01T00:00:00\.000Z$/m);
    expect(content).toMatch(/^expires: 2028-06-01T00:00:00\.000Z$/m);
    expect(content).toMatch(/^sourceType: url$/m);
    expect(content).toMatch(/^sourceRef: https:\/\/example\.com\/a$/m);

    const clearFile = await fileOf({
      id: "0001",
      status: null,
      supersedes: null,
      reviewAfter: null,
      expires: null,
      sourceType: null,
      sourceRef: null,
    });
    content = fs.readFileSync(clearFile, "utf8");
    for (const key of keys) {
      expect(content, key).not.toMatch(new RegExp(`^${key}:`, "m"));
    }
  });

  it("foretext_edit unpinning with pinned: false works", async () => {
    seedEntry(env.tmp, "0001", "Pinned once");
    const tools = await loadTools();

    const pin = await execute(tools.foretext_edit, { id: "0001", pinned: true });
    expect(pin.metadata?.isError).toBe(false);
    expect(fs.readFileSync(pin.metadata?.path as string, "utf8")).toMatch(/^pinned: true$/m);

    const unpin = await execute(tools.foretext_edit, { id: "0001", pinned: false });
    expect(unpin.metadata?.isError).toBe(false);
    expect(fs.readFileSync(unpin.metadata?.path as string, "utf8")).not.toMatch(/^pinned:/m);
  });

  it("foretext_edit on an unknown id sets metadata.isError", async () => {
    const tools = await loadTools();
    const res = await execute(tools.foretext_edit, { id: "9999", title: "X" });
    expect(res.metadata?.isError).toBe(true);
    expect(res.output).toContain("9999");
  });

  it("foretext_show slices long bodies and names the next call", async () => {
    const tools = await loadTools();

    const added = await execute(tools.foretext_add, { title: "Long", body: "x".repeat(5000) });
    const id = added.metadata?.id as string;

    const page = await execute(tools.foretext_show, { id, limit: 100 });
    expect(page.metadata?.isError).toBe(false);
    expect(page.output).toContain("foretext_show(");
    expect(page.metadata?.nextOffset).toBeGreaterThan(0);
  });

  it("foretext_show on an unknown id sets metadata.isError", async () => {
    const tools = await loadTools();

    const res = await execute(tools.foretext_show, { id: "9999" });
    expect(res.metadata?.isError).toBe(true);
    expect(res.output).toContain("9999");
  });

  it("outside a project, reads fall back to personal scope with a note", async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-ocempty-"));
    process.chdir(empty);
    try {
      const tools = await loadTools();
      const res = await execute(tools.foretext_context, {});
      expect(res.output).toContain("personal scope only");
      expect(res.metadata?.personalOnly).toBe(true);
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe("note opencode plugin / lifecycle schema contract", () => {
  it("foretext_add args enforce the lifecycle enums (zod safeParse)", async () => {
    const tools = await loadTools();
    const args = tools.foretext_add.args as Record<string, z.ZodType>;

    for (const status of ["active", "superseded", "archived"]) {
      expect(args.status.safeParse(status).success, status).toBe(true);
    }
    expect(args.status.safeParse("bogus").success).toBe(false);

    for (const sourceType of ["conversation", "file", "url", "command", "other"]) {
      expect(args.sourceType.safeParse(sourceType).success, sourceType).toBe(true);
    }
    expect(args.sourceType.safeParse("website").success).toBe(false);

    expect(args.reviewAfter.safeParse("2026-01-01T00:00:00.000Z").success).toBe(true);
    expect(args.expires.safeParse("2026-06-01T00:00:00.000Z").success).toBe(true);
    expect(args.supersedes.safeParse("0001").success).toBe(true);
    expect(args.sourceRef.safeParse("docs/a.md").success).toBe(true);
    // ENG-15: allowSecrets validates as a strict boolean
    expect(args.allowSecrets.safeParse(true).success).toBe(true);
    expect(args.allowSecrets.safeParse("yes").success).toBe(false);
  });

  it("lifecycle param descriptions state the real contract without overclaims", async () => {
    const tools = await loadTools();
    const args = tools.foretext_add.args as Record<string, z.ZodType & { description?: string }>;

    expect(args.status.description).toContain("active | superseded | archived");
    expect(args.sourceType.description).toContain("conversation | file | url | command | other");
    for (const field of ["supersedes", "reviewAfter", "expires", "sourceRef"] as const) {
      expect(args[field]?.description, field).toMatch(/when saved/);
      expect(args[field]?.description, field).not.toMatch(/schema|type:|must be a valid/);
    }
  });

  it("foretext_edit args accept the three-state lifecycle and reject bad shapes (zod safeParse)", async () => {
    const tools = await loadTools();
    const schema = z.object(tools.foretext_edit.args as z.ZodRawShape);
    const base = { id: "0001" };
    expect(schema.safeParse(base).success).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);

    for (const type of ["decision", "fact", "preference", "note", "issue", "context"]) {
      expect(schema.safeParse({ ...base, type }).success, type).toBe(true);
    }
    expect(schema.safeParse({ ...base, type: "bogus" }).success).toBe(false);
    expect(schema.safeParse({ ...base, type: null }).success).toBe(false);

    for (const status of ["active", "superseded", "archived", null]) {
      expect(schema.safeParse({ ...base, status }).success, String(status)).toBe(true);
    }
    expect(schema.safeParse({ ...base, status: "bogus" }).success).toBe(false);

    for (const sourceType of ["conversation", "file", "url", "command", "other", null]) {
      expect(schema.safeParse({ ...base, sourceType }).success, String(sourceType)).toBe(true);
    }
    expect(schema.safeParse({ ...base, sourceType: "website" }).success).toBe(false);

    expect(schema.safeParse({ ...base, supersedes: "0001" }).success).toBe(true);
    expect(schema.safeParse({ ...base, supersedes: null }).success).toBe(true);
    expect(schema.safeParse({ ...base, supersedes: 5 }).success).toBe(false);
    expect(schema.safeParse({ ...base, reviewAfter: "2026-01-01" }).success).toBe(true);
    expect(schema.safeParse({ ...base, reviewAfter: null }).success).toBe(true);
    expect(schema.safeParse({ ...base, expires: null }).success).toBe(true);
    expect(schema.safeParse({ ...base, sourceRef: null }).success).toBe(true);

    expect(schema.safeParse({ ...base, title: "New" }).success).toBe(true);
    expect(schema.safeParse({ ...base, title: null }).success).toBe(false);
    expect(schema.safeParse({ ...base, tags: ["a"] }).success).toBe(true);
    expect(schema.safeParse({ ...base, tags: "a,b" }).success).toBe(false);
    expect(schema.safeParse({ ...base, tags: null }).success).toBe(false);
    expect(schema.safeParse({ ...base, body: null }).success).toBe(false);
    expect(schema.safeParse({ ...base, pinned: false }).success).toBe(true);
    expect(schema.safeParse({ ...base, pinned: null }).success).toBe(false);
    expect(schema.safeParse({ ...base, author: null }).success).toBe(false);
    expect(schema.safeParse({ ...base, scope: "bogus" }).success).toBe(false);
    expect(schema.safeParse({ ...base, id: 5 }).success).toBe(false);
  });

  it("foretext_edit param descriptions state the real contract without overclaims", async () => {
    const tools = await loadTools();
    const args = tools.foretext_edit.args as Record<string, z.ZodType & { description?: string }>;

    for (const field of [
      "status",
      "supersedes",
      "reviewAfter",
      "expires",
      "sourceType",
      "sourceRef",
    ] as const) {
      expect(args[field]?.description, field).toMatch(/null clears/i);
      expect(args[field]?.description, field).toMatch(/omit to preserve/i);
    }
    for (const field of ["supersedes", "reviewAfter", "expires", "sourceRef"] as const) {
      expect(args[field]?.description, field).toMatch(/when saved/);
      expect(args[field]?.description, field).not.toMatch(/schema|type:|must be a valid/);
    }
    for (const field of ["title", "type", "tags", "body", "pinned", "author"] as const) {
      expect(args[field]?.description, field).toMatch(/omit to preserve/i);
      expect(args[field]?.description, field).not.toMatch(/null clears/i);
    }
  });
});

describe("note opencode plugin / related schema contract (ENG-42)", () => {
  let env: ToolEnv;
  beforeEach(() => {
    env = enterProject();
  });
  afterEach(() => leaveProject(env));

  it("foretext_add args accept exact string arrays only", async () => {
    const tools = await loadTools();
    const shape = z.object(tools.foretext_add.args as Record<string, z.ZodType>);
    const base = { title: "T", body: "b" };
    expect(shape.safeParse({ ...base, related: ["0002", "0003"] }).success).toBe(true);
    expect(shape.safeParse({ ...base, related: [] }).success).toBe(true);
    expect(shape.safeParse({ ...base, related: "0002" }).success).toBe(false);
    expect(shape.safeParse({ ...base, related: [7] }).success).toBe(false);
    expect(shape.safeParse({ ...base, related: null }).success).toBe(false);
  });

  it("foretext_edit args accept array, null, or omission and reject bad members", async () => {
    const tools = await loadTools();
    const shape = z.object(tools.foretext_edit.args as Record<string, z.ZodType>);
    const base = { id: "0001" };
    expect(shape.safeParse(base).success).toBe(true);
    expect(shape.safeParse({ ...base, related: ["0002"] }).success).toBe(true);
    expect(shape.safeParse({ ...base, related: null }).success).toBe(true);
    expect(shape.safeParse({ ...base, related: "0002" }).success).toBe(false);
    expect(shape.safeParse({ ...base, related: [7] }).success).toBe(false);
  });

  it("related descriptions state the real contract on both tools", async () => {
    const tools = await loadTools();
    const addArgs = tools.foretext_add.args as Record<string, { description?: string }>;
    expect(addArgs.related?.description).toMatch(/exact/i);
    expect(addArgs.related?.description).toMatch(/same scope/i);
    expect(addArgs.related?.description).toMatch(/whole list|replaces/i);
    expect(addArgs.related?.description).toMatch(/warning|advisory/i);

    const editArgs = tools.foretext_edit.args as Record<string, { description?: string }>;
    expect(editArgs.related?.description).toMatch(/null clears/i);
    expect(editArgs.related?.description).toMatch(/same[- ]scope/i);
  });

  it("execution forwards exact arrays through add and three-state edits", async () => {
    const tools = await loadTools();
    seedEntry(env.tmp, "0001", "OC related target");
    const added = await execute(
      tools.foretext_add,
      { title: "OC related add", body: "b", related: ["0001"] },
      env.tmp,
    );
    expect(added.metadata?.isError).toBe(false);
    const addedRaw = fs
      .readdirSync(projectNotesDir(env.tmp))
      .map((f) => fs.readFileSync(path.join(projectNotesDir(env.tmp), f), "utf8"))
      .find((c) => c.includes("OC related add"));
    expect(addedRaw).toMatch(/^related:\n  - "0001"$/m);

    const replaced = await execute(tools.foretext_edit, { id: "0001", related: ["0002"] }, env.tmp);
    expect(replaced.metadata?.isError).toBe(false);
    // update rewrites at <id>-<slug-of-title>; read through the returned path
    const replacedPath = replaced.metadata?.path as string;
    expect(fs.readFileSync(replacedPath, "utf8")).toMatch(/^related:\n  - "0002"$/m);

    const cleared = await execute(tools.foretext_edit, { id: "0001", related: null }, env.tmp);
    expect(cleared.metadata?.isError).toBe(false);
    expect(fs.readFileSync(replacedPath, "utf8")).not.toMatch(/^related:/m);
  });
});

describe("note opencode plugin / aliases (ENG-46)", () => {
  let env: ToolEnv;
  beforeEach(() => {
    env = enterProject();
  });
  afterEach(() => leaveProject(env));

  const shapeOf = async (tool: string): Promise<z.ZodType> =>
    z.object((await loadTools())[tool]!.args as Record<string, z.ZodType>);

  it("foretext_add args cap the array at 20 items of at most 80 characters", async () => {
    const shape = await shapeOf("foretext_add");
    const base = { title: "T", body: "b" };
    expect(shape.safeParse({ ...base, aliases: ["pg"] }).success).toBe(true);
    expect(shape.safeParse({ ...base, aliases: [] }).success).toBe(true);
    expect(shape.safeParse({ ...base, aliases: ["x".repeat(80)] }).success).toBe(true);
    expect(shape.safeParse({ ...base, aliases: ["x".repeat(81)] }).success).toBe(false);
    expect(
      shape.safeParse({ ...base, aliases: Array.from({ length: 21 }, (_, i) => `a${i}`) }).success,
    ).toBe(false);
    expect(shape.safeParse({ ...base, aliases: "pg" }).success).toBe(false);
    expect(shape.safeParse({ ...base, aliases: [7] }).success).toBe(false);
    expect(shape.safeParse({ ...base, aliases: null }).success).toBe(false);
  });

  it("foretext_edit args accept array, null, or omission with the same caps", async () => {
    const shape = await shapeOf("foretext_edit");
    const base = { id: "0001" };
    expect(shape.safeParse(base).success).toBe(true);
    expect(shape.safeParse({ ...base, aliases: ["pg"] }).success).toBe(true);
    expect(shape.safeParse({ ...base, aliases: null }).success).toBe(true);
    expect(shape.safeParse({ ...base, aliases: "pg" }).success).toBe(false);
    expect(shape.safeParse({ ...base, aliases: [7] }).success).toBe(false);
    expect(shape.safeParse({ ...base, aliases: ["x".repeat(81)] }).success).toBe(false);
  });

  it("descriptions state normalization, replacement, clear, and omission", async () => {
    const tools = await loadTools();
    const addArgs = tools.foretext_add.args as Record<string, { description?: string }>;
    expect(addArgs.aliases?.description).toMatch(/alternate names/i);
    expect(addArgs.aliases?.description).toMatch(/trim|lowercas/i);
    expect(addArgs.aliases?.description).toMatch(/deduplicat/i);
    expect(addArgs.aliases?.description).toMatch(/replac/i);

    const editArgs = tools.foretext_edit.args as Record<string, { description?: string }>;
    expect(editArgs.aliases?.description).toMatch(/replac/i);
    expect(editArgs.aliases?.description).toMatch(/null clears/i);
    expect(editArgs.aliases?.description).toMatch(/omit/i);
  });

  it("execution normalizes through the store and maps the three edit states", async () => {
    seedEntry(env.tmp, "0001", "OC alias target");
    const tools = await loadTools();

    const added = await execute(tools.foretext_add!, {
      title: "OC aliased",
      body: "b",
      aliases: [" Postgres ", "PG"],
    });
    expect(added.output).not.toMatch(/isError/i);
    expect(added.metadata?.path as string).toMatch(/\.md$/);
    expect(fs.readFileSync(added.metadata?.path as string, "utf8")).toMatch(
      /^aliases:\n  - postgres\n  - pg$/m,
    );

    const editTool = tools.foretext_edit!;
    const id = added.metadata?.id as string;
    const replaced = await execute(editTool, { id, aliases: ["fresh"] });
    expect(replaced.output).toBeDefined();
    expect(fs.readFileSync(replaced.metadata?.path as string, "utf8")).toMatch(
      /^aliases:\n  - fresh$/m,
    );

    await execute(editTool, { id, aliases: null });
    expect(fs.readFileSync(replaced.metadata?.path as string, "utf8")).not.toMatch(/^aliases:/m);
  });

  it("execution surfaces rule violations as errors without writing", async () => {
    const tools = await loadTools();
    const res = await execute(tools.foretext_add!, {
      title: "OC bad",
      body: "b",
      aliases: ["ok", ""],
    });
    expect(res.output).toContain("aliases (position 2) is empty after trimming");
    expect(fs.readdirSync(projectNotesDir(env.tmp)).filter((f) => f.endsWith(".md"))).toHaveLength(
      0,
    );
  });

  /** AC10 parity matrix: Pi (TypeBox Value.Check) and OpenCode (Zod
   * safeParse) accept and reject exactly the same alias shapes for add and
   * edit. */
  it("Pi and OpenCode alias schemas agree on every cross-layer case", async () => {
    const ocAdd = await shapeOf("foretext_add");
    const ocEdit = await shapeOf("foretext_edit");
    const piAdd = noteAddTool.parameters;
    const piEdit = noteEditTool.parameters;

    const eighty = "x".repeat(80);
    const addCases: ReadonlyArray<Record<string, unknown>> = [
      { title: "T", body: "b" },
      { title: "T", body: "b", aliases: [] },
      { title: "T", body: "b", aliases: ["pg"] },
      { title: "T", body: "b", aliases: [" Multi word value "] },
      { title: "T", body: "b", aliases: ["PG", "pg"] },
      { title: "T", body: "b", aliases: [""] },
      { title: "T", body: "b", aliases: ["   "] },
      { title: "T", body: "b", aliases: [eighty] },
      { title: "T", body: "b", aliases: [eighty + "x"] },
      { title: "T", body: "b", aliases: Array.from({ length: 20 }, (_, i) => `a${i}`) },
      { title: "T", body: "b", aliases: Array.from({ length: 21 }, (_, i) => `a${i}`) },
      { title: "T", body: "b", aliases: "pg" },
      { title: "T", body: "b", aliases: [7] },
      { title: "T", body: "b", aliases: null },
    ];
    for (const [i, args] of addCases.entries()) {
      const pi = Value.Check(piAdd, args);
      const oc = ocAdd.safeParse(args).success;
      expect([i, pi, oc]).toEqual([i, oc, pi]);
    }

    const editCases: ReadonlyArray<Record<string, unknown>> = [
      { id: "0001" },
      { id: "0001", aliases: [] },
      { id: "0001", aliases: ["pg"] },
      { id: "0001", aliases: [""] },
      { id: "0001", aliases: [eighty] },
      { id: "0001", aliases: [eighty + "x"] },
      { id: "0001", aliases: Array.from({ length: 21 }, (_, i) => `a${i}`) },
      { id: "0001", aliases: "pg" },
      { id: "0001", aliases: [7] },
      { id: "0001", aliases: null },
    ];
    for (const [i, args] of editCases.entries()) {
      const pi = Value.Check(piEdit, args);
      const oc = ocEdit.safeParse(args).success;
      expect([i, pi, oc]).toEqual([i, oc, pi]);
    }
  });
});

describe("note opencode plugin / search aliases (ENG-47)", () => {
  let env: ToolEnv;
  beforeEach(() => {
    env = enterProject();
  });
  afterEach(() => leaveProject(env));

  it("foretext_search description mentions alias scoring without alias: syntax (ENG-47)", async () => {
    const tools = await loadTools();
    const desc = tools.foretext_search.description;
    expect(desc).toMatch(/aliases/i);
    expect(desc).toMatch(/tags score highest, then aliases/i);
    // D1: no alias: filter syntax is documented anywhere on the surface
    expect(desc).not.toMatch(/alias:/);
    const args = tools.foretext_search.args as Record<string, { description?: string }>;
    expect(args.query?.description).toMatch(/matched against tags, aliases/i);
    expect(args.query?.description).not.toMatch(/alias:/);
  });

  it("retrieves an alias-only match end to end (ENG-47)", async () => {
    seedEntry(env.tmp, "0001", "Connection pool", "note", ["pgbouncer"]);
    const tools = await loadTools();
    const res = await execute(tools.foretext_search, { query: "pgbouncer" });
    expect(res.output).toContain("Connection pool");
    expect(res.metadata).toMatchObject({ total: 1, isError: false });
  });
});

describe("OpenCode capture command", () => {
  it("registers an explicit command without overriding a user command", async () => {
    const hooks = await notePlugin({} as Parameters<typeof notePlugin>[0]);
    const config: Parameters<NonNullable<typeof hooks.config>>[0] = {};
    await hooks.config?.(config);
    expect(config.command?.["foretext-capture"]?.description).toMatch(/review/);
    expect(hooks["command.execute.before"]).toBeTypeOf("function");
    const custom = { template: "A user-defined command" };
    const existing = { command: { "foretext-capture": custom } };
    await hooks.config?.(existing);
    expect(existing.command["foretext-capture"]).toBe(custom);
  });
});
