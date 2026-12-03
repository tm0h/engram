/** `foretext search <query>` */
import { Effect } from "effect";
import chalk from "chalk";
import { validRetrievalPath } from "@foretext/core";
import { NoteStore } from "@foretext/core";
import { scopesToQuery } from "@foretext/core";
import { searchNotes } from "@foretext/core";
import { renderSearch } from "@foretext/core";
import {
  searchReport,
  searchPaginationError,
  renderSearchExplanation,
  ValidationError,
  type Note,
} from "@foretext/core";
import { elapsedUsageMs, recordUsage } from "@foretext/harnesses/shared";
import { out } from "../io.js";

export interface SearchOptions {
  readonly scope?: string;
  readonly currentPath?: string;
  readonly limit?: number;
  /** ENG-17 R13: re-include inactive entries (superseded, archived, expired). */
  readonly all?: boolean;
  readonly json?: boolean;
  readonly explain?: boolean;
  readonly offset?: number;
}

export const searchCommand = (query: string, opts: SearchOptions) =>
  Effect.gen(function* () {
    if (opts.currentPath !== undefined && !validRetrievalPath(opts.currentPath))
      return yield* Effect.fail(
        new ValidationError({ message: "--path must be repository-relative without traversal" }),
      );
    const invalid = searchPaginationError(opts.offset ?? 0, opts.limit);
    if (invalid || (opts.offset !== undefined && !opts.json && !opts.explain)) {
      return yield* Effect.fail(
        new ValidationError({ message: invalid ?? "--offset requires --json or --explain" }),
      );
    }
    const started = performance.now();
    const store = yield* NoteStore;
    const projectRoot = yield* store.projectRoot();
    const scopes = scopesToQuery(opts.scope, projectRoot);
    const now = Date.now();
    if (opts.json || opts.explain) {
      const candidates: Note[] = [];
      for (const scope of scopes) candidates.push(...(yield* store.list(scope)));
      const ranked = searchNotes(candidates, query, undefined, {
        currentPath: opts.currentPath,
        includeInactive: opts.all === true,
        explain: opts.explain === true,
        now,
      });
      const report = searchReport(ranked, query, opts.offset ?? 0, opts.limit);
      const output = opts.json ? JSON.stringify(report) : renderSearchExplanation(report);
      const ms = elapsedUsageMs(started);
      yield* out(output);
      yield* recordUsage({ kind: "search", source: "cli", matches: report.total, ms });
      return;
    }
    let first = true;
    let matches = 0;
    for (const scope of scopes) {
      const notes = yield* store.list(scope);
      // ENG-17 R13: --all threads through the core options; the default
      // already excludes inactive entries inside searchNotes.
      const results = searchNotes(notes, query, opts.limit, {
        currentPath: opts.currentPath,
        includeInactive: opts.all === true,
        now,
      });
      if (scopes.length > 1) {
        if (!first) yield* out("");
        yield* out(chalk.bold(scope === "personal" ? "Personal" : "Project"));
        first = false;
      }
      matches += results.length;
      yield* out(renderSearch(results, query));
    }
    if (!matches) yield* out(chalk.gray(`No matches for "${query}".`));
    yield* recordUsage({ kind: "search", source: "cli", matches, ms: elapsedUsageMs(started) });
  });
