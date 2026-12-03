import { describe, it, expect } from "vite-plus/test";
import { searchNotes, searchNotesLegacy } from "../src/search.js";
import { rankEntries } from "../src/rank.js";
import { parseQuery } from "../src/query.js";
import type { Note } from "../src/domain.js";

const mem = (over: Partial<Note> & { id: string; title: string }): Note => ({
  type: "note",
  tags: [],
  scope: "project",
  created: "2025-01-01T00:00:00.000Z",
  updated: "2025-01-01T00:00:00.000Z",
  author: undefined,
  pinned: false,
  schemaVersion: 1,
  aliases: [],
  body: "",
  path: "",
  ...over,
});

const sample: Note[] = [
  mem({
    id: "0001",
    title: "Replaced libfoo with libbar",
    type: "decision",
    tags: ["deps", "auth"],
    body: "libfoo had a note leak",
  }),
  mem({
    id: "0002",
    title: "Use pnpm for installs",
    type: "preference",
    tags: ["tooling"],
    body: "",
  }),
  mem({
    id: "0003",
    title: "Auth is handled by libbar",
    type: "fact",
    tags: ["auth"],
    body: "tokens in cookies",
  }),
];

describe("searchNotes", () => {
  it("scores tag + title matches highest", () => {
    const r = searchNotes(sample, "auth");
    // 0003: tag 'auth' (+5) AND title contains 'auth' (+3) = 8
    // 0001: tag 'auth' (+5) only = 5
    expect(r[0].note.id).toBe("0003");
    expect(r.map((x) => x.note.id)).toEqual(["0003", "0001"]);
  });

  it("matches words in body", () => {
    const r = searchNotes(sample, "leak");
    expect(r.map((x) => x.note.id)).toEqual(["0001"]);
  });

  it("excludes non-matches", () => {
    const r = searchNotes(sample, "pnpm");
    expect(r.map((x) => x.note.id)).toEqual(["0002"]);
  });

  it("returns all (recency-sorted) when no query", () => {
    const list = [
      mem({ id: "0001", title: "old", updated: "2025-01-01T00:00:00.000Z" }),
      mem({ id: "0002", title: "new", updated: "2025-06-01T00:00:00.000Z" }),
    ];
    const r = searchNotes(list, undefined);
    expect(r.map((x) => x.note.id)).toEqual(["0002", "0001"]);
  });

  it("respects a limit", () => {
    const r = searchNotes(sample, "auth", 1);
    expect(r.length).toBe(1);
  });

  it("gives pinned a boost", () => {
    const list = [
      mem({ id: "0001", title: "config note", body: "config", pinned: false }),
      mem({ id: "0002", title: "config note", body: "config", pinned: true }),
    ];
    const r = searchNotes(list, "config");
    expect(r[0].note.id).toBe("0002");
  });
});

describe("searchNotes / inactive filtering (ENG-17)", () => {
  const now = Date.parse("2026-01-15T12:00:00.000Z");
  const iso = (ms: number): string => new Date(ms).toISOString();

  const lifecycle: Note[] = [
    mem({ id: "0001", title: "active note", body: "config" }),
    // the tag makes 0002 the top scorer among "config" matches, so a limit
    // applied before filtering would keep the superseded entry
    mem({ id: "0002", title: "superseded note", tags: ["config"], status: "superseded" }),
    mem({ id: "0003", title: "archived note", body: "config", status: "archived" }),
    mem({ id: "0004", title: "expired note", body: "config", expires: iso(now - 1) }),
    mem({ id: "0005", title: "future-expiry note", body: "config", expires: iso(now + 1) }),
  ];

  it("excludes inactive entries from query results by default", () => {
    const r = searchNotes(lifecycle, "config", undefined, { now });
    expect(r.map((x) => x.note.id)).toEqual(["0001", "0005"]);
  });

  it("excludes inactive entries when no query is given", () => {
    const r = searchNotes(lifecycle, undefined, undefined, { now });
    expect(r.map((x) => x.note.id)).toEqual(["0001", "0005"]);
  });

  it("expiry boundary is inclusive: expires == now counts as inactive", () => {
    const list = [mem({ id: "0001", title: "edge", expires: iso(now) })];
    expect(searchNotes(list, undefined, undefined, { now })).toEqual([]);
  });

  it("explicit active status stays active", () => {
    const list = [mem({ id: "0001", title: "explicit", status: "active" })];
    expect(searchNotes(list, "explicit", undefined, { now })).toHaveLength(1);
  });

  it("includeInactive re-includes inactive entries", () => {
    const r = searchNotes(lifecycle, "config", undefined, { now, includeInactive: true });
    expect(r.map((x) => x.note.id)).toEqual(["0002", "0001", "0003", "0004", "0005"]);
  });

  it("filters before limit slicing", () => {
    // Without default filtering, limit 1 would keep the top-scoring entry,
    // the superseded 0002 (tag boost). Filtering first leaves 0001.
    const r = searchNotes(lifecycle, "config", 1, { now });
    expect(r.map((x) => x.note.id)).toEqual(["0001"]);
  });

  it("entries without lifecycle fields are unaffected (backward compatible)", () => {
    const r = searchNotes(sample, "auth");
    expect(r.map((x) => x.note.id)).toEqual(["0003", "0001"]);
  });
});

describe("searchNotes / Unicode normalization (ENG-21 remediation)", () => {
  const uni: Note[] = [
    mem({ id: "u1", title: "Café menu" }), // precomposed e-acute in title
    mem({ id: "u2", title: "Kitchen notes", body: "café au lait" }), // precomposed in body
    mem({ id: "u3", title: "Decomposed notes", body: "cafe\u0301 corner" }), // decomposed
    mem({ id: "u4", title: "Plain Cafe", tags: ["résumé"] }), // ASCII title, accented tag
    mem({ id: "u5", title: "Такой порядок" }), // Cyrillic target
    mem({ id: "u6", title: "Unrelated entry", body: "nothing here" }),
  ];

  it("precomposed query matches precomposed and decomposed documents", () => {
    // same match set as the legacy ranker; u3 (shorter body) now outranks
    // u2 under BM25 length normalization
    expect(searchNotes(uni, "Café").map((x) => x.note.id)).toEqual(["u1", "u4", "u3", "u2"]);
  });

  it("plain ASCII query matches precomposed documents (finding 1)", () => {
    const ids = searchNotes(uni, "cafe").map((x) => x.note.id);
    expect(ids).toContain("u1");
    expect(ids).toContain("u2");
  });

  it("decomposed query matches precomposed documents", () => {
    expect(searchNotes(uni, "cafe\u0301").map((x) => x.note.id)).toEqual(["u1", "u4", "u3", "u2"]);
  });

  it("ASCII query also matches decomposed documents (pinned explicitly)", () => {
    expect(searchNotes(uni, "cafe").map((x) => x.note.id)).toContain("u3");
  });

  it("accented tag matches exactly at score level, both query forms", () => {
    const r = searchNotes(uni, "resume");
    expect(r.map((x) => x.note.id)).toEqual(["u4"]);
    expect(r[0]?.score).toBeGreaterThan(0);
    expect(r[0]?.explanation).toBeUndefined();
    const symmetric = searchNotes(uni, "résumé");
    expect(symmetric.map((x) => x.note.id)).toEqual(["u4"]);
    expect(symmetric[0]?.score).toBe(r[0]?.score);
  });

  it("non-ASCII query filters instead of degenerating to the recency list (C3)", () => {
    const r = searchNotes(uni, "такой");
    expect(r.map((x) => x.note.id)).toEqual(["u5"]);
  });

  it("ASCII scoring is unchanged (regression set)", () => {
    const r = searchNotes(sample, "auth tokens");
    // 0003 matches tag + title; 0001 matches tag only
    expect(r.map((x) => x.note.id)).toEqual(["0003", "0001"]);
    expect(r[0]?.score).toBeGreaterThan(r[1]?.score ?? 0);
    expect(r[0]?.score).toBeGreaterThan(0);
  });

  it("empty query still returns the recency list", () => {
    expect(searchNotes(uni, "").map((x) => x.note.id)).toEqual([
      "u1",
      "u2",
      "u3",
      "u4",
      "u5",
      "u6",
    ]);
  });

  it("operator-only queries fall back to the recency list", () => {
    expect(searchNotes(uni, "AND OR").map((x) => x.note.id)).toEqual([
      "u1",
      "u2",
      "u3",
      "u4",
      "u5",
      "u6",
    ]);
    expect(searchNotes(uni, "AND OR", undefined, { explain: true })[0]?.explanation?.mode).toBe(
      "recency",
    );
  });

  it("path queries match on components and basename", () => {
    const list = [
      mem({ id: "p1", title: "Fix parse in packages/core/src/search.ts" }),
      mem({ id: "p2", title: "Unrelated" }),
    ];
    const r = searchNotes(list, "packages/core/src/search.ts");
    expect(r.map((x) => x.note.id)).toEqual(["p1"]);
  });
});

describe("searchNotes / ENG-18 BM25 ranker and query syntax", () => {
  it("boosts a contiguous quoted phrase over scattered tokens", () => {
    const list = [
      mem({ id: "0001", title: "release the new checklist" }),
      mem({ id: "0002", title: "release checklist for v2" }),
    ];
    const r = searchNotes(list, '"release checklist"');
    expect(r.map((x) => x.note.id)).toEqual(["0002", "0001"]);
  });

  it("keeps the default multi-token semantics OR-compatible (D2)", () => {
    const list = [
      mem({ id: "0001", title: "alpha only" }),
      mem({ id: "0002", title: "beta only" }),
      mem({ id: "0003", title: "alpha and beta" }),
    ];
    expect(searchNotes(list, "alpha beta").map((x) => x.note.id)).toEqual(["0003", "0001", "0002"]);
  });

  it("requires every term across explicit AND groups", () => {
    const list = [
      mem({ id: "0001", title: "alpha only" }),
      mem({ id: "0002", title: "beta only" }),
      mem({ id: "0003", title: "alpha beta" }),
    ];
    expect(searchNotes(list, "alpha AND beta").map((x) => x.note.id)).toEqual(["0003"]);
  });

  it("expands a bounded prefix to field tokens with the stem kept in explanations", () => {
    const list = [
      mem({ id: "0001", title: "kubernetes cluster notes" }),
      mem({ id: "0002", title: "k8s notes" }),
    ];
    const r = searchNotes(list, "kuber*", undefined, { explain: true });
    expect(r.map((x) => x.note.id)).toEqual(["0001"]);
    const c = r[0]?.explanation?.contributions[0];
    expect(c).toMatchObject({ field: "title", token: "kuber", component: "prefix" });
  });

  it("scopes field filters; AND composition makes them hard requirements", () => {
    const list = [
      mem({ id: "0001", title: "auth everywhere", tags: ["ops"] }),
      mem({ id: "0002", title: "unrelated title", tags: ["auth"] }),
    ];
    expect(searchNotes(list, "tag:auth").map((x) => x.note.id)).toEqual(["0002"]);
    // no entry carries auth in both fields
    expect(searchNotes(list, "tag:auth AND title:auth").map((x) => x.note.id)).toEqual([]);
  });

  it("combines field filters with OR groups and AND precedence", () => {
    const list = [
      mem({ id: "0001", title: "deploy guide", tags: ["ops"] }),
      mem({ id: "0002", title: "runbook", body: "deploy the proxy" }),
    ];
    // (tag:ops OR body:deploy) AND title:deploy
    const r = searchNotes(list, "tag:ops OR body:deploy AND title:deploy");
    expect(r.map((x) => x.note.id)).toEqual(["0001"]);
  });

  it("exposes BM25 components in explanations that sum to the score", () => {
    const list = [
      mem({
        id: "0001",
        title: "auth guide",
        type: "note",
        tags: ["auth"],
        body: "auth note",
        pinned: true,
      }),
    ];
    const r = searchNotes(list, "auth note", undefined, { explain: true });
    const contributions = r[0]?.explanation?.contributions ?? [];
    expect(contributions.map((c) => [c.field, c.component])).toEqual([
      ["tag", "bm25"],
      ["title", "bm25"],
      ["body", "bm25"],
      ["type", "bm25"],
      ["body", "bm25"],
      ["pinned", "pinned"],
    ]);
    expect(contributions.reduce((s, c) => s + c.score, 0)).toBe(r[0]?.score);
  });

  it("breaks score ties by note id ascending", () => {
    const list = [
      mem({ id: "0002", title: "same words here" }),
      mem({ id: "0001", title: "same words here" }),
    ];
    const r = searchNotes(list, "same words");
    expect(r.map((x) => x.note.id)).toEqual(["0001", "0002"]);
    expect(r[0]?.score).toBe(r[1]?.score);
  });

  it("searchNotesLegacy keeps the pre-ENG-18 fixed-points behavior for shadow comparison", () => {
    const r = searchNotesLegacy(sample, "auth");
    expect(r.map((x) => x.note.id)).toEqual(["0003", "0001"]);
    expect(r[0]?.score).toBe(8);
    expect(r[1]?.score).toBe(5);
    const uni = searchNotesLegacy(
      [mem({ id: "u4", title: "Plain Cafe", tags: ["résumé"] })],
      "resume",
    );
    expect(uni[0]?.score).toBe(5);
    // substring semantics: a single letter matches inside words
    const sub = searchNotesLegacy(sample, "a", 1);
    expect(sub).toHaveLength(1);
    // legacy explanations carry no component field
    const explained = searchNotesLegacy(sample, "auth", undefined, { explain: true });
    expect(explained[0]?.explanation?.contributions[0]).not.toHaveProperty("component");
  });
});

describe("call-form identifier ranking (ENG-60)", () => {
  it("searchNotes ranks the exact identifier document first for a call-form query", () => {
    // Corpus case-code-identifiers-27 pair: the required document holds the
    // bare identifier only; the rival matches the loose query words.
    const entries: Note[] = [
      mem({
        id: "req",
        title: "exportStatic writes gzipped bundles",
        type: "note",
        tags: ["export", "api"],
        body: "`exportStatic` writes gzipped bundles alongside the raw sources.",
      }),
      mem({
        id: "rival",
        title: "Static export gzip level is 6",
        type: "fact",
        tags: ["export", "limits"],
        body: "Static export writes gzip level 6, balancing archive size against build CPU.",
      }),
    ];
    const r = searchNotes(entries, "exportStatic(outDir) behavior", 20);
    expect(r[0]?.note.id).toBe("req");
    expect(r.map((x) => x.note.id)).toContain("rival");
  });
});

describe("searchNotes: alias field (ENG-47)", () => {
  it("explains an alias-only match with alias contributions summing to the score", () => {
    const list = [mem({ id: "0001", title: "", type: "note", aliases: ["postgres"] })];
    const r = searchNotes(list, "postgres", undefined, { explain: true });
    expect(r).toHaveLength(1);
    expect(r[0]?.explanation?.contributions).toEqual([
      { field: "alias", token: "postgres", score: expect.any(Number), component: "bm25" },
    ]);
    expect(r[0]?.explanation?.contributions.reduce((s, c) => s + c.score, 0)).toBe(r[0]?.score);
  });

  it("keeps alias-free scores bit-identical and tie order unchanged (D4)", () => {
    const solo = searchNotes([mem({ id: "0001", title: "alpha" })], "alpha");
    expect(solo[0]?.score).toBe(0.39229373516151933);
    const pair = [
      mem({ id: "0002", title: "alpha", aliases: ["unrelated"] }),
      mem({ id: "0001", title: "alpha" }),
    ];
    const r = searchNotes(pair, "alpha");
    expect(r.map((x) => x.note.id)).toEqual(["0001", "0002"]);
    expect(r[0]?.score).toBe(r[1]?.score);
  });

  it("keeps searchNotesLegacy alias-free for shadow comparison", () => {
    const list = [mem({ id: "l1", title: "", type: "note", aliases: ["auth"] })];
    expect(searchNotesLegacy(list, "auth")).toEqual([]);
    expect(searchNotes(list, "auth").map((x) => x.note.id)).toEqual(["l1"]);
  });

  it("degrades an alias:-prefixed chunk to plain words; a title-only match still surfaces (D1)", () => {
    const list = [mem({ id: "d1", title: "auth", type: "note" })];
    const r = searchNotes(list, "alias:auth", undefined, { explain: true });
    expect(r.map((x) => x.note.id)).toEqual(["d1"]);
    expect(r[0]?.explanation?.contributions[0]).toMatchObject({
      field: "title",
      token: "auth",
      component: "bm25",
    });
  });
});

describe("ENG-19 contextual retrieval", () => {
  it("retrieves exact triggers with an explanation", () => {
    const entry = mem({ id: "trigger", title: "Database convention", triggers: ["fix login"] });
    const results = searchNotes([entry], "fix login", undefined, { explain: true });
    expect(results[0]?.note.id).toBe("trigger");
    expect(results[0]?.explanation?.contributions).toContainEqual({
      field: "trigger",
      token: "fix login",
      score: 4,
      component: "trigger",
    });
    expect(searchNotes([entry], "fix logins")).toEqual([]);
  });
  it("filters scoped entries only with an explicit path", () => {
    const entries = [
      mem({ id: "scoped", title: "auth", appliesTo: ["packages/api/**"] }),
      mem({ id: "global", title: "auth" }),
    ];
    expect(searchNotes(entries, "auth")).toHaveLength(2);
    expect(
      searchNotes(entries, "auth", undefined, { currentPath: "packages/web/a.ts" }).map(
        (r) => r.note.id,
      ),
    ).toEqual(["global"]);
    expect(
      searchNotes(entries, "auth", undefined, { currentPath: "packages/api/a.ts" }),
    ).toHaveLength(2);
    expect(() => searchNotes(entries, "auth", undefined, { currentPath: "../secret" })).toThrow();
  });
});

describe("trigger review regressions", () => {
  it("uses parsed structure instead of raw punctuation", () => {
    for (const query of ["node:fs", "a*", "alpha OR beta"]) {
      const entry = mem({ id: "trigger", title: "unrelated", triggers: [query] });
      expect(searchNotes([entry], query)[0]?.score).toBe(4);
    }
    for (const query of ["title:missing", '"missing phrase"', "missing*", "missing AND absent"]) {
      const entry = mem({ id: "trigger", title: "unrelated", triggers: [query] });
      expect(searchNotes([entry], query)).toEqual([]);
    }
  });
  it("adds four to the lexical score even when lexical retrieval abstains", () => {
    const query = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima";
    const entry = mem({ id: "trigger", title: "bravo", triggers: [query] });
    const list = [
      entry,
      ...Array.from({ length: 10 }, (_, i) => mem({ id: `f${i}`, title: "bravo filler" })),
    ];
    expect(
      searchNotes(
        list.map((m) => ({ ...m, triggers: [] })),
        query,
      ),
    ).toEqual([]);
    const lexical = rankEntries(list, parseQuery(query), { explain: true }).find(
      (r) => r.note === entry,
    )!;
    for (const explain of [true, false]) {
      const result = searchNotes(list, query, 1, { explain })[0]!;
      expect(result.note.id).toBe("trigger");
      expect(result.score).toBe(lexical.score + 4);
      if (explain)
        expect(result.explanation?.contributions).toEqual([
          ...lexical.explanation!.contributions,
          { field: "trigger", token: query, score: 4, component: "trigger" },
        ]);
      else expect(result.explanation).toBeUndefined();
    }
  });
});
