/**
 * The `/foretext` slash command — a single dispatcher over the shared ops.
 *
 *   /foretext                      digest (context)
 *   /foretext context [scope]
 *   /foretext search <query>
 *   /foretext show <id>
 *   /foretext links <id> [--scope project|personal] [--offset n] [--limit n]
 *   /foretext add <title> -- <body> [--type X] [--scope Y] [--tags a,b] [--pinned]
 *   /foretext edit <id> [flags] [-- <body>]
 *   /foretext init [tracked|untracked]
 *   /foretext help
 */
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { NoteType, Scope, SourceType, Status } from "@foretext/core";
import { NOTE_STATUSES, NOTE_TYPES, SOURCE_TYPES, splitAliasList } from "@foretext/core";
import {
  addOp,
  contextDigest,
  editOp,
  initOp,
  linksOp,
  relatedOp,
  searchOp,
  showOp,
} from "../shared/ops.js";
import { MAX_LINKS_LIMIT } from "../shared/pagination.js";
import { runOp } from "./run.js";

const HELP = [
  "note - git-native memory for you and your team",
  "",
  "  /foretext                  show the context digest (decisions & pinned first)",
  "  /foretext context [scope]  digest for scope: project | personal | both",
  "  /foretext search <query>   keyword search across recorded notes",
  "  /foretext show <id>        read one full entry (unique prefixes work)",
  "  /foretext related <id>     lifecycle lineage + explicit links (exact id)",
  "  /foretext links <id>       link graph: outgoing related + incoming backlinks (exact id)",
  "      flags: --scope project|personal   --offset n   --limit n (max " + MAX_LINKS_LIMIT + ")",
  "  /foretext add [--confirm-write] <title> -- <body>   record an entry",
  "      flags: --type decision|fact|preference|note|issue|context",
  "             --scope project|personal   --tags a,b   --aliases a,b   --pinned",
  "             --status active|superseded|archived   --supersedes <id>",
  "             --review-after <ts>   --expires <ts>",
  "             --source-type conversation|file|url|command|other",
  "             --source-ref <ref>   quote it if it contains spaces",
  "  /foretext edit <id> [flags] [-- <body>]   edit an entry (unique prefixes work)",
  "      flags: --title <title>   --type decision|fact|preference|note|issue|context",
  "             --tags a,b   --aliases a,b   --scope project|personal   --pinned | --no-pinned",
  "             --author <name>   --confirm-write",
  "             --status active|superseded|archived   --supersedes <id>",
  "             --review-after <ts>   --expires <ts>",
  "             --source-type conversation|file|url|command|other",
  '             --source-ref <ref>   quote multiword values: --title "Two words"',
  "             clear a field: --clear-status   --clear-supersedes",
  "             --clear-review-after   --clear-expires   --clear-source-type",
  "             --clear-source-ref   --clear-aliases",
  "  /foretext init [tracked|untracked]  initialize project memory here",
  "",
  "Agents: prefer the foretext_context / foretext_search / foretext_show / foretext_add / foretext_edit tools.",
].join("\n");

interface ParsedAdd {
  title: string;
  body: string;
  type?: NoteType;
  scope?: Scope;
  tags?: string[];
  aliases?: ReadonlyArray<string>;
  pinned?: boolean;
  confirmWrite?: boolean;
  status?: Status;
  supersedes?: string;
  reviewAfter?: string;
  expires?: string;
  sourceType?: SourceType;
  sourceRef?: string;
}

const parseAddError = (error: string): { ok: false; error: string } => ({ ok: false, error });

function parseAdd(rest: string): ParsedAdd | { ok: false; error: string } {
  const parsed: ParsedAdd = { title: "", body: "" };
  // The confirmation flag comes first so a flag-looking phrase in a title
  // or body can never turn an ordinary write into a confirmed one.
  const confirmation = /^--confirm-write\s+/.exec(rest);
  parsed.confirmWrite = confirmation !== null;
  let work = ` ${confirmation === null ? rest : rest.slice(confirmation[0].length)} `;
  const flag = (name: string): string | null => {
    const m = work.match(new RegExp(`\\s${name}\\s+([^\\s]+)`));
    if (!m) return null;
    work = work.replace(m[0], " ");
    return m[1];
  };
  const type = flag("--type");
  if (type !== null) {
    if (!(NOTE_TYPES as readonly string[]).includes(type)) {
      return parseAddError(`Invalid --type "${type}". Valid: ${NOTE_TYPES.join(" | ")}`);
    }
    parsed.type = type as NoteType;
  }
  const scope = flag("--scope");
  if (scope !== null) {
    if (scope !== "project" && scope !== "personal") {
      return parseAddError(`Invalid --scope "${scope}". Valid: project | personal`);
    }
    parsed.scope = scope;
  }
  const status = flag("--status");
  if (status !== null) {
    if (!(NOTE_STATUSES as readonly string[]).includes(status)) {
      return parseAddError(`Invalid --status "${status}". Valid: ${NOTE_STATUSES.join(" | ")}`);
    }
    parsed.status = status as Status;
  }
  const sourceType = flag("--source-type");
  if (sourceType !== null) {
    if (!(SOURCE_TYPES as readonly string[]).includes(sourceType)) {
      return parseAddError(
        `Invalid --source-type "${sourceType}". Valid: ${SOURCE_TYPES.join(" | ")}`,
      );
    }
    parsed.sourceType = sourceType as SourceType;
  }
  const supersedes = flag("--supersedes");
  if (supersedes !== null) parsed.supersedes = supersedes;
  const reviewAfter = flag("--review-after");
  if (reviewAfter !== null) parsed.reviewAfter = reviewAfter;
  const expires = flag("--expires");
  if (expires !== null) parsed.expires = expires;
  // Explicit grammar: a quoted reference (any content) or a single token.
  // Anything else would silently truncate, so quoting is the disclosed rule.
  const sourceRef = work.match(/\s--source-ref\s+(?:"([^"]*)"|'([^']*)'|([^\s]+))/);
  if (sourceRef) {
    work = work.replace(sourceRef[0], " ");
    parsed.sourceRef = sourceRef[1] ?? sourceRef[2] ?? sourceRef[3];
  }
  const tags = flag("--tags");
  if (tags)
    parsed.tags = tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
  // ENG-46: commas-only split with empty members preserved, so the core
  // boundary rejects them with the same wording as the CLI flags (R6/R14a).
  // ENG-46 (P1-2/R16): quote-aware like the edit parser, so a quoted value
  // may contain spaces and commas. A missing value (bare flag or end of
  // input) is an error, never a consumed token.
  if (/\s--aliases(\s|$)/.test(work)) {
    const aliasesMatch = work.match(/\s--aliases\s+(?:"([^"]*)"|'([^']*)'|([^\s]+))/);
    if (aliasesMatch === null) return parseAddError("Missing value for --aliases.");
    work = work.replace(aliasesMatch[0], " ");
    const raw = aliasesMatch[1] ?? aliasesMatch[2] ?? aliasesMatch[3]!;
    if (aliasesMatch[3] !== undefined && raw.startsWith("--")) {
      return parseAddError("Missing value for --aliases.");
    }
    parsed.aliases = splitAliasList(raw);
  }
  if (/\s--pinned\b/.test(work)) {
    parsed.pinned = true;
    work = work.replace(/\s--pinned\b/, " ");
  }
  const [title, ...bodyParts] = work.trim().split(/\s+--\s+/);
  parsed.title = (title ?? "").trim();
  parsed.body = bodyParts.join(" -- ").trim();
  return parsed;
}

/* --------------------------- edit parsing --------------------------- */

interface ParsedEdit {
  id: string;
  scope?: Scope;
  title?: string;
  type?: NoteType;
  tags?: string[];
  aliases?: ReadonlyArray<string> | null;
  body?: string;
  pinned?: boolean;
  confirmWrite?: boolean;
  author?: string;
  status?: Status | null;
  supersedes?: string | null;
  reviewAfter?: string | null;
  expires?: string | null;
  sourceType?: SourceType | null;
  sourceRef?: string | null;
}

const parseEditError = (error: string): { ok: false; error: string } => ({ ok: false, error });

interface CommandToken {
  /** Quote-stripped content. */
  readonly value: string;
  /** The exact raw slice this token came from (quotes included). */
  readonly raw: string;
  /** Index just past the token in the raw input. */
  readonly end: number;
}

/** Split a raw command tail into whitespace-separated tokens, treating
 * single- and double-quoted spans as literal content (quotes stripped,
 * usable anywhere inside a token). Unclosed quotes are an error: they would
 * silently mis-parse everything after them. Scoped to slash commands; the
 * parseAdd grammar above keeps its own long-standing behavior. */
const tokenizeCommand = (input: string): CommandToken[] | { error: string } => {
  const tokens: CommandToken[] = [];
  let i = 0;
  while (i < input.length) {
    while (i < input.length && /\s/.test(input[i]!)) i += 1;
    if (i >= input.length) break;
    const start = i;
    let value = "";
    while (i < input.length && !/\s/.test(input[i]!)) {
      const ch = input[i]!;
      if (ch === '"' || ch === "'") {
        const close = input.indexOf(ch, i + 1);
        if (close === -1) {
          return {
            error: 'Unmatched quote. Quote multiword values like --title "Two words".',
          };
        }
        value += input.slice(i + 1, close);
        i = close + 1;
      } else {
        value += ch;
        i += 1;
      }
    }
    tokens.push({ value, raw: input.slice(start, i), end: i });
  }
  return tokens;
};

/** Lifecycle flags: the value flag and its paired clear flag. */
const LIFECYCLE_FLAG_PAIRS = [
  { value: "--status", clear: "--clear-status", field: "status" },
  { value: "--supersedes", clear: "--clear-supersedes", field: "supersedes" },
  { value: "--review-after", clear: "--clear-review-after", field: "reviewAfter" },
  { value: "--expires", clear: "--clear-expires", field: "expires" },
  { value: "--source-type", clear: "--clear-source-type", field: "sourceType" },
  { value: "--source-ref", clear: "--clear-source-ref", field: "sourceRef" },
] as const;

const EDIT_USAGE = "Usage: /foretext edit <id> [flags] [-- <body>]";

/** Every recognized flag spelling. A bare token with one of these raw forms
 * can never be a flag's value: the value is simply missing. Quoting is the
 * way to pass flag-looking text — the tokenizer keeps the quote characters
 * in a quoted token's `raw`, so a quoted "--clear-status" is still accepted
 * as a value while a bare one is rejected. The body delimiter (`--`) never
 * enters the flag walk at all: everything from the first bare `--` token on
 * is the body, taken verbatim. */
const FLAG_SPELLINGS = new Set([
  "--title",
  "--type",
  "--tags",
  "--aliases",
  "--clear-aliases",
  "--scope",
  "--pinned",
  "--no-pinned",
  "--author",
  "--confirm-write",
  ...LIFECYCLE_FLAG_PAIRS.flatMap((p) => [p.value, p.clear]),
]);

/** Parse `/foretext edit` arguments: the first token is the id (or unique
 * prefix), then field flags, then an optional ` -- <body>` delimiter. The
 * body is everything after the first bare `--` token, verbatim, so
 * flag-looking text inside it is never parsed as flags. All conflicts and
 * unknown values are rejected here, before anything runs. */
function parseEdit(rest: string): ParsedEdit | { ok: false; error: string } {
  const tokens = tokenizeCommand(rest);
  if ("error" in tokens) return parseEditError(tokens.error);
  if (tokens.length === 0) return parseEditError(EDIT_USAGE);
  const head = tokens[0]!;
  if (head.raw.startsWith("--")) {
    return parseEditError(`Missing id. ${EDIT_USAGE}`);
  }

  const dashIndex = tokens.findIndex((t) => t.raw === "--");
  const flagTokens = tokens.slice(1, dashIndex === -1 ? tokens.length : dashIndex);
  const parsed: ParsedEdit = { id: head.value };
  const bodyPresent = dashIndex !== -1;
  if (bodyPresent) parsed.body = rest.slice(tokens[dashIndex]!.end).trim();

  const setFlags = new Set<string>();
  const clearFlags = new Set<string>();
  let aliasesFlag: "set" | "clear" | undefined;
  let fieldCount = 0;
  const nextValue = (): string | null => {
    const t = flagTokens[k + 1];
    // A bare recognized flag is a missing value, never a literal value.
    if (t !== undefined && FLAG_SPELLINGS.has(t.raw)) return null;
    k += 1;
    return t?.value ?? null;
  };
  const assignLifecycle = (
    field: (typeof LIFECYCLE_FLAG_PAIRS)[number]["field"],
    value: string | null,
  ): void => {
    (parsed as unknown as Record<string, string | null>)[field] = value;
  };
  let k = 0;
  for (k = 0; k < flagTokens.length; k += 1) {
    const t = flagTokens[k]!;
    const lifecycle = LIFECYCLE_FLAG_PAIRS.find((p) => p.value === t.raw || p.clear === t.raw);
    if (lifecycle !== undefined) {
      if (t.raw === lifecycle.clear) {
        assignLifecycle(lifecycle.field, null);
        clearFlags.add(lifecycle.field);
      } else {
        const v = nextValue();
        if (v === null) return parseEditError(`Missing value for ${t.raw}.`);
        assignLifecycle(lifecycle.field, v);
        setFlags.add(lifecycle.field);
      }
      fieldCount += 1;
      continue;
    }
    switch (t.raw) {
      case "--confirm-write":
        parsed.confirmWrite = true;
        continue;
      case "--title": {
        const v = nextValue();
        if (v === null) return parseEditError("Missing value for --title.");
        parsed.title = v;
        break;
      }
      case "--type": {
        const v = nextValue();
        if (v === null) return parseEditError("Missing value for --type.");
        if (!(NOTE_TYPES as readonly string[]).includes(v)) {
          return parseEditError(`Invalid --type "${v}". Valid: ${NOTE_TYPES.join(" | ")}`);
        }
        parsed.type = v as NoteType;
        break;
      }
      case "--tags": {
        const v = nextValue();
        if (v === null) return parseEditError("Missing value for --tags.");
        parsed.tags = v
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean);
        break;
      }
      case "--aliases": {
        if (aliasesFlag === "clear") {
          return parseEditError("Use either --aliases or --clear-aliases, not both.");
        }
        aliasesFlag = "set";
        const v = nextValue();
        if (v === null) return parseEditError("Missing value for --aliases.");
        // ENG-46: commas-only split with empty members preserved, so the
        // core boundary rejects them with the CLI flag wording (R6/R14a).
        parsed.aliases = splitAliasList(v);
        break;
      }
      case "--clear-aliases": {
        if (aliasesFlag === "set") {
          return parseEditError("Use either --aliases or --clear-aliases, not both.");
        }
        aliasesFlag = "clear";
        parsed.aliases = null;
        break;
      }
      case "--scope": {
        const v = nextValue();
        if (v === null) return parseEditError("Missing value for --scope.");
        if (v !== "project" && v !== "personal") {
          return parseEditError(`Invalid --scope "${v}". Valid: project | personal`);
        }
        parsed.scope = v;
        break;
      }
      case "--pinned":
      case "--no-pinned": {
        const pin = t.raw === "--pinned";
        if (parsed.pinned !== undefined && parsed.pinned !== pin) {
          return parseEditError("Use either --pinned or --no-pinned, not both.");
        }
        parsed.pinned = pin;
        break;
      }
      case "--author": {
        const v = nextValue();
        if (v === null) return parseEditError("Missing value for --author.");
        parsed.author = v;
        break;
      }
      default:
        return parseEditError(`Unknown flag "${t.raw}". ${EDIT_USAGE}`);
    }
    fieldCount += 1;
  }

  for (const pair of LIFECYCLE_FLAG_PAIRS) {
    if (setFlags.has(pair.field) && clearFlags.has(pair.field)) {
      return parseEditError(`Use either ${pair.value} or ${pair.clear}, not both.`);
    }
  }
  if (fieldCount === 0 && !bodyPresent) {
    return parseEditError(`Nothing to edit. Pass a field flag or a " -- " body. ${EDIT_USAGE}`);
  }
  return parsed;
}

/* --------------------------- links parsing --------------------------- */

interface ParsedLinks {
  id: string;
  scope?: Scope;
  offset?: number;
  limit?: number;
}

const LINKS_USAGE =
  "Usage: /foretext links <id> [--scope project|personal] [--offset n] [--limit n]";

/** Recognized links flags: a bare one is a missing value, never a literal. */
const LINKS_FLAGS = new Set(["--scope", "--offset", "--limit"]);

const parseLinksError = (error: string): { ok: false; error: string } => ({ ok: false, error });

const isNonNegativeInteger = (v: string): boolean =>
  /^\d+$/.test(v) && Number.isSafeInteger(Number(v));

/** Parse `/foretext links` arguments: exact id first, then value flags. Rejects
 * missing ids, unknown flags, repeated value flags, non-integers, negative
 * offsets, zero or excessive limits, and trailing positional arguments —
 * all before the operation runs. Exact ids only: graph semantics, no
 * prefix resolution. */
function parseLinks(rest: string): ParsedLinks | { ok: false; error: string } {
  const tokens = tokenizeCommand(rest);
  if ("error" in tokens) return parseLinksError(tokens.error);
  if (tokens.length === 0) return parseLinksError(LINKS_USAGE);
  const head = tokens[0]!;
  if (head.raw.startsWith("--")) {
    return parseLinksError(`Missing id. ${LINKS_USAGE}`);
  }

  const parsed: ParsedLinks = { id: head.value };
  const seen = new Set<string>();
  for (let k = 1; k < tokens.length; k += 1) {
    const t = tokens[k]!;
    if (!t.raw.startsWith("--")) {
      return parseLinksError(`Unexpected argument "${t.raw}". ${LINKS_USAGE}`);
    }
    if (!LINKS_FLAGS.has(t.raw)) {
      return parseLinksError(`Unknown flag "${t.raw}". ${LINKS_USAGE}`);
    }
    if (seen.has(t.raw)) {
      return parseLinksError(`Repeated flag ${t.raw}. ${LINKS_USAGE}`);
    }
    seen.add(t.raw);
    const value = tokens[k + 1];
    if (value === undefined || LINKS_FLAGS.has(value.raw)) {
      return parseLinksError(`Missing value for ${t.raw}. ${LINKS_USAGE}`);
    }
    k += 1;
    if (t.raw === "--scope") {
      if (value.value !== "project" && value.value !== "personal") {
        return parseLinksError(`Invalid --scope "${value.value}". Valid: project | personal`);
      }
      parsed.scope = value.value;
    } else if (t.raw === "--offset") {
      if (!isNonNegativeInteger(value.value)) {
        return parseLinksError("offset must be a nonnegative safe integer");
      }
      parsed.offset = Number(value.value);
    } else {
      if (!isNonNegativeInteger(value.value) || Number(value.value) < 1) {
        return parseLinksError("limit must be a positive safe integer");
      }
      if (Number(value.value) > MAX_LINKS_LIMIT) {
        return parseLinksError(`limit must be at most ${MAX_LINKS_LIMIT}`);
      }
      parsed.limit = Number(value.value);
    }
  }
  return parsed;
}

async function dispatch(
  args: string,
  ctx: ExtensionCommandContext,
  onWriteSuccess?: () => void,
): Promise<void> {
  const rest = args.trim();
  const sub = rest.split(/\s+/)[0] ?? "";
  const remainder = sub ? rest.slice(sub.length).trim() : rest;
  const notify = (text: string, level: "info" | "error" = "info"): void => {
    if (ctx.hasUI) ctx.ui.notify(text, level);
  };

  if (sub === "help" || sub === "?") {
    notify(HELP);
    return;
  }

  if (sub === "init") {
    let tracked = true;
    if (remainder === "untracked") tracked = false;
    else if (remainder === "tracked") tracked = true;
    else if (ctx.hasUI)
      tracked = await ctx.ui.confirm(
        "foretext init",
        "Track the team note in git? (shared with your team; answer No to gitignore it)",
      );
    const r = await runOp(initOp({ tracked }));
    notify(r.text, r.isError ? "error" : "info");
    return;
  }

  if (sub === "search") {
    if (!remainder) {
      notify("Usage: /foretext search <query>", "error");
      return;
    }
    const r = await runOp(searchOp({ query: remainder }));
    notify(r.text, r.isError ? "error" : "info");
    return;
  }

  if (sub === "show") {
    if (!remainder) {
      notify("Usage: /foretext show <id>", "error");
      return;
    }
    const r = await runOp(showOp({ id: remainder }));
    notify(r.text, r.isError ? "error" : "info");
    return;
  }

  if (sub === "links" || sub === "related") {
    if (!remainder) {
      notify(LINKS_USAGE.replace("links", sub), "error");
      return;
    }
    const parsed = parseLinks(remainder);
    if ("error" in parsed) {
      notify(parsed.error.replace("/foretext links", `/foretext ${sub}`), "error");
      return;
    }
    const r = await runOp(sub === "related" ? relatedOp(parsed) : linksOp(parsed));
    notify(r.text, r.isError ? "error" : "info");
    return;
  }

  if (sub === "add") {
    const parsed = parseAdd(remainder);
    if ("error" in parsed) {
      notify(parsed.error, "error");
      return;
    }
    if (!parsed.title) {
      notify(
        "Usage: /foretext add [--confirm-write] <title> -- <body> [--type X] [--scope Y] [--tags a,b]",
        "error",
      );
      return;
    }
    const r = await runOp(addOp(parsed, "--confirm-write before the title"));
    notify(r.text, r.isError ? "error" : "info");
    if (!r.isError) onWriteSuccess?.();
    return;
  }

  if (sub === "edit") {
    if (!remainder) {
      notify(EDIT_USAGE, "error");
      return;
    }
    const parsed = parseEdit(remainder);
    if ("error" in parsed) {
      notify(parsed.error, "error");
      return;
    }
    const r = await runOp(editOp(parsed, "--confirm-write"));
    notify(r.text, r.isError ? "error" : "info");
    if (!r.isError) onWriteSuccess?.();
    return;
  }

  // default (and explicit "context"): optional scope arg
  const scope =
    remainder === "project" || remainder === "personal" || remainder === "both"
      ? remainder
      : undefined;
  const r = await runOp(contextDigest({ scope }));
  notify(r.text, r.isError ? "error" : "info");
}

export interface RegisterCommandOptions {
  /** Called after a successful /foretext write (add today, edit with it)
   * e.g. to refresh the auto context. Success only. */
  readonly onWriteSuccess?: () => void;
}

export function registerNoteCommand(pi: ExtensionAPI, opts: RegisterCommandOptions = {}): void {
  pi.registerCommand("foretext", {
    description:
      "note memory: context | search | show | links | related | add | edit | init | help",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      await dispatch(args, ctx, opts.onWriteSuccess);
    },
  });
}
