#!/usr/bin/env node
/**
 * Foretext — git-native agent memory.
 *
 * Engrams are plain Markdown files (YAML frontmatter + body). The `project`
 * scope lives in <repo>/.foretext/ (or an existing .engram/) and can be committed so the whole team (and
 * cloud sessions) share it. The `personal` scope lives in ~/.foretext/ (or an existing ~/.engram/) and
 * is never committed.
 *
 * Built with Effect; CLI dispatch via commander.
 */
import { Command, InvalidArgumentError, Option as CommandOption } from "commander";
import { Effect, Exit, Cause } from "effect";
import chalk from "chalk";
import process from "node:process";
import { MainLive } from "@engram/core";
import { formatDomainError, isValidScopeArg, type DomainError } from "@engram/core";
import * as Init from "./commands/init.js";
import * as Add from "./commands/add.js";
import * as List from "./commands/list.js";
import * as Search from "./commands/search.js";
import { recallCommand, type RecallOptions } from "./commands/recall.js";
import * as Show from "./commands/show.js";
import * as Links from "./commands/links.js";
import * as Edit from "./commands/edit.js";
import * as Remove from "./commands/remove.js";
import * as Context from "./commands/context.js";
import * as Review from "./commands/review.js";
import { evidenceCommand } from "./commands/evidence.js";
import { pendingCommand } from "./commands/pending.js";
import * as Config from "./commands/configCmd.js";
import * as Inject from "./commands/inject.js";
import * as Where from "./commands/where.js";
import * as Dedupe from "./commands/dedupe.js";
import * as Check from "./commands/check.js";
import { diffCommand } from "./commands/diff.js";
import { doctorCommand } from "./commands/doctor.js";
import { statsCommand } from "./commands/stats.js";
// ENG-58 (WU-5 lane): user-level lifecycle hook installation and the
// fail-open hook entry point. Cross-lane note: this file is shared with
// WU-1; keep the registration append-only and minimal.
import * as Install from "./commands/install.js";
import * as Hook from "./commands/hook.js";
import { MIN_CONTEXT_TOKENS, recordHookUsageArgument } from "@engram/harnesses/shared";
import { captureCommand } from "./commands/capture.js";
import { exportCommand, importCommand } from "./commands/migration.js";
import { installEpipeGuard } from "./io.js";

// ENG-39: a piped consumer closing stdout/stderr early (e.g. `| head`) must
// end the CLI with conventional SIGPIPE semantics (exit 141), not an
// unhandled "error" event. Installed here, before any command output; see
// installEpipeGuard for the mutation-before-output invariant this relies on.
installEpipeGuard(process.stdout);
installEpipeGuard(process.stderr);

const DOMAIN_TAGS = new Set([
  "ProjectNotInitializedError",
  "EngramNotFoundError",
  "AmbiguousIdError",
  "DuplicateIdError",
  "InvalidTypeError",
  "ValidationError",
  "FrontmatterParseError",
  "ConfigError",
  "IntegrityCheckFailedError",
  "SecretScanBlockedError",
  "WriteAdvisoryError",
]);

function isDomainError(e: unknown): e is DomainError {
  return (
    typeof e === "object" &&
    e !== null &&
    "_tag" in e &&
    DOMAIN_TAGS.has((e as { _tag: string })._tag)
  );
}

/** Run a command Effect with the main layer and uniform error handling. */
function run<A, E, R>(eff: Effect.Effect<A, E, R>): void {
  Effect.runPromiseExit(eff.pipe(Effect.provide(MainLive)) as Effect.Effect<A, E>)
    .then((exit) => {
      if (Exit.isSuccess(exit)) return;
      const e = Cause.squash(exit.cause);
      const msg = isDomainError(e)
        ? formatDomainError(e)
        : e instanceof Error
          ? e.message
          : String(e);
      console.error(chalk.red("error: ") + msg);
      process.exitCode = 1;
    })
    .catch((err) => {
      console.error(chalk.red("error: ") + (err instanceof Error ? err.message : String(err)));
      process.exitCode = 1;
    });
}

const program = new Command();

program
  .name("foretext")
  .description("Git-native agent memory — personal + team/project memory any harness can use.")
  .version("0.7.0");

program
  .command("import [files...]")
  .description("Preview Markdown or a local template pack for pending review.")
  .option("--pack <name>", "Load a named template pack from ENGRAM_PACK_DIR.")
  .option("--format <format>", "agents | claude | cursor | readme | hermes | openclaw")
  .option("-s, --scope <scope>", "project (default) | personal")
  .option("--apply", "Stage eligible candidates after previewing them.")
  .option("--json", "Emit a versioned JSON result.")
  .action((files, opts, command) => {
    if (!files.length && opts.pack === undefined) command.missingArgument("files");
    run(importCommand(files, opts));
  });

program
  .command("export <files...>")
  .description("Write a bounded project memory digest into managed Markdown sections.")
  .option("--json", "Emit a versioned JSON result.")
  .action((files, opts) => run(exportCommand(files, opts)));

program
  .command("init")
  .description("Initialize memory in this project and choose whether to track it in git.")
  .option("--tracked", "Track team memory in git (shared).")
  .option("--untracked", "Gitignore memory (local only).")
  .action((opts: { tracked?: boolean; untracked?: boolean }) => {
    const tracked = opts.tracked ? true : opts.untracked ? false : undefined;
    run(Init.initCommand({ tracked }));
  });

program
  .command("add [content]")
  .description("Record an engram. Body comes from the argument, --stdin, or $EDITOR.")
  .option("-t, --title <title>", "Engram title.")
  .option("--type <type>", "decision | fact | preference | note | issue | context")
  .option("--tags <tags>", "Comma-separated tags.")
  .option("-s, --scope <scope>", "personal | project (default: project if initialized)")
  .option("--stdin", "Read body from stdin.")
  .option("--pinned", "Pin this engram (always surfaces in digests).")
  .option("--author <name>", "Override author.")
  .option("--status <status>", "Lifecycle status: active | superseded | archived.")
  .option("--supersedes <id>", "Id of the older entry this one replaces.")
  .option("--review-after <ts>", "ISO 8601 timestamp with zone, e.g. 2026-01-01T00:00:00.000Z.")
  .option("--expires <ts>", "ISO 8601 timestamp with zone, e.g. 2027-01-01T00:00:00.000Z.")
  .option("--source-type <type>", "conversation | file | url | command | other.")
  .option("--source-ref <ref>", "Source reference: path, URL, command, or conversation.")
  .option(
    "--related <ids>",
    "Comma-separated exact entry ids to link (same scope; missing targets are a warning).",
  )
  .option(
    "--importance <0-5>",
    "Author-assigned importance; integer 0-5. Empty on edit clears.",
    (v: string) => {
      if (v !== "" && !/^[0-5]$/.test(v))
        throw new InvalidArgumentError("importance must be an integer from 0 to 5");
      return v;
    },
  )
  .option("--triggers <phrases>", "Comma-separated exact retrieval triggers; empty on edit clears.")
  .option(
    "--applies-to <patterns>",
    "Comma-separated repository-relative paths/globs; empty on edit clears.",
  )
  .option(
    "--aliases <aliases>",
    "Comma-separated alternate names (max 20, 80 chars each; a comma cannot be part of an alias through this flag).",
  )
  .option("--confirm-write", "Proceed after reviewing a likely duplicate or conflict advisory.")
  .option(
    "--allow-secrets",
    "Write even if the secret scanner flags this content (project policy may block by default).",
  )
  .action((content: string | undefined, opts: Record<string, string | boolean | undefined>) =>
    run(
      Add.addCommand({
        content,
        title: opts.title as string | undefined,
        type: opts.type as string | undefined,
        tags: opts.tags as string | undefined,
        scope: opts.scope as string | undefined,
        stdin: Boolean(opts.stdin),
        pinned: Boolean(opts.pinned),
        author: opts.author as string | undefined,
        status: opts.status as string | undefined,
        supersedes: opts.supersedes as string | undefined,
        related: opts.related as string | undefined,
        aliases: opts.aliases as string | undefined,
        triggers: opts.triggers as string | undefined,
        appliesTo: opts.appliesTo as string | undefined,
        importance: opts.importance as string | undefined,
        reviewAfter: opts.reviewAfter as string | undefined,
        expires: opts.expires as string | undefined,
        sourceType: opts.sourceType as string | undefined,
        sourceRef: opts.sourceRef as string | undefined,
        allowSecrets: Boolean(opts.allowSecrets),
        confirmWrite: Boolean(opts.confirmWrite),
      }),
    ),
  );

program
  .command("list")
  .description("List engrams.")
  .option("-s, --scope <scope>", "personal | project | all")
  .option("--type <type>", "Filter by type.")
  .option("--tag <tag>", "Filter by tag.")
  .option("--pinned", "Include only pinned entries.")
  .option("--all", "Include inactive entries (superseded, archived, expired).")
  .action((opts: List.ListOptions) =>
    run(
      List.listCommand({
        scope: opts.scope,
        type: opts.type,
        tag: opts.tag,
        pinned: opts.pinned,
        all: Boolean(opts.all),
      }),
    ),
  );

program
  .command("search <query>")
  .description("Search engrams by keyword/tag/type.")
  .option("-s, --scope <scope>", "personal | project | all")
  .option(
    "-n, --limit <n>",
    "Max results per scope in text mode; global page size with --json/--explain. Default unlimited.",
    (v: string) => {
      if (!/^\d+$/.test(v) || !Number.isSafeInteger(Number(v)) || Number(v) < 1)
        throw new InvalidArgumentError("limit must be a positive safe integer");
      return Number(v);
    },
  )
  .option("--offset <n>", "Global page offset; requires --json or --explain.", (v: string) => {
    if (!/^\d+$/.test(v) || !Number.isSafeInteger(Number(v)))
      throw new InvalidArgumentError("offset must be a nonnegative safe integer");
    return Number(v);
  })
  .option("--json", "Emit one versioned JSON document. Default unlimited results.")
  .option("--explain", "Include matched fields, normalized query tokens, and score contributions.")
  .option("--path <path>", "Current repository-relative path for applicability filtering.")
  .option("--all", "Include inactive entries (superseded, archived, expired).")
  .action((query: string, opts: Record<string, string | number | undefined>) =>
    run(
      Search.searchCommand(query, {
        currentPath: opts.path as string | undefined,
        scope: opts.scope as string | undefined,
        limit: opts.limit as number | undefined,
        all: Boolean(opts.all),
        json: Boolean(opts.json),
        explain: Boolean(opts.explain),
        offset: opts.offset as number | undefined,
      }),
    ),
  );

program
  .command("recall <prompt>")
  .description("Preview the shared automatic recall engine for a prompt.")
  .option("--path <path>", "Repository-relative path for applicability filtering.")
  .option("--explain", "Print selection diagnostics to stderr.")
  .action((prompt: string, opts: RecallOptions) => run(recallCommand(prompt, opts)));

program
  .command("show <id>")
  .description("Show an engram in full (id or unique prefix).")
  .option("-s, --scope <scope>", "personal | project")
  .action((id: string, opts: Record<string, string | undefined>) =>
    run(Show.showCommand(id, { scope: opts.scope })),
  );

for (const command of ["links", "related"])
  program
    .command(`${command} <id>`)
    .description(
      command === "related"
        ? "Show direct lifecycle lineage and explicit links (exact id, same scope)."
        : "Show outgoing related links and incoming backlinks (exact id, same scope).",
    )
    .option(
      "-s, --scope <scope>",
      "personal | project (default: project if initialized)",
      (v: string) => {
        if (!isValidScopeArg(v)) {
          throw new InvalidArgumentError('scope must be "project" or "personal"');
        }
        return v;
      },
    )
    .option("--offset <n>", "0-based row offset into the flattened links stream.", (v: string) => {
      if (!/^\d+$/.test(v) || !Number.isSafeInteger(Number(v))) {
        throw new InvalidArgumentError("offset must be a nonnegative safe integer");
      }
      return Number(v);
    })
    .option(
      "-n, --limit <n>",
      `Max rows on the page (at most ${Links.MAX_LINKS_LIMIT}). Default 10.`,
      (v: string) => {
        if (!/^\d+$/.test(v) || !Number.isSafeInteger(Number(v)) || Number(v) < 1) {
          throw new InvalidArgumentError("limit must be a positive safe integer");
        }
        if (Number(v) > Links.MAX_LINKS_LIMIT) {
          throw new InvalidArgumentError(`limit must be at most ${Links.MAX_LINKS_LIMIT}`);
        }
        return Number(v);
      },
    )
    .action((id: string, opts: Record<string, string | number | undefined>) =>
      run(
        Links.linksCommand(
          id,
          {
            scope: opts.scope as string | undefined,
            offset: opts.offset as number | undefined,
            limit: opts.limit as number | undefined,
          },
          command === "related",
        ),
      ),
    );

program
  .command("edit <id> [content]")
  .description(
    "Edit an engram: flags replace fields; no flags opens $EDITOR; --stdin replaces the body.",
  )
  .option("-t, --title <title>", "New title.")
  .option("--type <type>", "decision | fact | preference | note | issue | context")
  .option("--tags <tags>", "Comma-separated tags (replaces existing).")
  .option("-s, --scope <scope>", "personal | project")
  .option("--stdin", "Read the new body from stdin.")
  .option("--pinned", "Pin the engram.")
  .option("--no-pinned", "Unpin the engram.")
  .option("--author <name>", "Override author.")
  .option("--status <status>", "Lifecycle status: active | superseded | archived.")
  .option("--supersedes <id>", "Id of the older entry this one replaces.")
  .option("--review-after <ts>", "ISO 8601 timestamp with zone, e.g. 2026-01-01T00:00:00.000Z.")
  .option("--expires <ts>", "ISO 8601 timestamp with zone, e.g. 2027-01-01T00:00:00.000Z.")
  .option("--source-type <type>", "conversation | file | url | command | other.")
  .option("--source-ref <ref>", "Source reference: path, URL, command, or conversation.")
  .option(
    "--related <ids>",
    "Comma-separated exact entry ids to link (replaces the list; same scope; missing targets are a warning).",
  )
  .option(
    "--importance <0-5>",
    "Author-assigned importance; integer 0-5. Empty on edit clears.",
    (v: string) => {
      if (v !== "" && !/^[0-5]$/.test(v))
        throw new InvalidArgumentError("importance must be an integer from 0 to 5");
      return v;
    },
  )
  .option("--triggers <phrases>", "Comma-separated exact retrieval triggers; empty on edit clears.")
  .option(
    "--applies-to <patterns>",
    "Comma-separated repository-relative paths/globs; empty on edit clears.",
  )
  .option(
    "--aliases <aliases>",
    "Comma-separated alternate names; replaces the set (max 20, 80 chars each; a comma cannot be part of an alias through this flag).",
  )
  .option("--confirm-write", "Proceed after reviewing a likely duplicate or conflict advisory.")
  .option(
    "--allow-secrets",
    "Write even if the secret scanner flags the resulting entry (project policy may block by default).",
  )
  .option("--clear-status", "Remove the lifecycle status.")
  .option("--clear-supersedes", "Remove the supersedes reference.")
  .option("--clear-review-after", "Remove the review timestamp.")
  .option("--clear-expires", "Remove the expiry timestamp.")
  .option("--clear-source-type", "Remove the source type.")
  .option("--clear-source-ref", "Remove the source reference.")
  .option("--clear-related", "Remove the related list.")
  .option("--clear-aliases", "Remove the aliases list.")
  .action(
    (id: string, content: string | undefined, opts: Record<string, string | boolean | undefined>) =>
      run(
        Edit.editCommand(id, {
          content,
          title: opts.title as string | undefined,
          type: opts.type as string | undefined,
          tags: opts.tags as string | undefined,
          scope: opts.scope as string | undefined,
          stdin: Boolean(opts.stdin),
          pinned: typeof opts.pinned === "boolean" ? opts.pinned : undefined,
          author: opts.author as string | undefined,
          status: opts.status as string | undefined,
          supersedes: opts.supersedes as string | undefined,
          related: opts.related as string | undefined,
          aliases: opts.aliases as string | undefined,
          triggers: opts.triggers as string | undefined,
          appliesTo: opts.appliesTo as string | undefined,
          importance: opts.importance as string | undefined,
          reviewAfter: opts.reviewAfter as string | undefined,
          expires: opts.expires as string | undefined,
          sourceType: opts.sourceType as string | undefined,
          sourceRef: opts.sourceRef as string | undefined,
          allowSecrets: Boolean(opts.allowSecrets),
          confirmWrite: Boolean(opts.confirmWrite),
          clearStatus: opts.clearStatus as boolean | undefined,
          clearSupersedes: opts.clearSupersedes as boolean | undefined,
          clearReviewAfter: opts.clearReviewAfter as boolean | undefined,
          clearExpires: opts.clearExpires as boolean | undefined,
          clearSourceType: opts.clearSourceType as boolean | undefined,
          clearSourceRef: opts.clearSourceRef as boolean | undefined,
          clearRelated: opts.clearRelated as boolean | undefined,
          clearAliases: opts.clearAliases as boolean | undefined,
        }),
      ),
  );

program
  .command("remove <id>")
  .alias("rm")
  .description("Delete an engram.")
  .option("-s, --scope <scope>", "personal | project")
  .option("-y, --yes", "Skip confirmation.")
  .action((id: string, opts: Record<string, string | boolean | undefined>) =>
    run(
      Remove.removeCommand(id, {
        scope: opts.scope as string | undefined,
        yes: Boolean(opts.yes),
      }),
    ),
  );

program
  .command("context")
  .description("Emit an agent-ready digest to inject into a session. Add --query for specifics.")
  .option("-s, --scope <scope>", "personal | project | all")
  .option("-q, --query <query>", "Return full bodies of engrams matching a query.")
  .option("--full", "Include full bodies of every engram.")
  .option("--pinned", "Include only pinned entries. Defaults to the contextPinned config value.")
  .option("--no-pinned", "Include pinned and unpinned entries.")
  .option("-n, --limit <n>", "Max engrams.", (v: string) => parseInt(v, 10))
  .option("--all", "Include inactive entries (superseded, archived, expired).")
  .option(
    "--tokens <count>",
    `Budget the complete digest using Foretext's token accounting (minimum ${MIN_CONTEXT_TOKENS}).`,
  )
  .addHelpText("after", "\nExample: foretext context --tokens 4000")
  .action((opts: Record<string, string | number | boolean | undefined>) =>
    run(
      Context.contextCommand({
        scope: opts.scope as string | undefined,
        query: opts.query as string | undefined,
        full: Boolean(opts.full),
        limit: opts.limit as number | undefined,
        tokens: opts.tokens as string | undefined,
        pinned: opts.pinned as boolean | undefined,
        all: Boolean(opts.all),
      }),
    ),
  );

program
  .command("review")
  .description(
    "Surface entries needing attention (superseded, archived, expired, review-due, broken lineage). Read-only.",
  )
  .option("-s, --scope <scope>", "personal | project | all")
  .option("--json", "Emit one versioned JSON report document instead of prose.")
  .action((opts: Record<string, string | boolean | undefined>) =>
    run(
      Review.reviewCommand({
        scope: opts.scope as string | undefined,
        json: Boolean(opts.json),
      }),
    ),
  );

program
  .command("evidence <id>")
  .description("Review a project memory against changed repository-file evidence.")
  .option("--json", "Emit one versioned JSON report.")
  .option("--propose <body>", "Stage a replacement claim for explicit pending review.")
  .action((id: string, opts: { json?: boolean; propose?: string }) =>
    run(evidenceCommand(id, opts)),
  );

const capture = program.command("capture").description("Manage project automatic recording.");
capture
  .command("status")
  .description("Inspect local evidence, recording mode, and audit.")
  .action(() => run(captureCommand("status")));
capture
  .command("evidence")
  .description("Submit the project owner's reviewed sample as JSON on stdin.")
  .action(() => run(captureCommand("evidence")));
capture
  .command("enable")
  .description("Opt this project into automatic recording.")
  .requiredOption(
    "--confirm-owner",
    "Confirm you are the project owner and want automatic recording.",
  )
  .action(() => run(captureCommand("enable")));
capture
  .command("disable")
  .description("Immediately return this project to review-only capture.")
  .action(() => run(captureCommand("disable")));

const pending = program.command("pending").description("Review local pending memory candidates.");

pending
  .command("list")
  .description("List pending memory candidates.")
  .option("-s, --scope <scope>", "personal | project | all")
  .option("--json", "Emit a versioned JSON result.")
  .action((opts) => run(pendingCommand("list", [], opts)));

for (const action of ["show", "edit", "approve", "reject"] as const) {
  const descriptions = {
    show: "Inspect proposals, provenance and capture hints.",
    edit: "Apply one proposal patch to the specified candidates.",
    approve: "Preview and publish pending candidates as canonical memories.",
    reject: "Discard the specified pending candidates.",
  };
  const command = pending
    .command(`${action} <ids...>`)
    .description(descriptions[action])
    .option("-s, --scope <scope>", "personal | project")
    .option("--json", "Emit a versioned JSON result.")
    .action((ids, opts) => run(pendingCommand(action, ids, opts)));
  if (action === "edit") {
    command
      .option(
        "--patch <json>",
        "Patch title, type, tags, body, reviewAfter or expires. Use null to clear a date.",
      )
      .addOption(new CommandOption("--stdin", "Read a JSON patch from stdin.").conflicts("patch"));
  }
  if (action === "approve") {
    command
      .option("--yes", "Approve without an interactive prompt.")
      .addOption(
        new CommandOption("--dry-run", "Preview exact Markdown without writing.").conflicts("yes"),
      )
      .option("--expect <revision>", "With --yes and one ID, require the revision from --dry-run.")
      .option(
        "--confirm-write",
        "Allow a likely duplicate or possible conflict after reviewing it.",
      );
  }
}

program
  .command("config [action] [key] [value]")
  .description(
    "View/edit config. Keys: tracked, defaultType, author, editor, contextPinned, autoContext, autoContextScope, autoContextLimit, autoContextSelection, autoContextMaxChars, autoContextIncludeScoped, autoContextIncludeInactive.",
  )
  .action((action: string | undefined, key: string | undefined, value: string | undefined) =>
    run(Config.configCommand(action, key, value)),
  );

program
  .command("inject")
  .description("Print the agent-injection snippet to paste into a system prompt.")
  .action(() => run(Inject.injectCommand()));

program
  .command("where")
  .description("Show resolved engram paths and current default scope.")
  .action(() => run(Where.whereCommand()));

program
  .command("dedupe")
  .description("Renumber duplicate engram ids (e.g. after merging branches).")
  .option("-s, --scope <scope>", "personal | project (default: project if initialized)")
  .action((opts: Record<string, string | undefined>) =>
    run(
      Dedupe.dedupeCommand({
        scope: opts.scope,
      }),
    ),
  );

program
  .command("check")
  .description(
    "Check store integrity (frontmatter, required fields, id uniqueness, filenames, configs). Read-only.",
  )
  .option("-s, --scope <scope>", "personal | project | all (default: project if initialized)")
  .option("--json", "Emit a single JSON report on stdout.")
  .action((opts: Record<string, string | boolean | undefined>) =>
    run(
      Check.checkCommand({
        scope: opts.scope as string | undefined,
        json: Boolean(opts.json),
      }),
    ),
  );

program
  .command("diff [revision]")
  .description("Compare project memory by ID across Git snapshots or the working tree. Read-only.")
  .option("--json", "Emit one versioned JSON report.")
  .option("--limit <count>", "Cap change and diagnostic detail separately (0–100, default 100).")
  .addHelpText("after", "\nExamples: foretext diff main | foretext diff main...HEAD --json")
  .action((revision: string | undefined, opts: { json?: boolean; limit?: string }) =>
    run(diffCommand(revision, opts)),
  );

program
  .command("doctor")
  .description("Report local store, configuration, integration, and search health. Read-only.")
  .option("--json", "Emit a single JSON report on stdout.")
  .action((opts: { json?: boolean }) => run(doctorCommand(opts)));

program
  .command("stats")
  .description("Inspect and manage local memory usage statistics.")
  .option("--json", "Emit a single JSON report on stdout.")
  .option("--clear", "Remove all stored usage statistics.")
  .addOption(
    new CommandOption("--disable", "Stop collecting usage statistics.").conflicts("enable"),
  )
  .option("--enable", "Resume collecting usage statistics.")
  .action((opts: Parameters<typeof statsCommand>[0]) => run(statsCommand(opts)));

program
  .command("install <target>")
  .description(
    "Install Foretext integration assets: project targets (generic | cursor | claude) and the OpenClaw workspace (openclaw) via --root, the Hermes profile (hermes) via explicit --root, user-level hosts (claude-code | codex) via --home. Use --status or --dry-run for read-only views.",
  )
  .option("--uninstall", "Remove only engram-owned content for the target.")
  .option("--status", "Show the current installation state. Never writes.")
  .option("--dry-run", "Print the exact planned changes. Never writes.")
  .option("--yes", "Skip the interactive confirmation (required for non-interactive use).")
  .option(
    "--home <dir>",
    "Override the user home directory (user-level targets claude-code | codex only).",
  )
  .option(
    "--root <dir>",
    "Project directory or OpenClaw agent workspace (defaults to cwd), or the required Hermes profile directory.",
  )
  .action((target: string, opts: Record<string, string | boolean | undefined>) =>
    run(
      Install.installCommand({
        target,
        uninstall: Boolean(opts.uninstall),
        status: Boolean(opts.status),
        dryRun: Boolean(opts.dryRun),
        yes: Boolean(opts.yes),
        home: opts.home as string | undefined,
        root: opts.root as string | undefined,
      }),
    ),
  );

program
  .command("hook <host> <event>")
  .description(
    "Lifecycle hook entry point: print the bounded engram digest for host injection. Always exits 0.",
  )
  .action((host: string, event: string) => run(Hook.hookCommand({ host, event })));

program
  .command(`${Hook.HOOK_USAGE_COMMAND} <event-json>`, { hidden: true })
  .action((value: string) => run(recordHookUsageArgument(value)));

program.parseAsync(process.argv).catch((err) => {
  // commander emits its own errors (e.g. unknown command); surface cleanly.
  if (err?.code === "commander.unknownCommand") process.exit(0);
  console.error(chalk.red("error: ") + (err?.message ?? String(err)));
  process.exit(1);
});
