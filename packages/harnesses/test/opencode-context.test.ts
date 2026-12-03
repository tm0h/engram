import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { Effect } from "effect";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Hooks, PluginInput } from "@opencode-ai/plugin";
import { projectConfigPath, projectNotesDir } from "@foretext/core";
import {
  createContextTransform,
  MAX_SESSIONS,
  type ActiveRequest,
} from "../src/opencode/context-transform.js";
import notePlugin from "../src/opencode/index.js";

import { frameRecall } from "../src/shared/recall-frame.js";
import { readStats } from "../src/shared/stats.js";

const MARKER = "<foretext-memory>";
const block = (text: string) => frameRecall(`project/0001 note ${JSON.stringify(text)}`);
const source = (title: string) => ({
  source: "recall" as const,
  result: {
    text: "",
    isError: false,
    details: {},
    automatic: {
      rows: [{ id: "0001", scope: "project", type: "note", title, snippet: null } as const],
      maxChars: 4800,
    },
  },
});
const base = () => ({ system: ["base", "other plugin"] });
const occurrences = (system: string[]) => system.join("\n").split(MARKER).length - 1;
const input = (sessionID?: string, limit?: { context: number; output: number }) => ({
  sessionID,
  model: { id: "model", providerID: "provider", limit } as NonNullable<
    Parameters<NonNullable<Hooks["experimental.chat.system.transform"]>>[0]["model"]
  >,
});

const request = {
  directory: "/workspace/active",
  messageID: "msg-1",
  prompt: "bluebird",
} satisfies ActiveRequest;

describe("OpenCode system transform cache", () => {
  it("shares a load for concurrent requests and leaves prior entries in place", async () => {
    const load = vi.fn(async () => source("bluebird advice"));
    const { transform } = createContextTransform(async () => request, { load });
    const first = base();
    const second = base();
    const original = first.system;
    await Promise.all([transform(input("s1"), first), transform(input("s1"), second)]);
    expect(load).toHaveBeenCalledExactlyOnceWith(request);
    expect(first.system).toBe(original);
    expect(first.system).toEqual([...base().system, block("bluebird advice")]);
    expect(second.system).toEqual(first.system);
  });

  it("re-fits a cached source for each model and system prompt", async () => {
    const load = vi.fn(async () => source("bluebird advice"));
    const { transform } = createContextTransform(async () => request, { load });
    const full = input("s1", { context: 4096, output: 256 });
    const narrow = input("s1", { context: 256, output: 256 });
    const original = base();
    await transform(full, original);
    expect(original.system).toEqual([...base().system, block("bluebird advice")]);
    await transform(full, original);
    expect(occurrences(original.system)).toBe(1);
    await transform(narrow, original);
    expect(original).toEqual(base());
    const alreadySupplied = { system: [...base().system, block("bluebird advice")] };
    await transform(full, alreadySupplied);
    expect(occurrences(alreadySupplied.system)).toBe(1);
    expect(load).toHaveBeenCalledOnce();
  });

  it("replaces its block when a reused array changes topic or directory, and clears it on abstention", async () => {
    let active = request;
    const load = vi.fn(async ({ prompt, directory }: ActiveRequest) =>
      prompt ? source(`${prompt}: ${directory}`) : undefined,
    );
    const { transform } = createContextTransform(async () => active, { load });
    const out = base();
    await transform(input("s1"), out);
    active = { ...active, prompt: "redfinch" };
    await transform(input("s1"), out);
    expect(out.system).toEqual([...base().system, block("redfinch: /workspace/active")]);
    active = { ...active, directory: "/workspace/worktree" };
    out.system.splice(1, 0, "another plugin");
    const priorEntries = ["base", "another plugin", "other plugin"];
    await transform(input("s1"), out);
    expect(out.system).toEqual([...priorEntries, block("redfinch: /workspace/worktree")]);
    active = { ...active, prompt: "" };
    await transform(input("s1"), out);
    expect(out.system).toEqual(priorEntries);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("leaves foreign markers intact and skips missing session IDs or unsupported output", async () => {
    const resolve = vi.fn(async () => request);
    const { transform } = createContextTransform(resolve, {
      load: async () => source("foreign block"),
    });
    const foreign = { system: [`prior plugin\n${block("foreign block")}`] };
    const frozen = { system: Object.freeze(["base"]) as string[] };
    await transform(input("s1"), foreign);
    await transform(input(), base());
    await transform(input("s1"), frozen);
    await transform(input("s1"), {} as { system: string[] });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(foreign.system).toEqual([`prior plugin\n${block("foreign block")}`]);
  });

  it("fails open when the resolver or loader throws or rejects", async () => {
    const rejected = () => Promise.reject(new Error("async failure"));
    const throws = () => {
      throw new Error("sync failure");
    };
    for (const fail of [rejected, throws]) {
      const out = base();
      await createContextTransform(fail).transform(input("s1"), out);
      await createContextTransform(async () => request, { load: fail }).transform(input("s1"), out);
      expect(out).toEqual(base());
    }
  });

  it("evicts the oldest session and removes the deleted session's cache", async () => {
    const load = vi.fn(async () => source("advice"));
    const { transform, dropSession } = createContextTransform(async () => request, { load });
    for (let i = 0; i <= MAX_SESSIONS; i++) await transform(input(`s${i}`), base());
    expect(load).toHaveBeenCalledTimes(MAX_SESSIONS + 1);
    await transform(input(`s${MAX_SESSIONS}`), base());
    expect(load).toHaveBeenCalledTimes(MAX_SESSIONS + 1);
    dropSession(`s${MAX_SESSIONS}`);
    await transform(input(`s${MAX_SESSIONS}`), base());
    await transform(input("s0"), base());
    expect(load).toHaveBeenCalledTimes(MAX_SESSIONS + 3);
  });

  it("drops pre-write loads even when they settle after a refreshed request", async () => {
    let release!: (result: ReturnType<typeof source>) => void;
    const load = vi
      .fn(async () => source("fresh"))
      .mockImplementationOnce(
        () =>
          new Promise<ReturnType<typeof source>>((resolve) => {
            release = resolve;
          }),
      );
    const { transform, invalidate } = createContextTransform(async () => request, { load });
    const old = base();
    const pending = transform(input("s1"), old);
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    invalidate();
    const current = base();
    await transform(input("s1"), current);
    release(source("stale"));
    await pending;
    expect(old).toEqual(base());
    expect(current.system).toEqual([...base().system, block("fresh")]);
    const next = base();
    await transform(input("s1"), next);
    expect(next).toEqual(current);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not let overlapping requests clobber newer output on the same array", async () => {
    let release!: (result: ReturnType<typeof source>) => void;
    let active = request;
    const load = vi
      .fn(async () => source("fresh"))
      .mockImplementationOnce(
        () =>
          new Promise<ReturnType<typeof source>>((resolve) => {
            release = resolve;
          }),
      );
    const { transform } = createContextTransform(async () => active, { load });
    const out = base();
    const pending = transform(input("s1"), out);
    await Promise.resolve();
    active = { ...request, messageID: "msg-2" };
    await transform(input("s1"), out);
    release(source("stale"));
    await pending;
    expect(out.system).toEqual([...base().system, block("fresh")]);
  });
});

type Turn = {
  directory: string;
  text: string;
  parent?: string;
  summary?: boolean;
  completed?: number;
  modelID?: string;
};
function fakeClient(turns: Map<string, Turn>) {
  return {
    session: {
      messages: vi.fn(
        async ({ path: { id }, query }: { path: { id: string }; query: { limit: number } }) => {
          expect(query.limit).toBe(1);
          const turn = turns.get(id);
          return {
            data: turn
              ? [
                  {
                    info: {
                      id: "assistant",
                      role: "assistant",
                      sessionID: id,
                      parentID: turn.parent ?? "user",
                      path: { cwd: turn.directory },
                      modelID: turn.modelID ?? "model",
                      providerID: "provider",
                      time: { completed: turn.completed },
                      summary: turn.summary,
                    },
                    parts: [],
                  },
                ]
              : [],
          };
        },
      ),
      message: vi.fn(
        async ({ path: { id, messageID } }: { path: { id: string; messageID: string } }) => {
          const turn = turns.get(id)!;
          return {
            data: {
              info: { role: "user", sessionID: id, id: messageID },
              parts: [
                { type: "text", text: turn.text, sessionID: id, messageID },
                { type: "text", text: "distractor", synthetic: true, sessionID: id, messageID },
              ],
            },
          };
        },
      ),
    },
  };
}

describe("OpenCode plugin contextual delivery", () => {
  let root: string;
  let workspace: string;
  let worktree: string;
  let turns: Map<string, Turn>;

  const project = (name: string) => {
    const directory = path.join(root, name);
    fs.mkdirSync(projectNotesDir(directory), { recursive: true });
    fs.writeFileSync(
      projectConfigPath(directory),
      JSON.stringify({ version: 1, tracked: true, defaultType: "note" }),
    );
    return directory;
  };

  const seed = (directory: string, id: string, title: string, body: string, pinned = false) => {
    const filename = path.join(projectNotesDir(directory), `${id}-${title.toLowerCase()}.md`);
    fs.writeFileSync(
      filename,
      [
        "---",
        `id: "${id}"`,
        `title: ${title}`,
        "type: note",
        `pinned: ${pinned}`,
        "tags: []",
        "scope: project",
        "created: 2026-08-16T10:00:00.000Z",
        "updated: 2026-08-16T10:00:00.000Z",
        "---",
        body,
      ].join("\n"),
    );
  };

  const setup = async (client?: ReturnType<typeof fakeClient>) => {
    const hooks = await notePlugin({ directory: workspace, client } as unknown as PluginInput);
    const render = async (id = "s1", out = base()) => {
      await hooks["experimental.chat.system.transform"]!(input(id), out);
      return out.system;
    };
    const write = (tool: "foretext_add" | "foretext_edit", args: unknown, directory = worktree) =>
      hooks.tool![tool].execute(args as never, { sessionID: "s1", directory } as never);
    return { hooks, render, write };
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "foretext-octx-"));
    workspace = project("init");
    worktree = project("worktree");
    const home = path.join(root, "home");
    fs.mkdirSync(path.join(home, ".foretext"), { recursive: true });
    vi.stubEnv("HOME", home);
    turns = new Map([
      ["s1", { directory: worktree, text: "bluebird" }],
      ["s2", { directory: worktree, text: "bluebird" }],
    ]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("uses the actual turn directory and user text on each call, with bootstrap as fallback", async () => {
    seed(workspace, "0001", "Bluebird", "bluebird wrong-workspace");
    seed(worktree, "0001", "Bluebird", "bluebird rollout advice", true);
    seed(worktree, "0002", "Redfinch", "redfinch alternate advice");
    seed(worktree, "0003", "Distractor", "synthetic advice");
    const client = fakeClient(turns);
    const { render } = await setup(client);
    const out = base();
    const first = await render("s1", out);
    expect(first.slice(0, 2)).toEqual(base().system);
    expect(first.join("\n")).toContain("bluebird rollout advice");
    expect(first.join("\n")).not.toMatch(/alternate advice|wrong-workspace|synthetic advice/);
    expect(occurrences(first)).toBe(1);
    turns.set("s1", { directory: worktree, text: "redfinch", parent: "second" });
    expect((await render("s1", out)).join("\n")).toContain("redfinch alternate advice");
    expect(out.system.join("\n")).toContain("bluebird rollout advice");
    expect(occurrences(out.system)).toBe(1);
    expect(client.session.message).toHaveBeenLastCalledWith(
      expect.objectContaining({
        path: { id: "s1", messageID: "second" },
      }),
    );
    turns.set("s1", { directory: worktree, text: "unrelated" });
    const fallback = (await render("s1", out)).join("\n");
    expect(fallback).toContain("Bluebird");
    expect(fallback).toContain("bluebird rollout advice");
    expect(fallback).not.toContain("alternate advice");
    expect(occurrences(out.system)).toBe(1);
    expect((await render("s2")).join("\n")).toContain("bluebird rollout advice");
  });

  it("records delivered context per transform, including a fallback and an exhausted cached budget", async () => {
    vi.stubEnv("FORETEXT_STATS", "on");
    seed(worktree, "0001", "Bluebird", "bluebird rollout advice", true);
    const { hooks, render } = await setup(fakeClient(turns));
    const recalled = (await render()).at(-1)!;
    const crowded = { system: ["x".repeat(512)] };
    await hooks["experimental.chat.system.transform"]!(
      input("s1", { context: 512, output: 256 }),
      crowded,
    );
    expect(crowded.system).toHaveLength(1);
    turns.set("s1", { directory: worktree, text: "unknownquery", parent: "second" });
    const fallback = (await render()).at(-1)!;
    await vi.waitFor(async () => {
      expect(await Effect.runPromise(readStats())).toMatchObject({
        events: 3,
        loads: { total: 3, withContext: 2, outcomes: { loaded: 2, excluded: 1 } },
        candidates: { bootstrap: { selected: 1 }, recall: { selected: 1, budget: 1 } },
        contextBytes: { total: Buffer.byteLength(recalled) + Buffer.byteLength(fallback) },
      });
    });
    const context = { sessionID: "s1", directory: worktree } as never;
    await hooks.tool!.foretext_context.execute({}, context);
    await hooks.tool!.foretext_search.execute({ query: "bluebird", offset: 1 }, context);
    await hooks.tool!.foretext_show.execute({ id: "0001" }, context);
    expect(await Effect.runPromise(readStats())).toMatchObject({
      events: 6,
      loads: { total: 4, withContext: 3 },
      searches: { total: 1, zeroResults: 0 },
      showAfterSearch: { shows: 1, searchesWithShow: 1 },
    });
  });

  it("delivers the skipped-file warning on weak requests with no usable rows", async () => {
    fs.writeFileSync(
      path.join(projectNotesDir(worktree), "0001-broken.md"),
      "---\ninvalid: [\n---",
    );
    const { render } = await setup(fakeClient(turns));
    const rendered = (await render()).join("\n");
    expect(rendered).toContain(
      "Foretext memory is incomplete. Skipped 1 unreadable or invalid file.",
    );
    expect(occurrences([rendered])).toBe(1);
  });

  it("refreshes shared project recall after approved adds and edits but keeps cached results on errors", async () => {
    seed(worktree, "0001", "Bluebird", "bluebird initial advice");
    const { render, write } = await setup(fakeClient(turns));
    await render();
    await render("s2");
    seed(worktree, "0002", "Bluebird2", "bluebird out-of-band advice");
    for (const [tool, args] of [
      ["foretext_add", { title: " ", body: "invalid" }],
      ["foretext_edit", { id: "0001", title: " " }],
      ["foretext_add", { title: "Bluebird blocked", body: "AKIAIOSFODNN7EXAMPLE" }],
    ] as const) {
      const failed = await write(tool, args);
      expect(failed).toMatchObject({ metadata: { isError: true } });
      if ("body" in args && args.body === "AKIAIOSFODNN7EXAMPLE") {
        expect(failed).toMatchObject({ metadata: { reason: "secret_scan_blocked" } });
      }
      expect((await render()).join("\n")).not.toContain("out-of-band advice");
    }
    expect(
      await write("foretext_add", { title: "Bluebird new", body: "bluebird new advice" }),
    ).toMatchObject({ metadata: { isError: false } });
    for (const id of ["s1", "s2"]) {
      expect((await render(id)).join("\n")).toContain("bluebird new advice");
    }
    expect(
      await write("foretext_edit", { id: "0001", body: "bluebird corrected advice" }),
    ).toMatchObject({ metadata: { isError: false } });
    expect((await render("s2")).join("\n")).toContain("bluebird corrected advice");
    expect((await render("s2")).join("\n")).not.toContain("bluebird initial advice");
  });

  it("fails open with unavailable turns, unsupported SDK, oversized prompts, opt-out, and empty stores", async () => {
    const client = fakeClient(turns);
    const { render } = await setup(client);
    expect(await render()).toEqual(base().system); // Empty store, valid turn.
    seed(worktree, "0001", "Bluebird", "bluebird advice", true);
    expect(await (await setup()).render()).toEqual(base().system);
    for (const turn of [
      { directory: "relative", text: "bluebird" },
      { directory: worktree, text: "bluebird", summary: true },
      { directory: worktree, text: "bluebird", completed: 1 },
      { directory: worktree, text: "bluebird", modelID: "alternate-model" },
      { directory: worktree, text: "x".repeat(4097) },
    ]) {
      turns.set("s1", turn);
      expect(await render()).toEqual(base().system);
    }
    expect(await render("missing")).toEqual(base().system);
    client.session.messages.mockImplementationOnce(() => new Promise(() => {}));
    expect(await render()).toEqual(base().system);
    turns.set("s1", { directory: worktree, text: "bluebird" });
    fs.writeFileSync(
      path.join(root, "home", ".foretext", "config.json"),
      JSON.stringify({ version: 1, autoContext: "off" }),
    );
    expect(await (await setup(client)).render()).toEqual(base().system);
  });
});
