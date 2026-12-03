import { personalStoreName } from "./paths.js";
/**
 * Output formatting helpers. All return plain strings; chalk handles TTY vs
 * piped automatically (colors are stripped when output is not a TTY).
 */
import { searchRelevance } from "./search-output.js";
import { matchingSnippet } from "./snippets.js";
import chalk from "chalk";
import type { Engram, EngramType } from "./domain.js";
import type { LinkAdjacency, LinkTargetResolution } from "./links.js";
import type { SearchResult } from "./search.js";
import { truncate } from "./util.js";

function typeColor(type: EngramType): string {
  switch (type) {
    case "decision":
      return chalk.magenta(type);
    case "fact":
      return chalk.cyan(type);
    case "preference":
      return chalk.blue(type);
    case "issue":
      return chalk.red(type);
    case "context":
      return chalk.green(type);
    default:
      return chalk.gray(type);
  }
}

function dateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 10);
}

function tagsStr(tags: ReadonlyArray<string>): string {
  if (!tags.length) return "";
  return " " + tags.map((t) => chalk.gray(`#${t}`)).join(" ");
}

/** One-line summary used by `list` and `context` digests. */
export function summaryLine(m: Engram): string {
  const pin = m.pinned ? chalk.yellow("★ ") : "  ";
  return `${pin}${chalk.bold(m.id)} ${typeColor(m.type)} ${m.title}${tagsStr(m.tags)}`;
}

/** Render the `list` view. */
export function renderList(engrams: ReadonlyArray<Engram>): string {
  if (!engrams.length) return chalk.gray("(no engrams)");
  return engrams
    .map((m) => {
      const line = summaryLine(m);
      const meta = chalk.gray(`      ${dateShort(m.updated)}${m.author ? ` · ${m.author}` : ""}`);
      const preview = m.body ? chalk.gray(`      ${truncate(m.body, 90)}`) : "";
      return `${line}\n${meta}${preview ? "\n" + preview : ""}`;
    })
    .join("\n");
}

/** Render a single engram in full (the `show` view). */
export function renderFull(m: Engram): string {
  // Lifecycle/provenance block: only defined values get labels, so old
  // entries render exactly as before. reviewAfter/expires are shown as the
  // exact stored instants, never date-shortened: the boundary is the
  // timestamp, not the day.
  const lifecycle: string[] = [];
  if (m.status !== undefined) lifecycle.push(`status: ${m.status}`);
  if (m.supersedes !== undefined) lifecycle.push(`supersedes: ${m.supersedes}`);
  /* ENG-42: one ordered line when the list is defined and non-empty; absent
   * and empty lists print nothing (an empty list is a stored value, but it
   * has nothing to show). */
  if (m.related !== undefined && m.related.length > 0) {
    lifecycle.push(`related: ${m.related.join(", ")}`);
  }
  /* ENG-46: one ordered aliases line when non-empty; absent and empty lists
   * print nothing. Sits right after the related line (R14-d). */
  if (m.importance !== undefined) lifecycle.push(`importance: ${m.importance}`);
  for (const name of ["triggers", "appliesTo"] as const) {
    if (m[name]?.length) lifecycle.push(`${name}: ${m[name]!.join(", ")}`);
  }
  if (m.aliases.length > 0) {
    lifecycle.push(`aliases: ${m.aliases.join(", ")}`);
  }
  if (m.reviewAfter !== undefined) lifecycle.push(`review-after: ${m.reviewAfter}`);
  if (m.expires !== undefined) lifecycle.push(`expires: ${m.expires}`);
  const source = [m.sourceType, m.sourceRef].filter((p) => p !== undefined).join(" · ");
  if (source !== "") lifecycle.push(`source: ${source}`);
  const block =
    lifecycle.length > 0 ? "\n" + chalk.gray(lifecycle.map((l) => `  ${l}`).join("\n")) : "";

  const head = [
    `${chalk.bold(m.id)} ${chalk.bold(m.title)}`,
    `${typeColor(m.type)}${tagsStr(m.tags)}${m.pinned ? " " + chalk.yellow("★ pinned") : ""}`,
    chalk.gray(
      `${dateShort(m.created)}${m.updated !== m.created ? ` (updated ${dateShort(m.updated)})` : ""}${m.author ? ` · ${m.author}` : ""}`,
    ),
  ].join("\n");
  return `${head}${block}\n\n${m.body || chalk.gray("(no body)")}`;
}

/** Render search results with scores. */
export function renderSearch(results: ReadonlyArray<SearchResult>, query = ""): string {
  if (!results.length) return chalk.gray("(no matches)");
  return results
    .map(({ engram: m, score }) => {
      const line = summaryLine(m);
      const meta = chalk.gray(
        `      ${dateShort(m.updated)} · score ${score}${m.author ? ` · ${m.author}` : ""}`,
      );
      const snippet = matchingSnippet(m.body, query);
      const reason = `      ${searchRelevance(m, query)}`;
      const preview = snippet === null ? "" : chalk.gray(`      ${JSON.stringify(snippet)}`);
      return `${line}\n${meta}\n${reason}${preview ? "\n" + preview : ""}`;
    })
    .join("\n");
}

export interface ContextOpts {
  readonly query?: string;
  readonly full?: boolean;
  readonly scope: string;
  readonly root?: string | null;
}

/** Render an agent-ready context digest (the `context` command). */
export function renderContext(engrams: ReadonlyArray<Engram>, opts: ContextOpts): string {
  if (!engrams.length) {
    return chalk.gray(`No engrams in scope "${opts.scope}".`);
  }

  // Query mode: dump full bodies of matches.
  if (opts.query) {
    const header = `# Engram search: "${opts.query}" (${engrams.length})\n`;
    return (
      header +
      engrams
        .map(
          (m) =>
            `## [${m.id}] ${m.title}\n${m.type} · ${dateShort(m.updated)}${m.author ? ` · ${m.author}` : ""}${tagsStr(m.tags)}\n\n${m.body || "_(no body)_"}`,
        )
        .join("\n\n---\n\n")
    );
  }

  // Digest / full mode.
  const where =
    opts.scope === "personal"
      ? `personal engram (~/${personalStoreName()})`
      : `project engram${opts.root ? ` (${opts.root})` : ""}`;
  const header = `# ${where}\n${engrams.length} engram${engrams.length === 1 ? "" : "s"}.`;

  if (opts.full) {
    return (
      header +
      "\n\n" +
      engrams
        .map(
          (m) =>
            `## [${m.id}] ${m.title}\n${m.type}${tagsStr(m.tags)} · ${dateShort(m.updated)}\n\n${m.body || "_(no body)_"}`,
        )
        .join("\n\n---\n\n")
    );
  }

  // Compact digest: group decisions/pinned first, then the rest.
  const decisions = engrams.filter((m) => m.type === "decision" || m.pinned);
  const rest = engrams.filter((m) => !(m.type === "decision" || m.pinned));
  const blocks: string[] = [];
  if (decisions.length) {
    blocks.push(`## Decisions & pinned\n${decisions.map(summaryLine).join("\n")}`);
  }
  if (rest.length) {
    blocks.push(`## Other\n${rest.map(summaryLine).join("\n")}`);
  }
  return `${header}\n\n${blocks.join("\n\n")}`;
}

/* ------------------------- ENG-45: links view ------------------------- */

/** One row of the flattened links stream: every outgoing resolution first,
 * then every incoming backlink. Serializable plain data so the shared op and
 * the CLI build the same shape from the same adjacency and pre-slice it with
 * the same pagination math. */
export type LinksRow = (
  | { readonly direction: "outgoing"; readonly resolution: LinkTargetResolution }
  | { readonly direction: "incoming"; readonly entry: Engram }
) & { readonly relation?: "supersedes" | "superseded by" | "related" | "related by" };

/** Direct edges only; lifecycle history remains visible even when inactive. */
export function linkRows(adjacency: LinkAdjacency): LinksRow[] {
  return [
    ...(adjacency.supersedes
      ? [
          {
            direction: "outgoing" as const,
            resolution: adjacency.supersedes,
            relation: "supersedes" as const,
          },
        ]
      : []),
    ...adjacency.outgoing.map((resolution) => ({
      direction: "outgoing" as const,
      resolution,
      ...(adjacency.includeLifecycle ? { relation: "related" as const } : {}),
    })),
    ...(adjacency.supersededBy ?? []).map((entry) => ({
      direction: "incoming" as const,
      entry,
      relation: "superseded by" as const,
    })),
    ...adjacency.incoming.map((entry) => ({
      direction: "incoming" as const,
      entry,
      ...(adjacency.includeLifecycle ? { relation: "related by" as const } : {}),
    })),
  ];
}

/** The pre-sliced page handed to renderLinks: the row window plus the numbers
 * needed to describe an empty window explicitly. The pagination footer is not
 * part of the formatter. */
export interface LinksPage {
  /** 0-based offset of the first row in `rows` within the flattened stream. */
  readonly offset: number;
  /** Total rows in the flattened stream (both directions). */
  readonly total: number;
  /** The rows on this page, in stream order. */
  readonly rows: ReadonlyArray<LinksRow>;
}

/** Bounded claimant context: at most this many paths, then a `+N more` line. */
const CLAIMANT_PREVIEW = 3;

function claimantLines(claimants: ReadonlyArray<string>, indent: string): string[] {
  const lines = claimants.slice(0, CLAIMANT_PREVIEW).map((p) => `${indent}${p}`);
  const rest = claimants.length - Math.min(claimants.length, CLAIMANT_PREVIEW);
  if (rest > 0) lines.push(`${indent}+${rest} more`);
  return lines;
}

/** Plain-text tag suffix. renderLinks never uses chalk (R11): the no-ANSI
 * contract holds by construction, and character math stays identical for the
 * op and the CLI regardless of TTY detection. */
function plainTags(tags: ReadonlyArray<string>): string {
  return tags.length ? " " + tags.map((t) => `#${t}`).join(" ") : "";
}

function targetHeader(target: LinkTargetResolution): string {
  if (target.status === "found") {
    return `Links for ${target.id} - ${linksTitle(target.entry.title)} (${target.entry.type})`;
  }
  if (target.status === "missing") return `Links for ${target.id} - MISSING`;
  return `Links for ${target.id} - AMBIGUOUS (${target.claimants.length} claimants)`;
}

/** P1b: the target header repeats on every page, so its title is bounded with
 * ENG-77's convention: at most this many characters, always cut at the first
 * newline (for short titles too, F4), with an explicit `… (+N chars)` marker
 * naming the elision. The header block is therefore guaranteed newline-free
 * per line, which the op and CLI composer rely on when splitting single-row
 * pages into reusable row chunks. Row titles stay verbatim: a pathological
 * row costs exactly one page and advances deterministically; it can never
 * loop or hide other rows. */
const LINKS_TITLE_BUDGET = 1024;

function linksTitle(title: string): string {
  const newlineIndex = title.indexOf("\n");
  if (newlineIndex !== -1 && newlineIndex <= LINKS_TITLE_BUDGET) {
    return `${title.slice(0, newlineIndex)} … (+${title.length - newlineIndex} chars)`;
  }
  if (title.length <= LINKS_TITLE_BUDGET) return title;
  return `${title.slice(0, LINKS_TITLE_BUDGET)} … (+${title.length - LINKS_TITLE_BUDGET} chars)`;
}

function rowLines(row: LinksRow): string[] {
  if (row.direction === "outgoing") {
    const r = row.resolution;
    if (r.status === "found") {
      return [`  ${r.id} ${r.entry.type} ${r.entry.title}${plainTags(r.entry.tags)}`];
    }
    if (r.status === "missing") return [`  ${r.id} MISSING`];
    return [
      `  ${r.id} AMBIGUOUS (${r.claimants.length} claimants)`,
      ...claimantLines(r.claimants, "    "),
    ];
  }
  const m = row.entry;
  return [`  ${m.id} ${m.type} ${m.title}${plainTags(m.tags)} (created ${dateShort(m.created)})`];
}

/** Render one page of the link graph around one entry (ENG-45). The formatter
 * resolves nothing and touches no store: it renders the given adjacency
 * header and the pre-sliced row window, with `Outgoing` and `Incoming`
 * section labels in fixed order (a label appears only when its direction has
 * rows on this page). Genuinely empty sections print `(none)`; a window at or
 * past the total prints an explicit offset note instead. */
export function renderLinks(adjacency: LinkAdjacency, page: LinksPage): string {
  const lines: string[] = [
    targetHeader(adjacency.target).replace(
      /^Links/,
      adjacency.includeLifecycle ? "Related" : "Links",
    ),
  ];
  if (adjacency.target.status === "ambiguous") {
    lines.push(...claimantLines(adjacency.target.claimants, "    "));
  }
  lines.push("");

  if (page.rows.length === 0) {
    if (page.total > 0) {
      lines.push(`(offset ${page.offset} past the end - ${page.total} rows total)`);
    } else {
      lines.push("Outgoing", "  (none)", "", "Incoming", "  (none)");
    }
    return lines.join("\n");
  }

  let current: LinksRow["direction"] | null = null;
  for (const row of page.rows) {
    if (row.direction !== current) {
      if (current !== null) lines.push("");
      current = row.direction;
      lines.push(current === "outgoing" ? "Outgoing" : "Incoming");
    }
    lines.push(
      ...rowLines(row).map((line) =>
        row.relation ? `  [${row.relation}] ${line.trimStart()}` : line,
      ),
    );
  }
  return lines.join("\n");
}
