import { describe, it, expect, beforeEach, afterEach } from "vite-plus/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { projectConfigPath, projectNotesDir } from "@foretext/core";
import { Value } from "typebox/value";
import { z } from "zod";
import noteExtension from "../src/pi/index.js";
import { registerNoteCommand } from "../src/pi/commands.js";
import { registerNoteTools, noteSearchTool } from "../src/pi/tools.js";
import { noteAddTool as ocAddTool, noteEditTool as ocEditTool } from "../src/opencode/tools.js";

/* --------------------------- fake pi harness --------------------------- */

interface RegisteredTool {
  name: string;
  label?: string;
  description?: string;
  promptSnippet?: string;
  parameters: { properties?: Record<string, unknown> };
  execute: (id: string, params: unknown) => Promise<unknown>;
}

interface RegisteredCommand {
  description?: string;
  handler: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
}

function fakePi(): {
  pi: ExtensionAPI;
  tools: RegisteredTool[];
  commands: Map<string, RegisteredCommand>;
} {
  const tools: RegisteredTool[] = [];
  const commands = new Map<string, RegisteredCommand>();
  const pi = {
    registerTool: (t: RegisteredTool) => tools.push(t),
    registerCommand: (name: string, def: RegisteredCommand) => commands.set(name, def),
    on: () => {},
  } as unknown as ExtensionAPI;
  return { pi, tools, commands };
}

function fakeCtx(over: Partial<ExtensionCommandContext> = {}): ExtensionCommandContext {
  const notifications: Array<{ text: string; level: string }> = [];
  const ctx = {
    hasUI: true,
    ui: {
      notify: (text: string, level = "info") => notifications.push({ text, level }),
      confirm: async () => true,
      input: async () => "",
      select: async () => undefined,
    },
    cwd: process.cwd(),
  } as unknown as ExtensionCommandContext;
  (ctx as unknown as { __notifications: typeof notifications }).__notifications = notifications;
  void over;
  return ctx;
}

const notified = (ctx: ExtensionCommandContext): Array<{ text: string; level: string }> =>
  (ctx as unknown as { __notifications: Array<{ text: string; level: string }> }).__notifications;

/* ------------------------------- tests ------------------------------- */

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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-pi-"));
  fs.mkdirSync(projectNotesDir(tmp), { recursive: true });
  fs.writeFileSync(
    projectConfigPath(tmp),
    JSON.stringify({ version: 1, tracked: true, defaultType: "note" }),
  );
  return tmp;
};

describe("note extension / registration", () => {
  it("registers the five note tools and the /foretext command", () => {
    const { pi, tools, commands } = fakePi();
    noteExtension(pi);

    expect(tools.map((t) => t.name)).toEqual([
      "foretext_context",
      "foretext_search",
      "foretext_show",
      "foretext_add",
      "foretext_edit",
    ]);
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(40);
      expect(tool.promptSnippet?.length).toBeGreaterThan(10);
      expect(tool.parameters.properties).toBeDefined();
    }
    expect(commands.has("foretext")).toBe(true);
  });

  it("schemas expose the expected params", () => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(Object.keys(byName.get("foretext_context")!.parameters.properties!)).toEqual([
      "scope",
      "limit",
      "offset",
      "tokens",
    ]);
    expect(Object.keys(byName.get("foretext_search")!.parameters.properties!)).toContain("query");
    expect(Object.keys(byName.get("foretext_search")!.parameters.properties!)).toContain("explain");
    expect(Value.Check(noteSearchTool.parameters, { query: "auth", explain: true })).toBe(true);
    expect(Value.Check(noteSearchTool.parameters, { query: "auth", explain: "true" })).toBe(false);
    expect(Object.keys(byName.get("foretext_show")!.parameters.properties!)).toContain("id");
    expect(Object.keys(byName.get("foretext_add")!.parameters.properties!)).toEqual([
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
    expect(Object.keys(byName.get("foretext_edit")!.parameters.properties!)).toEqual([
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
    // ENG-15: allowSecrets validates as a strict boolean
    expect(
      Value.Check(byName.get("foretext_add")!.parameters, {
        title: "t",
        body: "b",
        allowSecrets: true,
      }),
    ).toBe(true);
    expect(
      Value.Check(byName.get("foretext_add")!.parameters, {
        title: "t",
        body: "b",
        allowSecrets: "yes",
      }),
    ).toBe(false);
  });
});

describe("note extension / tool execution", () => {
  let orig = "";
  let origHome: string | undefined;
  let tmp = "";
  let home = "";
  beforeEach(() => {
    orig = process.cwd();
    origHome = process.env.HOME;
    tmp = mkProject();
    home = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-pihome-"));
    process.chdir(tmp);
    process.env.HOME = home;
  });
  afterEach(() => {
    process.chdir(orig);
    process.env.HOME = origHome;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("foretext_context returns the digest as tool content", async () => {
    seedEntry(tmp, "0001", "Use pnpm catalogs", "decision");
    const { pi, tools } = fakePi();
    noteExtension(pi);
    const tool = tools.find((t) => t.name === "foretext_context")!;

    const res = (await tool.execute("call-1", {})) as {
      content: Array<{ type: string; text: string }>;
      isError: boolean;
      details: Record<string, unknown>;
    };
    expect(res.isError).toBe(false);
    expect(res.content[0].type).toBe("text");
    expect(res.content[0].text).toContain("Use pnpm catalogs");
    expect(res.details).toMatchObject({ total: 1 });

    const bounded = (await tool.execute("call-2", { tokens: 512 })) as typeof res;
    expect(bounded.isError).toBe(false);
    expect(bounded.content[0].text).toContain("Use pnpm catalogs");
    expect(bounded.details).toMatchObject({ budget: { requested: 512, shown: 1 } });
  });

  it("foretext_add writes, then foretext_context lists the new entry", async () => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    const add = tools.find((t) => t.name === "foretext_add")!;
    const context = tools.find((t) => t.name === "foretext_context")!;

    const res = (await add.execute("call-1", {
      title: "Chose Vitest over Jest",
      body: "native ESM support",
      type: "decision",
      tags: ["testing"],
    })) as { isError: boolean; details: Record<string, unknown> };
    expect(res.isError).toBe(false);
    expect(fs.existsSync(res.details.path as string)).toBe(true);

    const digest = (await context.execute("call-2", {})) as {
      content: Array<{ text: string }>;
    };
    expect(digest.content[0].text).toContain("Chose Vitest over Jest");
  });

  it("foretext_add passes lifecycle params through to the store", async () => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    const add = tools.find((t) => t.name === "foretext_add")!;
    // ENG-17 R5: supersedes must resolve to an existing active entry
    seedEntry(tmp, "0001", "Predecessor");

    const res = (await add.execute("call-1", {
      title: "Recorded with lifecycle",
      body: "b",
      status: "superseded",
      supersedes: "0001",
      reviewAfter: "2026-01-01T00:00:00.000Z",
      expires: "2026-06-01T00:00:00.000Z",
      sourceType: "file",
      sourceRef: "docs/a.md",
    })) as { isError: boolean; details: Record<string, unknown> };
    expect(res.isError).toBe(false);
    const content = fs.readFileSync(res.details.path as string, "utf8");
    expect(content).toContain("status: superseded");
    expect(content).toContain("reviewAfter: 2026-01-01T00:00:00.000Z");
    expect(content).toContain("sourceType: file");
  });

  it("foretext_edit replaces ordinary fields including pinned and author", async () => {
    seedEntry(tmp, "0001", "Original title");
    const { pi, tools } = fakePi();
    noteExtension(pi);
    const edit = tools.find((t) => t.name === "foretext_edit")!;

    const res = (await edit.execute("call-1", {
      id: "0001",
      title: "Edited title",
      type: "decision",
      tags: ["edited"],
      body: "Edited body",
      pinned: true,
      author: "New Author",
    })) as {
      isError: boolean;
      content: Array<{ text: string }>;
      details: Record<string, unknown>;
    };
    expect(res.isError).toBe(false);
    expect(res.content[0].text).toContain("Edited title");
    expect(res.details).toMatchObject({ id: "0001", scope: "project", type: "decision" });
    const content = fs.readFileSync(res.details.path as string, "utf8");
    expect(content).toContain("Edited body");
    expect(content).toMatch(/^type: decision$/m);
    expect(content).toMatch(/^pinned: true$/m);
    expect(content).toMatch(/^author: New Author$/m);
    expect(fs.existsSync(path.join(projectNotesDir(tmp), "0001-entry.md"))).toBe(false);
  });

  it("foretext_edit sets, changes, and clears all six lifecycle fields", async () => {
    seedEntry(tmp, "0001", "Lifecycle target");
    // ENG-17 R5: supersedes targets must exist; R1: re-pointing is rejected,
    // so the change step clears the link before setting the new target.
    seedEntry(tmp, "0002", "First target");
    seedEntry(tmp, "0003", "Second target");
    const { pi, tools } = fakePi();
    noteExtension(pi);
    const edit = tools.find((t) => t.name === "foretext_edit")!;

    type EditResult = { isError: boolean; details: Record<string, unknown> };
    const keys = ["status", "supersedes", "reviewAfter", "expires", "sourceType", "sourceRef"];
    const fileOf = async (params: Record<string, unknown>): Promise<string> => {
      const res = (await edit.execute("call", params)) as EditResult;
      expect(res.isError).toBe(false);
      return res.details.path as string;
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
    seedEntry(tmp, "0001", "Pinned once");
    const { pi, tools } = fakePi();
    noteExtension(pi);
    const edit = tools.find((t) => t.name === "foretext_edit")!;

    const pin = (await edit.execute("call-1", {
      id: "0001",
      pinned: true,
    })) as { isError: boolean; details: Record<string, unknown> };
    expect(pin.isError).toBe(false);
    expect(fs.readFileSync(pin.details.path as string, "utf8")).toMatch(/^pinned: true$/m);

    const unpin = (await edit.execute("call-2", {
      id: "0001",
      pinned: false,
    })) as { isError: boolean; details: Record<string, unknown> };
    expect(unpin.isError).toBe(false);
    expect(fs.readFileSync(unpin.details.path as string, "utf8")).not.toMatch(/^pinned:/m);
  });

  it("foretext_edit on an unknown id is an isError result", async () => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    const edit = tools.find((t) => t.name === "foretext_edit")!;
    const res = (await edit.execute("call-1", { id: "9999", title: "X" })) as {
      isError: boolean;
      content: Array<{ text: string }>;
    };
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("9999");
  });

  it("foretext_show on an unknown id is an isError result", async () => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    const show = tools.find((t) => t.name === "foretext_show")!;
    const res = (await show.execute("call-1", { id: "9999" })) as {
      isError: boolean;
      content: Array<{ text: string }>;
    };
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("9999");
  });
});

describe("note extension / /foretext command", () => {
  let orig = "";
  let origHome: string | undefined;
  let tmp = "";
  let home = "";
  beforeEach(() => {
    orig = process.cwd();
    origHome = process.env.HOME;
    tmp = mkProject();
    home = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-pihome-"));
    process.chdir(tmp);
    process.env.HOME = home;
  });
  afterEach(() => {
    process.chdir(orig);
    process.env.HOME = origHome;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("default subcommand shows the digest via notify", async () => {
    seedEntry(tmp, "0001", "Digest visible", "decision");
    const { pi, commands } = fakePi();
    noteExtension(pi);

    const ctx = fakeCtx();
    await commands.get("foretext")!.handler("", ctx);
    const notes = notified(ctx);
    expect(notes).toHaveLength(1);
    expect(notes[0].level).toBe("info");
    expect(notes[0].text).toContain("Digest visible");
  });

  it("search subcommand passes the query through", async () => {
    seedEntry(tmp, "0001", "Auth uses JWT");
    const { pi, commands } = fakePi();
    noteExtension(pi);

    const ctx = fakeCtx();
    await commands.get("foretext")!.handler("search auth", ctx);
    expect(notified(ctx)[0].text).toContain("Auth uses JWT");
  });

  it("add subcommand parses title/body and flags", async () => {
    const { pi, commands } = fakePi();
    noteExtension(pi);

    const ctx = fakeCtx();
    await commands
      .get("foretext")!
      .handler(
        "add Pinned the runner -- Runs on GitHub Actions --type decision --tags ci,build --pinned",
        ctx,
      );
    const notes = notified(ctx);
    expect(notes[0].level).toBe("info");
    const file = notes[0].text.match(/  (\S+\.md)/)?.[1];
    expect(file).toBeDefined();
    const content = fs.readFileSync(file!, "utf8");
    expect(content).toContain("Pinned the runner");
    expect(content).toContain("type: decision");
    expect(content).toContain("pinned: true");
    expect(content).toContain("ci");
  });

  /** The single 0001 entry's current file (title edits rename it). */
  const entryFile = (): string =>
    path.join(
      projectNotesDir(tmp),
      fs.readdirSync(projectNotesDir(tmp)).find((f) => f.startsWith("0001"))!,
    );

  const editFixture = (): {
    handler: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
    refreshes: () => number;
  } => {
    seedEntry(tmp, "0001", "Editable");
    let count = 0;
    const fake = fakePi();
    registerNoteCommand(fake.pi, { onWriteSuccess: () => (count += 1) });
    return {
      handler: fake.commands.get("foretext")!.handler,
      refreshes: () => count,
    };
  };

  it("edit subcommand edits by unique prefix and by full id", async () => {
    const { handler } = editFixture();

    const byPrefix = fakeCtx();
    await handler("edit 000 --title First", byPrefix);
    expect(notified(byPrefix)[0].level).toBe("info");
    expect(fs.readFileSync(entryFile(), "utf8")).toContain("First");

    const byFullId = fakeCtx();
    await handler("edit 0001 -- Changed body", byFullId);
    expect(notified(byFullId)[0].level).toBe("info");
    expect(fs.readFileSync(entryFile(), "utf8")).toContain("Changed body");
  });

  it("edit subcommand replaces title, type, tags, body, pinned, author, and lifecycle values", async () => {
    const { handler } = editFixture();
    // ENG-17 R5: the supersedes target must exist and be active
    seedEntry(tmp, "0002", "Newer target");

    await handler(
      "edit 0001 --title Renamed --type decision --tags a,b --pinned --author Ada " +
        "--status archived --supersedes 0002 --review-after 2027-01-01T00:00:00.000Z " +
        "--expires 2027-06-01T00:00:00.000Z --source-type url " +
        "--source-ref https://example.com/a -- the new body",
      fakeCtx(),
    );
    const content = fs.readFileSync(entryFile(), "utf8");
    expect(content).toContain("Renamed");
    expect(content).toMatch(/^type: decision$/m);
    expect(content).toContain("a");
    expect(content).toContain("b");
    expect(content).toMatch(/^pinned: true$/m);
    expect(content).toMatch(/^author: Ada$/m);
    expect(content).toMatch(/^status: archived$/m);
    expect(content).toMatch(/^supersedes: "0002"$/m);
    expect(content).toMatch(/^reviewAfter: 2027-01-01T00:00:00\.000Z$/m);
    expect(content).toMatch(/^expires: 2027-06-01T00:00:00\.000Z$/m);
    expect(content).toMatch(/^sourceType: url$/m);
    expect(content).toMatch(/^sourceRef: https:\/\/example\.com\/a$/m);
    expect(content).toContain("the new body");
  });

  it("edit subcommand clears each lifecycle field with its paired clear flag", async () => {
    const { handler } = editFixture();
    // ENG-17 R5: the supersedes target must exist and be active
    seedEntry(tmp, "0002", "Clear target");

    await handler(
      "edit 0001 --status active --supersedes 0002 --review-after 2027-01-01T00:00:00.000Z " +
        "--expires 2027-06-01T00:00:00.000Z --source-type file --source-ref docs/a.md",
      fakeCtx(),
    );
    let content = fs.readFileSync(entryFile(), "utf8");
    expect(content).toMatch(/^status: active$/m);
    expect(content).toMatch(/^sourceRef: docs\/a\.md$/m);

    await handler(
      "edit 0001 --clear-status --clear-supersedes --clear-review-after " +
        "--clear-expires --clear-source-type --clear-source-ref",
      fakeCtx(),
    );
    content = fs.readFileSync(entryFile(), "utf8");
    for (const key of [
      "status",
      "supersedes",
      "reviewAfter",
      "expires",
      "sourceType",
      "sourceRef",
    ]) {
      expect(content, key).not.toMatch(new RegExp(`^${key}:`, "m"));
    }
  });

  it("edit subcommand supports quoted multiword title, author, and source reference", async () => {
    const { handler } = editFixture();

    await handler(
      `edit 0001 --title "Two words" --author 'Ada Lovelace' --source-ref "docs/a b.md"`,
      fakeCtx(),
    );
    const content = fs.readFileSync(entryFile(), "utf8");
    expect(content).toContain("Two words");
    expect(content).toMatch(/^author: Ada Lovelace$/m);
    expect(content).toMatch(/^sourceRef: docs\/a b\.md$/m);
  });

  it("edit body after -- consumes flag-looking text without parsing it as flags", async () => {
    const { handler } = editFixture();

    await handler("edit 0001 -- --title not a flag --status bogus", fakeCtx());
    const content = fs.readFileSync(entryFile(), "utf8");
    expect(content).toContain("--title not a flag --status bogus");
    expect(content).not.toMatch(/^title: not/m);
    expect(content).not.toMatch(/^status:/m);
  });

  it("conflicting value and clear flags error before mutation with no refresh", async () => {
    const { handler, refreshes } = editFixture();
    const before = fs.readFileSync(entryFile(), "utf8");
    const conflicts = [
      "edit 0001 --status active --clear-status",
      "edit 0001 --supersedes 0002 --clear-supersedes",
      "edit 0001 --review-after 2027-01-01T00:00:00.000Z --clear-review-after",
      "edit 0001 --expires 2027-06-01T00:00:00.000Z --clear-expires",
      "edit 0001 --source-type file --clear-source-type",
      "edit 0001 --source-ref docs/a.md --clear-source-ref",
      "edit 0001 --pinned --no-pinned",
    ];
    for (const cmd of conflicts) {
      const ctx = fakeCtx();
      await handler(cmd, ctx);
      const notes = notified(ctx);
      expect(notes, cmd).toHaveLength(1);
      expect(notes[0].level, cmd).toBe("error");
      expect(fs.readFileSync(entryFile(), "utf8"), cmd).toBe(before);
    }
    expect(refreshes()).toBe(0);
  });

  it("edit subcommand rejects unknown enums, bad scope, unknown flags, missing id, and empty edits", async () => {
    const { handler, refreshes } = editFixture();
    const before = fs.readFileSync(entryFile(), "utf8");
    const badCommands = [
      "edit 0001 --type bogus",
      "edit 0001 --status bogus",
      "edit 0001 --source-type bogus",
      "edit 0001 --scope bogus",
      "edit 0001 --bogus-flag x",
      "edit 0001 unexpected-argument",
      "edit",
      "edit 0001",
    ];
    for (const cmd of badCommands) {
      const ctx = fakeCtx();
      await handler(cmd, ctx);
      const notes = notified(ctx);
      expect(notes, cmd).toHaveLength(1);
      expect(notes[0].level, cmd).toBe("error");
      expect(fs.readFileSync(entryFile(), "utf8"), cmd).toBe(before);
    }
    expect(refreshes()).toBe(0);
  });

  it("edit value flags reject a following bare flag instead of consuming it", async () => {
    const { handler, refreshes } = editFixture();
    const before = fs.readFileSync(entryFile(), "utf8");

    // A value flag followed by its own clear flag must be a missing-value
    // error, not a literal "--clear-source-ref" value that mutates and fires
    // the success hook.
    const ctx1 = fakeCtx();
    await handler("edit 0001 --source-ref --clear-source-ref", ctx1);
    expect(notified(ctx1)).toHaveLength(1);
    expect(notified(ctx1)[0].level).toBe("error");
    expect(fs.readFileSync(entryFile(), "utf8")).toBe(before);
    expect(refreshes()).toBe(0);

    const ctx2 = fakeCtx();
    await handler("edit 0001 --title --clear-status", ctx2);
    expect(notified(ctx2)).toHaveLength(1);
    expect(notified(ctx2)[0].level).toBe("error");
    expect(fs.readFileSync(entryFile(), "utf8")).toBe(before);
    expect(refreshes()).toBe(0);
  });

  it("edit accepts quoted flag-looking strings as values", async () => {
    const { handler, refreshes } = editFixture();

    await handler("edit 0001 --source-ref '--clear-source-ref'", fakeCtx());
    expect(refreshes()).toBe(1);
    expect(fs.readFileSync(entryFile(), "utf8")).toMatch(/^sourceRef: "--clear-source-ref"$/m);

    await handler('edit 0001 --title "--clear-status"', fakeCtx());
    expect(refreshes()).toBe(2);
    expect(fs.readFileSync(entryFile(), "utf8")).toMatch(/^title: "--clear-status"$/m);
  });

  it("edit subcommand surfaces store-boundary rejections with byte identity and no refresh", async () => {
    const { handler, refreshes } = editFixture();
    const before = fs.readFileSync(entryFile(), "utf8");
    const badCommands = [
      "edit 0001 --review-after 2027-01-01",
      "edit 0001 --supersedes nope",
      "edit 0001 --supersedes 0001",
      "edit 0001 --source-ref ''",
    ];
    for (const cmd of badCommands) {
      const ctx = fakeCtx();
      await handler(cmd, ctx);
      const notes = notified(ctx);
      expect(notes, cmd).toHaveLength(1);
      expect(notes[0].level, cmd).toBe("error");
      expect(fs.readFileSync(entryFile(), "utf8"), cmd).toBe(before);
    }
    expect(refreshes()).toBe(0);
  });

  it("successful slash edits fire onWriteSuccess; failures never do", async () => {
    const { handler, refreshes } = editFixture();

    await handler("edit 0001 --status bogus", fakeCtx());
    expect(refreshes()).toBe(0);

    await handler('edit 0001 --title "Renamed once"', fakeCtx());
    expect(refreshes()).toBe(1);

    await handler("edit 0001 --pinned --no-pinned", fakeCtx());
    expect(refreshes()).toBe(1);

    await handler("edit 0001 --no-pinned", fakeCtx());
    expect(refreshes()).toBe(2);
  });

  it("help documents the edit grammar", async () => {
    const { pi, commands } = fakePi();
    noteExtension(pi);
    const ctx = fakeCtx();
    await commands.get("foretext")!.handler("help", ctx);
    const text = notified(ctx)[0].text;
    expect(text).toContain("/foretext edit");
    for (const flag of [
      "--title",
      "--type",
      "--tags",
      "--scope",
      "--pinned",
      "--no-pinned",
      "--author",
      "--status",
      "--supersedes",
      "--review-after",
      "--expires",
      "--source-type",
      "--source-ref",
      "--clear-status",
      "--clear-supersedes",
      "--clear-review-after",
      "--clear-expires",
      "--clear-source-type",
      "--clear-source-ref",
    ]) {
      expect(text, flag).toContain(flag);
    }
    expect(text).toContain("decision|fact|preference|note|issue|context");
    expect(text).toContain("active|superseded|archived");
    expect(text).toContain("conversation|file|url|command|other");
    expect(text).toMatch(/-- <body>/);
    expect(text).toMatch(/quote/i);
  });

  it("init subcommand initializes .foretext after confirm", async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-empty-"));
    process.chdir(empty);
    try {
      const { pi, commands } = fakePi();
      noteExtension(pi);
      const ctx = fakeCtx();
      await commands.get("foretext")!.handler("init", ctx);
      expect(fs.existsSync(projectConfigPath(empty))).toBe(true);
      expect(notified(ctx)[0].text).toContain(".foretext");
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });

  it("help subcommand prints usage", async () => {
    const { pi, commands } = fakePi();
    noteExtension(pi);
    const ctx = fakeCtx();
    await commands.get("foretext")!.handler("help", ctx);
    expect(notified(ctx)[0].text).toContain("/foretext search");
  });

  it("usage errors notify at error level", async () => {
    const { pi, commands } = fakePi();
    noteExtension(pi);
    const ctx = fakeCtx();
    await commands.get("foretext")!.handler("search", ctx);
    expect(notified(ctx)[0].level).toBe("error");
  });

  it("invalid --scope is rejected, not silently defaulted", async () => {
    const { pi, commands } = fakePi();
    noteExtension(pi);
    const ctx = fakeCtx();
    await commands.get("foretext")!.handler("add Should not record --scope persoanl -- body", ctx);
    const notes = notified(ctx);
    expect(notes).toHaveLength(1);
    expect(notes[0].level).toBe("error");
    expect(notes[0].text).toContain('"persoanl"');
    // nothing was written: the project store stays empty
    expect(fs.readdirSync(projectNotesDir(tmp))).toEqual([]);
  });

  it("invalid --type is rejected, not silently defaulted", async () => {
    const { pi, commands } = fakePi();
    noteExtension(pi);
    const ctx = fakeCtx();
    await commands.get("foretext")!.handler("add Also not recorded --type descision -- body", ctx);
    const notes = notified(ctx);
    expect(notes).toHaveLength(1);
    expect(notes[0].level).toBe("error");
    expect(notes[0].text).toContain('"descision"');
    expect(fs.readdirSync(projectNotesDir(tmp))).toEqual([]);
  });

  it("add subcommand accepts the six lifecycle value flags", async () => {
    const { pi, commands } = fakePi();
    noteExtension(pi);
    // ENG-17 R5: supersedes must resolve to an existing active entry
    seedEntry(tmp, "0001", "Add predecessor");
    const ctx = fakeCtx();
    await commands
      .get("foretext")!
      .handler(
        "add Superseded pick -- the new guidance --status superseded --supersedes 0001 " +
          "--review-after 2026-01-01T00:00:00.000Z --expires 2026-06-01T00:00:00.000Z " +
          "--source-type file --source-ref docs/a.md",
        ctx,
      );
    const notes = notified(ctx);
    expect(notes[0].level).toBe("info");
    const file = notes[0].text.match(/  (\S+\.md)/)?.[1];
    expect(file).toBeDefined();
    const content = fs.readFileSync(file!, "utf8");
    expect(content).toContain("status: superseded");
    expect(content).toContain('supersedes: "0001"');
    expect(content).toContain("reviewAfter: 2026-01-01T00:00:00.000Z");
    expect(content).toContain("expires: 2026-06-01T00:00:00.000Z");
    expect(content).toContain("sourceType: file");
    expect(content).toContain("docs/a.md");
  });

  it("--source-ref accepts a quoted multiword reference verbatim", async () => {
    const { pi, commands } = fakePi();
    noteExtension(pi);
    const ctx = fakeCtx();
    await commands
      .get("foretext")!
      .handler(
        'add Quoted ref -- body --source-type conversation --source-ref "deps standup, 2025-01-14"',
        ctx,
      );
    const notes = notified(ctx);
    expect(notes[0].level).toBe("info");
    const file = notes[0].text.match(/  (\S+\.md)/)?.[1];
    const content = fs.readFileSync(file!, "utf8");
    // extracted into frontmatter verbatim, not left in the body
    expect(content).toContain("sourceRef: deps standup, 2025-01-14");
    expect(content).not.toContain("--source-ref");
  });

  it("invalid --status is rejected, not silently defaulted", async () => {
    const { pi, commands } = fakePi();
    noteExtension(pi);
    const ctx = fakeCtx();
    await commands.get("foretext")!.handler("add Never recorded --status bogus -- body", ctx);
    const notes = notified(ctx);
    expect(notes).toHaveLength(1);
    expect(notes[0].level).toBe("error");
    expect(notes[0].text).toContain('"bogus"');
    expect(notes[0].text).toContain("active | superseded | archived");
    expect(fs.readdirSync(projectNotesDir(tmp))).toEqual([]);
  });

  it("invalid --source-type is rejected, not silently defaulted", async () => {
    const { pi, commands } = fakePi();
    noteExtension(pi);
    const ctx = fakeCtx();
    await commands
      .get("foretext")!
      .handler("add Never recorded --source-type website -- body", ctx);
    const notes = notified(ctx);
    expect(notes).toHaveLength(1);
    expect(notes[0].level).toBe("error");
    expect(notes[0].text).toContain('"website"');
    expect(fs.readdirSync(projectNotesDir(tmp))).toEqual([]);
  });

  it("help discloses the lifecycle flags and the quoted source-ref rule", async () => {
    const { pi, commands } = fakePi();
    noteExtension(pi);
    const ctx = fakeCtx();
    await commands.get("foretext")!.handler("help", ctx);
    const help = notified(ctx)[0].text;
    expect(help).toContain("--status active|superseded|archived");
    expect(help).toContain("--supersedes");
    expect(help).toContain("--review-after");
    expect(help).toContain("--expires");
    expect(help).toContain("--source-type");
    expect(help).toContain("--source-ref");
    expect(help).toMatch(/--source-ref .*quot/i);
  });

  it("command adds refresh the cache on success only", async () => {
    let refreshes = 0;
    const fake = fakePi();
    registerNoteCommand(fake.pi, { onWriteSuccess: () => refreshes++ });
    const handler = fake.commands.get("foretext")!.handler;

    const bad = fakeCtx();
    await handler("add Never recorded --status bogus -- body", bad);
    expect(refreshes).toBe(0);

    const good = fakeCtx();
    await handler("add Refreshed -- it worked --status active", good);
    expect(refreshes).toBe(1);
  });
});

describe("note extension / lifecycle schema contract", () => {
  const baseParams = { title: "T", body: "b" };

  const piAddTool = () => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    return tools.find((t) => t.name === "foretext_add")!;
  };

  const piEditTool = () => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    return tools.find((t) => t.name === "foretext_edit")!;
  };

  it("foretext_add schema enforces the lifecycle enums (TypeBox Value.Check)", () => {
    const parameters = piAddTool().parameters;
    const accepts = {
      ...baseParams,
      status: "active",
      supersedes: "0001",
      reviewAfter: "2026-01-01T00:00:00.000Z",
      expires: "2026-06-01T00:00:00.000Z",
      sourceType: "file",
      sourceRef: "docs/a.md",
    };
    expect(Value.Check(parameters, accepts)).toBe(true);
    for (const status of ["active", "superseded", "archived"]) {
      expect(Value.Check(parameters, { ...baseParams, status })).toBe(true);
    }
    expect(Value.Check(parameters, { ...baseParams, status: "bogus" })).toBe(false);
    for (const sourceType of ["conversation", "file", "url", "command", "other"]) {
      expect(Value.Check(parameters, { ...baseParams, sourceType })).toBe(true);
    }
    expect(Value.Check(parameters, { ...baseParams, sourceType: "website" })).toBe(false);
  });

  it("lifecycle param descriptions state the real contract without overclaims", () => {
    const props = piAddTool().parameters.properties as Record<
      string,
      { description?: string } | undefined
    >;
    expect(props.status?.description).toContain("active | superseded | archived");
    expect(props.sourceType?.description).toContain("conversation | file | url | command | other");
    // timestamps, ids, and refs are enforced when saved, not by the schema:
    // descriptions must say so instead of claiming schema-level enforcement
    for (const field of ["supersedes", "reviewAfter", "expires", "sourceRef"] as const) {
      expect(props[field]?.description, field).toMatch(/when saved/);
      expect(props[field]?.description, field).not.toMatch(/schema|type:|must be a valid/);
    }
  });

  it("foretext_edit schema accepts the three-state lifecycle and rejects bad shapes (TypeBox Value.Check)", () => {
    const parameters = piEditTool().parameters;
    const base = { id: "0001" };
    // omission-only edits are schema-valid; id is the only required field
    expect(Value.Check(parameters, base)).toBe(true);
    expect(Value.Check(parameters, {})).toBe(false);

    for (const type of ["decision", "fact", "preference", "note", "issue", "context"]) {
      expect(Value.Check(parameters, { ...base, type }), type).toBe(true);
    }
    expect(Value.Check(parameters, { ...base, type: "bogus" })).toBe(false);
    expect(Value.Check(parameters, { ...base, type: null })).toBe(false);

    for (const status of ["active", "superseded", "archived", null]) {
      expect(Value.Check(parameters, { ...base, status }), String(status)).toBe(true);
    }
    expect(Value.Check(parameters, { ...base, status: "bogus" })).toBe(false);

    for (const sourceType of ["conversation", "file", "url", "command", "other", null]) {
      expect(Value.Check(parameters, { ...base, sourceType }), String(sourceType)).toBe(true);
    }
    expect(Value.Check(parameters, { ...base, sourceType: "website" })).toBe(false);

    // nullable lifecycle strings: value or null accepted, wrong type rejected
    expect(Value.Check(parameters, { ...base, supersedes: "0001" })).toBe(true);
    expect(Value.Check(parameters, { ...base, supersedes: null })).toBe(true);
    expect(Value.Check(parameters, { ...base, supersedes: 5 })).toBe(false);
    expect(Value.Check(parameters, { ...base, reviewAfter: "2026-01-01" })).toBe(true);
    expect(Value.Check(parameters, { ...base, reviewAfter: null })).toBe(true);
    expect(Value.Check(parameters, { ...base, expires: null })).toBe(true);
    expect(Value.Check(parameters, { ...base, sourceRef: null })).toBe(true);

    // ordinary fields accept values and reject null
    expect(Value.Check(parameters, { ...base, title: "New" })).toBe(true);
    expect(Value.Check(parameters, { ...base, title: null })).toBe(false);
    expect(Value.Check(parameters, { ...base, tags: ["a"] })).toBe(true);
    expect(Value.Check(parameters, { ...base, tags: "a,b" })).toBe(false);
    expect(Value.Check(parameters, { ...base, tags: null })).toBe(false);
    expect(Value.Check(parameters, { ...base, body: null })).toBe(false);
    expect(Value.Check(parameters, { ...base, pinned: false })).toBe(true);
    expect(Value.Check(parameters, { ...base, pinned: null })).toBe(false);
    expect(Value.Check(parameters, { ...base, author: null })).toBe(false);
    expect(Value.Check(parameters, { ...base, scope: "bogus" })).toBe(false);
    expect(Value.Check(parameters, { ...base, id: 5 })).toBe(false);
  });

  it("foretext_edit param descriptions state the real contract without overclaims", () => {
    const props = piEditTool().parameters.properties as Record<
      string,
      { description?: string } | undefined
    >;
    // every nullable field must disclose the three-state contract
    for (const field of [
      "status",
      "supersedes",
      "reviewAfter",
      "expires",
      "sourceType",
      "sourceRef",
    ] as const) {
      expect(props[field]?.description, field).toMatch(/null clears/i);
      expect(props[field]?.description, field).toMatch(/omit to preserve/i);
    }
    // save-time semantic validation is disclosed, never claimed as schema-level
    for (const field of ["supersedes", "reviewAfter", "expires", "sourceRef"] as const) {
      expect(props[field]?.description, field).toMatch(/when saved/);
      expect(props[field]?.description, field).not.toMatch(/schema|type:|must be a valid/);
    }
    // ordinary and replacement-only fields disclose the two-state contract
    for (const field of ["title", "type", "tags", "body", "pinned", "author"] as const) {
      expect(props[field]?.description, field).toMatch(/omit to preserve/i);
      expect(props[field]?.description, field).not.toMatch(/null clears/i);
    }
  });

  it("add schemas agree on the lifecycle contract across pi and opencode", () => {
    const parameters = piAddTool().parameters;
    const ocSchema = z.object(ocAddTool.args as z.ZodRawShape);
    const cases: Array<Record<string, unknown>> = [
      { ...baseParams },
      { ...baseParams, status: "active" },
      { ...baseParams, status: "superseded" },
      { ...baseParams, status: "archived" },
      { ...baseParams, status: "bogus" },
      { ...baseParams, sourceType: "conversation" },
      { ...baseParams, sourceType: "other" },
      { ...baseParams, sourceType: "website" },
      { ...baseParams, reviewAfter: "2026-01-01T00:00:00.000Z" },
      { ...baseParams, reviewAfter: "2026-01-01" },
      { ...baseParams, expires: "2026-06-01T00:00:00.000Z" },
      { ...baseParams, supersedes: "0001" },
      { ...baseParams, sourceRef: "docs/a.md" },
      { ...baseParams, sourceRef: "" },
    ];
    for (const params of cases) {
      const piOk = Value.Check(parameters, params);
      const ocOk = ocSchema.safeParse(params).success;
      expect(piOk, JSON.stringify(params)).toBe(ocOk);
    }
  });

  it("edit schemas agree on the three-state lifecycle contract across pi and opencode", () => {
    const parameters = piEditTool().parameters;
    const ocSchema = z.object(ocEditTool.args as z.ZodRawShape);
    const base = { id: "0001" };
    const cases: Array<Record<string, unknown>> = [
      base,
      { ...base, title: "New" },
      { ...base, title: null },
      { ...base, type: "decision" },
      { ...base, type: "bogus" },
      { ...base, type: null },
      { ...base, tags: ["a"] },
      { ...base, tags: "a,b" },
      { ...base, tags: null },
      { ...base, body: null },
      { ...base, pinned: false },
      { ...base, pinned: null },
      { ...base, author: "A" },
      { ...base, author: null },
      { ...base, scope: "personal" },
      { ...base, scope: "bogus" },
      { ...base, id: 5 },
      ...["active", "superseded", "archived", null, "bogus"].map((status) => ({
        ...base,
        status,
      })),
      ...["conversation", "file", "url", "command", "other", null, "website"].map((sourceType) => ({
        ...base,
        sourceType,
      })),
      { ...base, supersedes: "0001" },
      { ...base, supersedes: null },
      { ...base, supersedes: 5 },
      { ...base, reviewAfter: "2026-01-01T00:00:00.000Z" },
      { ...base, reviewAfter: "2026-01-01" },
      { ...base, reviewAfter: null },
      { ...base, expires: "2026-06-01T00:00:00.000Z" },
      { ...base, expires: null },
      { ...base, sourceRef: "docs/a.md" },
      { ...base, sourceRef: "" },
      { ...base, sourceRef: null },
      {},
    ];
    for (const params of cases) {
      const piOk = Value.Check(parameters, params);
      const ocOk = ocSchema.safeParse(params).success;
      expect(piOk, JSON.stringify(params)).toBe(ocOk);
    }
  });
});

describe("note extension / write refresh hook", () => {
  let orig = "";
  let origHome: string | undefined;
  let tmp = "";
  let home = "";
  beforeEach(() => {
    orig = process.cwd();
    origHome = process.env.HOME;
    tmp = mkProject();
    home = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-pihome-"));
    process.chdir(tmp);
    process.env.HOME = home;
  });
  afterEach(() => {
    process.chdir(orig);
    process.env.HOME = origHome;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("refreshes the cache on successful add or edit only", async () => {
    let refreshes = 0;
    const fake = fakePi();
    registerNoteTools(fake.pi, { onWriteSuccess: () => refreshes++ });
    const add = fake.tools.find((t) => t.name === "foretext_add")!;
    const edit = fake.tools.find((t) => t.name === "foretext_edit")!;

    await add.execute("c1", { title: "T", body: "b", status: "bogus" });
    expect(refreshes).toBe(0);

    await add.execute("c2", { title: "T", body: "b", status: "active" });
    expect(refreshes).toBe(1);

    const seeded = (await add.execute("c3", { title: "Edit target", body: "b" })) as {
      details: { id: string };
    };
    expect(refreshes).toBe(2);

    await edit.execute("c4", { id: seeded.details.id, status: "bogus" });
    expect(refreshes).toBe(2);

    await edit.execute("c5", { id: seeded.details.id, title: "Edited target" });
    expect(refreshes).toBe(3);
  });
});

describe("note extension / related schema contract (ENG-42)", () => {
  let orig = "";
  let origHome: string | undefined;
  let tmp = "";
  let home = "";
  beforeEach(() => {
    orig = process.cwd();
    origHome = process.env.HOME;
    tmp = mkProject();
    home = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-pihome-"));
    process.chdir(tmp);
    process.env.HOME = home;
  });
  afterEach(() => {
    process.chdir(orig);
    process.env.HOME = origHome;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });

  const baseParams = { title: "T", body: "b" };

  const piAddTool = () => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    return tools.find((t) => t.name === "foretext_add")!;
  };

  const piEditTool = () => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    return tools.find((t) => t.name === "foretext_edit")!;
  };

  it("foretext_add schema accepts exact string arrays only", () => {
    const parameters = piAddTool().parameters;
    expect(Value.Check(parameters, { ...baseParams, related: ["0002", "0003"] })).toBe(true);
    expect(Value.Check(parameters, { ...baseParams, related: [] })).toBe(true);
    expect(Value.Check(parameters, { ...baseParams, related: "0002" })).toBe(false);
    expect(Value.Check(parameters, { ...baseParams, related: [7] })).toBe(false);
    expect(Value.Check(parameters, { ...baseParams, related: null })).toBe(false);
  });

  it("foretext_edit schema accepts array, null, or omission and rejects bad members", () => {
    const parameters = piEditTool().parameters;
    const base = { id: "0001" };
    expect(Value.Check(parameters, base)).toBe(true);
    expect(Value.Check(parameters, { ...base, related: ["0002"] })).toBe(true);
    expect(Value.Check(parameters, { ...base, related: null })).toBe(true);
    expect(Value.Check(parameters, { ...base, related: "0002" })).toBe(false);
    expect(Value.Check(parameters, { ...base, related: [7] })).toBe(false);
  });

  it("related descriptions state the real contract on both tools", () => {
    const addProps = piAddTool().parameters.properties as Record<
      string,
      { description?: string } | undefined
    >;
    expect(addProps.related?.description).toMatch(/exact/i);
    expect(addProps.related?.description).toMatch(/same scope/i);
    expect(addProps.related?.description).toMatch(/whole list|replaces/i);
    expect(addProps.related?.description).toMatch(/warning|advisory/i);

    const editProps = piEditTool().parameters.properties as Record<
      string,
      { description?: string } | undefined
    >;
    expect(editProps.related?.description).toMatch(/null clears/i);
    expect(editProps.related?.description).toMatch(/same[- ]scope/i);
  });

  it("execution forwards exact arrays through add and three-state edits", async () => {
    seedEntry(tmp, "0001", "Related edit target");
    seedEntry(tmp, "0002", "Related other");
    const { pi, tools } = fakePi();
    noteExtension(pi);
    const add = tools.find((t) => t.name === "foretext_add")!;
    const edit = tools.find((t) => t.name === "foretext_edit")!;

    const added = (await add.execute("c1", {
      title: "Related add",
      body: "b",
      related: ["0002"],
    })) as { isError: boolean; details: Record<string, unknown> };
    expect(added.isError).toBe(false);
    expect(fs.readFileSync(added.details.path as string, "utf8")).toMatch(
      /^related:\n  - "0002"$/m,
    );

    const replaced = (await edit.execute("c2", {
      id: added.details.id,
      related: ["0001", "0002"],
    })) as { isError: boolean; details: Record<string, unknown> };
    expect(replaced.isError).toBe(false);
    expect(fs.readFileSync(replaced.details.path as string, "utf8")).toMatch(
      /^related:\n  - "0001"\n  - "0002"$/m,
    );

    const cleared = (await edit.execute("c3", {
      id: added.details.id,
      related: null,
    })) as { isError: boolean; details: Record<string, unknown> };
    expect(cleared.isError).toBe(false);
    expect(fs.readFileSync(cleared.details.path as string, "utf8")).not.toMatch(/^related:/m);
  });
});

describe("note extension / /foretext links (ENG-45)", () => {
  let orig = "";
  let origHome: string | undefined;
  let tmp = "";
  let home = "";
  beforeEach(() => {
    orig = process.cwd();
    origHome = process.env.HOME;
    tmp = mkProject();
    home = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-pilinks-"));
    process.chdir(tmp);
    process.env.HOME = home;
  });
  afterEach(() => {
    process.chdir(orig);
    process.env.HOME = origHome;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** Seed an entry with optional related list and creation time; the filename
   * slug matches the title so the scan's cross-check stays clean. */
  const seedLink = (
    id: string,
    title: string,
    over: { related?: string[]; created?: string } = {},
  ): void => {
    const created = over.created ?? "2026-08-16T10:00:00.000Z";
    const slug =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60) || "foretext";
    const fm = [
      `id: "${id}"`,
      `title: ${JSON.stringify(title)}`,
      "type: note",
      "tags: []",
      "scope: project",
      `created: ${created}`,
      `updated: ${created}`,
      'author: "Tester"',
      ...(over.related !== undefined
        ? [`related: [${over.related.map((r) => JSON.stringify(r)).join(", ")}]`]
        : []),
    ].join("\n");
    fs.writeFileSync(
      path.join(projectNotesDir(tmp), `${id}-${slug}.md`),
      `---\n${fm}\n---\nBody of ${title}\n`,
    );
  };

  const handler = async (args: string): Promise<ExtensionCommandContext> => {
    const { pi, commands } = fakePi();
    noteExtension(pi);
    const ctx = fakeCtx();
    await commands.get("foretext")!.handler(args, ctx);
    return ctx;
  };

  it("keeps the registered LLM tool surface at exactly the five tools", () => {
    const { pi, tools, commands } = fakePi();
    noteExtension(pi);
    expect(tools.map((t) => t.name)).toEqual([
      "foretext_context",
      "foretext_search",
      "foretext_show",
      "foretext_add",
      "foretext_edit",
    ]);
    expect(commands.has("foretext")).toBe(true);
  });

  it("help text documents the links arm", async () => {
    const ctx = await handler("help");
    expect(notified(ctx)[0].text).toContain("/foretext links <id>");
    expect(notified(ctx)[0].text).toContain("--scope project|personal");
  });

  it("renders the link graph for a valid id", async () => {
    seedLink("0001", "Root entry", { related: ["0005", "0002"] });
    seedLink("0002", "Auth note");
    seedLink("0005", "Newer peer");
    seedLink("0007", "Backlink entry", { related: ["0001"] });

    const ctx = await handler("links 0001");
    const note = notified(ctx)[0]!;
    expect(note.level).toBe("info");
    expect(note.text).toContain("Links for 0001 - Root entry (note)");
    expect(note.text).toContain("Outgoing");
    expect(note.text.indexOf("0005")).toBeLessThan(note.text.indexOf("0002"));
    expect(note.text).toContain("Incoming");
    expect(note.text).toContain("0007 note Backlink entry");
  });

  it("accepts every option and paginates with the slash-form footer", async () => {
    const authored = [
      "0005",
      "0002",
      "0013",
      "0004",
      "0006",
      "0007",
      "0008",
      "0009",
      "0010",
      "0011",
      "0012",
      "0003",
    ];
    seedLink("0001", "Root entry", { related: authored });
    for (const id of authored) seedLink(id, `Peer ${id}`);

    const ctx = await handler("links 0001 --scope project --limit 10");
    const note = notified(ctx)[0]!;
    expect(note.level).toBe("info");
    expect(note.text).toContain(
      "(showing 1-10 of 12 - call /foretext links 0001 --scope project --offset 10 --limit 10 for more)",
    );
    expect(note.text.length).toBeLessThanOrEqual(8192);

    const page2 = await handler("links 0001 --scope project --offset 10 --limit 10");
    expect(notified(page2)[0].text).toContain("0003 note Peer 0003");
    expect(notified(page2)[0].text).not.toContain("for more)");
  });

  it("parses a quoted id through the shared tokenizer", async () => {
    seedLink("0001", "Lonely");
    const ctx = await handler('links "0001"');
    expect(notified(ctx)[0].text).toContain("Links for 0001 - Lonely (note)");
  });

  it("rejects a missing id, unknown flags, repeated flags, trailing positionals, and bad numbers", async () => {
    for (const [args, expected] of [
      ["links", "Usage: /foretext links"],
      ["links --scope project", "Missing id"],
      ["links 0001 --wat 3", 'Unknown flag "--wat"'],
      ["links 0001 --scope project --scope personal", "Repeated flag --scope"],
      ["links 0001 extra", "Unexpected argument"],
      ["links 0001 --offset abc", "offset must be a nonnegative safe integer"],
      ["links 0001 --offset -1", "offset must be a nonnegative safe integer"],
      ["links 0001 --limit 0", "limit must be a positive safe integer"],
      ["links 0001 --limit 101", "limit must be at most 100"],
      ["links 0001 --limit 1.5", "limit must be a positive safe integer"],
    ] as const) {
      const ctx = await handler(args);
      const note = notified(ctx)[0]!;
      expect(note.level, args).toBe("error");
      expect(note.text, args).toContain(expected);
    }
  });

  it("rejects an invalid scope value", async () => {
    const ctx = await handler("links 0001 --scope banana");
    expect(notified(ctx)[0].level).toBe("error");
    expect(notified(ctx)[0].text).toContain('Invalid --scope "banana"');
  });

  it("surfaces the degraded project error as a notification", async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-pilinks-empty-"));
    process.chdir(empty);
    try {
      const ctx = await handler("links 0001 --scope project");
      const note = notified(ctx)[0]!;
      expect(note.level).toBe("error");
      expect(note.text).toContain("No project memory store found");
    } finally {
      process.chdir(tmp);
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });

  it("marks missing targets with backlinks as a successful read", async () => {
    seedLink("0002", "Referrer", { related: ["9999"] });
    const ctx = await handler("links 9999");
    const note = notified(ctx)[0]!;
    expect(note.level).toBe("info");
    expect(note.text).toContain("Links for 9999 - MISSING");
    expect(note.text).toContain("0002 note Referrer");
  });
});

describe("note extension / aliases (ENG-46)", () => {
  let orig = "";
  let origHome: string | undefined;
  let tmp = "";
  let home = "";
  beforeEach(() => {
    orig = process.cwd();
    origHome = process.env.HOME;
    tmp = mkProject();
    home = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-pialiases-"));
    process.chdir(tmp);
    process.env.HOME = home;
  });
  afterEach(() => {
    process.chdir(orig);
    if (origHome === undefined) delete process.env.HOME;
    else process.env.HOME = origHome;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });

  const piAddTool = () => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    return tools.find((t) => t.name === "foretext_add")!;
  };

  const piEditTool = () => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    return tools.find((t) => t.name === "foretext_edit")!;
  };

  const baseParams = { title: "T", body: "b" };

  it("foretext_add schema caps the array at 20 items of at most 80 characters", () => {
    const parameters = piAddTool().parameters;
    expect(Value.Check(parameters, { ...baseParams, aliases: ["pg"] })).toBe(true);
    expect(Value.Check(parameters, { ...baseParams, aliases: [] })).toBe(true);
    expect(Value.Check(parameters, { ...baseParams, aliases: ["x".repeat(80)] })).toBe(true);
    expect(Value.Check(parameters, { ...baseParams, aliases: ["x".repeat(81)] })).toBe(false);
    expect(
      Value.Check(parameters, {
        ...baseParams,
        aliases: Array.from({ length: 21 }, (_, i) => `a${i}`),
      }),
    ).toBe(false);
    expect(Value.Check(parameters, { ...baseParams, aliases: "pg" })).toBe(false);
    expect(Value.Check(parameters, { ...baseParams, aliases: [7] })).toBe(false);
    expect(Value.Check(parameters, { ...baseParams, aliases: null })).toBe(false);
  });

  it("foretext_edit schema accepts array, null, or omission with the same caps", () => {
    const parameters = piEditTool().parameters;
    const base = { id: "0001" };
    expect(Value.Check(parameters, base)).toBe(true);
    expect(Value.Check(parameters, { ...base, aliases: ["pg"] })).toBe(true);
    expect(Value.Check(parameters, { ...base, aliases: null })).toBe(true);
    expect(Value.Check(parameters, { ...base, aliases: "pg" })).toBe(false);
    expect(Value.Check(parameters, { ...base, aliases: [7] })).toBe(false);
    expect(Value.Check(parameters, { ...base, aliases: ["x".repeat(81)] })).toBe(false);
  });

  it("aliases descriptions state normalization, replacement, clear, and omission", () => {
    const addProps = piAddTool().parameters.properties as Record<
      string,
      { description?: string } | undefined
    >;
    expect(addProps.aliases?.description).toMatch(/alternate names/i);
    expect(addProps.aliases?.description).toMatch(/trim|lowercas/i);
    expect(addProps.aliases?.description).toMatch(/deduplicat/i);
    expect(addProps.aliases?.description).toMatch(/replac/i);

    const editProps = piEditTool().parameters.properties as Record<
      string,
      { description?: string } | undefined
    >;
    expect(editProps.aliases?.description).toMatch(/replac/i);
    expect(editProps.aliases?.description).toMatch(/null clears/i);
    expect(editProps.aliases?.description).toMatch(/omit/i);
    expect(editProps.aliases?.description).toMatch(/trim|lowercas|deduplicat/i);
  });

  it("execution normalizes through the store and maps the three edit states", async () => {
    seedEntry(tmp, "0001", "Alias edit target");
    const { pi, tools } = fakePi();
    noteExtension(pi);
    const add = tools.find((t) => t.name === "foretext_add")!;
    const edit = tools.find((t) => t.name === "foretext_edit")!;

    const added = (await add.execute("c1", {
      title: "Aliased add",
      body: "b",
      aliases: [" Postgres ", "PG"],
    })) as { isError: boolean; details: Record<string, unknown> };
    expect(added.isError).toBe(false);
    expect(fs.readFileSync(added.details.path as string, "utf8")).toMatch(
      /^aliases:\n  - postgres\n  - pg$/m,
    );

    const replaced = (await edit.execute("c2", {
      id: added.details.id,
      aliases: ["fresh"],
    })) as { isError: boolean; details: Record<string, unknown> };
    expect(replaced.isError).toBe(false);
    expect(fs.readFileSync(replaced.details.path as string, "utf8")).toMatch(
      /^aliases:\n  - fresh$/m,
    );

    const cleared = (await edit.execute("c3", {
      id: added.details.id,
      aliases: null,
    })) as { isError: boolean; details: Record<string, unknown> };
    expect(cleared.isError).toBe(false);
    expect(fs.readFileSync(cleared.details.path as string, "utf8")).not.toMatch(/^aliases:/m);
  });

  it("execution surfaces rule violations as errors without writing", async () => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    const add = tools.find((t) => t.name === "foretext_add")!;
    const res = (await add.execute("c1", {
      title: "Bad aliases",
      body: "b",
      aliases: ["ok", ""],
    })) as { isError: boolean; content: Array<{ type: string; text: string }> };
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain("aliases (position 2) is empty after trimming");
  });

  it("slash add carries --aliases; empty members surface the core wording", async () => {
    seedEntry(tmp, "0001", "Slash alias target");
    const { pi, commands } = fakePi();
    registerNoteCommand(pi);
    const handler = commands.get("foretext")!.handler;

    const okCtx = fakeCtx();
    await handler("add Slash aliased --aliases PG,fresh -- body", okCtx);
    const okNote = notified(okCtx)[0]!;
    expect(okNote.level).toBe("info");
    const dir = projectNotesDir(tmp);
    const written = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), "utf8"));
    expect(written.join("\n")).toMatch(/^aliases:\n  - pg\n  - fresh$/m);
  });

  it("slash edit replaces, clears, conflicts, and reports missing values", async () => {
    seedEntry(tmp, "0001", "Slash edit target");
    const { pi, commands } = fakePi();
    registerNoteCommand(pi);
    const handler = commands.get("foretext")!.handler;
    const entryFile = (): string =>
      path.join(
        projectNotesDir(tmp),
        fs.readdirSync(projectNotesDir(tmp)).find((f) => f.startsWith("0001"))!,
      );

    // replace
    const replaceCtx = fakeCtx();
    await handler('edit 0001 --aliases "first,second"', replaceCtx);
    expect(notified(replaceCtx)[0]!.level).toBe("info");
    expect(fs.readFileSync(entryFile(), "utf8")).toMatch(/^aliases:\n  - first\n  - second$/m);

    // preserve on omission
    await handler("edit 0001 --title Renamed", fakeCtx());
    expect(fs.readFileSync(entryFile(), "utf8")).toMatch(/^aliases:\n  - first\n  - second$/m);

    // clear
    const clearCtx = fakeCtx();
    await handler("edit 0001 --clear-aliases", clearCtx);
    expect(notified(clearCtx)[0]!.level).toBe("info");
    expect(fs.readFileSync(entryFile(), "utf8")).not.toMatch(/^aliases:/m);

    // value + clear conflict, before any read or write
    const before = fs.readFileSync(entryFile(), "utf8");
    const conflictCtx = fakeCtx();
    await handler("edit 0001 --aliases pg --clear-aliases", conflictCtx);
    expect(notified(conflictCtx)).toHaveLength(1);
    expect(notified(conflictCtx)[0]!.level).toBe("error");
    expect(notified(conflictCtx)[0]!.text).toContain("not both");
    expect(fs.readFileSync(entryFile(), "utf8")).toBe(before);

    // missing value: a bare flag never becomes the value
    const missingCtx = fakeCtx();
    await handler("edit 0001 --aliases --clear-status", missingCtx);
    expect(notified(missingCtx)).toHaveLength(1);
    expect(notified(missingCtx)[0]!.level).toBe("error");
    expect(notified(missingCtx)[0]!.text).toContain("Missing value for --aliases");
    expect(fs.readFileSync(entryFile(), "utf8")).toBe(before);
  });

  it("slash edit surfaces core rule violations with byte identity and no refresh", async () => {
    seedEntry(tmp, "0001", "Slash guard");
    let refreshes = 0;
    const fake = fakePi();
    registerNoteCommand(fake.pi, { onWriteSuccess: () => (refreshes += 1) });
    const handler = fake.commands.get("foretext")!.handler;
    const entryFile = path.join(
      projectNotesDir(tmp),
      fs.readdirSync(projectNotesDir(tmp)).find((f) => f.startsWith("0001"))!,
    );
    const before = fs.readFileSync(entryFile, "utf8");

    const ctx = fakeCtx();
    await handler("edit 0001 --aliases ok,", ctx);
    expect(notified(ctx)).toHaveLength(1);
    expect(notified(ctx)[0]!.level).toBe("error");
    expect(notified(ctx)[0]!.text).toContain("aliases (position 2) is empty after trimming");
    expect(fs.readFileSync(entryFile, "utf8")).toBe(before);
    expect(refreshes).toBe(0);
  });

  it("slash add parses a quoted multiword --aliases as one alias (P1-2, R16)", async () => {
    const { pi, commands } = fakePi();
    registerNoteCommand(pi);
    const handler = commands.get("foretext")!.handler;

    const ctx = fakeCtx();
    await handler('add Row note --aliases "row level security" -- body', ctx);
    expect(notified(ctx)).toHaveLength(1);
    expect(notified(ctx)[0]!.level).toBe("info");
    const dir = projectNotesDir(tmp);
    const raw = fs
      .readdirSync(dir)
      .map((f) => fs.readFileSync(path.join(dir, f), "utf8"))
      .join("\n");
    expect(raw).toMatch(/^aliases:\n  - row level security$/m);
    expect(raw).toContain("title: Row note");
    expect(raw).not.toContain('"row');
  });

  it("slash add errors on a missing --aliases value without consuming a flag (P1-2, R16)", async () => {
    const { pi, commands } = fakePi();
    registerNoteCommand(pi);
    const handler = commands.get("foretext")!.handler;

    const ctx = fakeCtx();
    await handler("add T --aliases --pinned -- body", ctx);
    expect(notified(ctx)).toHaveLength(1);
    expect(notified(ctx)[0]!.level).toBe("error");
    expect(notified(ctx)[0]!.text).toContain("Missing value for --aliases");
    const dir = projectNotesDir(tmp);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith(".md"))).toHaveLength(0);
  });

  it("HELP documents the aliases flags", async () => {
    const { pi, commands } = fakePi();
    registerNoteCommand(pi);
    const ctx = fakeCtx();
    await commands.get("foretext")!.handler("help", ctx);
    const help = notified(ctx)[0]!.text;
    expect(help).toContain("--aliases");
    expect(help).toContain("--clear-aliases");
  });
});

describe("note extension / search aliases (ENG-47)", () => {
  let orig = "";
  let origHome: string | undefined;
  let tmp = "";
  let home = "";
  beforeEach(() => {
    orig = process.cwd();
    origHome = process.env.HOME;
    tmp = mkProject();
    home = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-pi-aliassearch-"));
    process.chdir(tmp);
    process.env.HOME = home;
  });
  afterEach(() => {
    process.chdir(orig);
    if (origHome === undefined) delete process.env.HOME;
    else process.env.HOME = origHome;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });

  const searchTool = (): RegisteredTool => {
    const { pi, tools } = fakePi();
    noteExtension(pi);
    return tools.find((t) => t.name === "foretext_search")!;
  };

  it("foretext_search description mentions alias scoring without alias: syntax (ENG-47)", () => {
    const search = searchTool();
    expect(search.description).toMatch(/aliases/i);
    expect(search.description).toMatch(/tags score highest, then aliases/i);
    // D1: no alias: filter syntax is documented anywhere on the surface
    expect(search.description).not.toMatch(/alias:/);
    const props = search.parameters.properties as Record<string, { description?: string }>;
    expect(props.query?.description).toMatch(/matched against tags, aliases/i);
    expect(props.query?.description).not.toMatch(/alias:/);
  });

  it("retrieves an alias-only match end to end (ENG-47)", async () => {
    seedEntry(tmp, "0001", "Connection pool", "note", ["pgbouncer"]);
    const search = searchTool();
    const res = (await search.execute("c1", { query: "pgbouncer", scope: "project" })) as {
      isError: boolean;
      content: Array<{ type: string; text: string }>;
    };
    expect(res.isError).toBe(false);
    expect(res.content[0]?.text).toContain("Connection pool");
  });
});
