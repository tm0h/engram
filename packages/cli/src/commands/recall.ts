/** `engram recall <prompt>` — preview shared selection, not host delivery. */
import { Effect } from "effect";
import { ValidationError, validRetrievalPath } from "@engram/core";
import {
  CONTEXTUAL_RECALL_LIMITS,
  contextualRecallPreviewOp,
  type OpResult,
} from "@engram/harnesses/shared";
import { err, out } from "../io.js";

export interface RecallOptions {
  readonly path?: string;
  readonly explain?: boolean;
}

const noSelection = (reason: unknown): string => {
  switch (reason) {
    case "disabled":
      return "No memories selected. Automatic recall is disabled.";
    case "empty-query":
      return "No memories selected. The prompt has no searchable terms.";
    case "unavailable":
      return "No memories selected. Recall data is unavailable.";
    case "timeout":
      return "No memories selected. The recall preview timed out.";
    default:
      return "No memories selected by shared recall.";
  }
};

const explainRecall = (details: OpResult["details"]): string => {
  const count = (key: string) => {
    const value = details[key];
    return typeof value === "number" ? value : 0;
  };
  const header = "Shared recall preview (not evidence of harness delivery).";
  if (typeof details.rankedCount !== "number") return header;
  const selected = Array.isArray(details.selected) ? details.selected.length : 0;
  const weak = count("rankedCount") - count("confidentCount");
  const omitted = count("omittedFiles");
  return [
    header,
    `${selected} selected; ${count("pathExcludedCount")} filtered by path; ${weak} weak match(es).`,
    `${count("limitedCount")} skipped by result limit; ${count("outputLimitedCount")} skipped by output budget.`,
    ...(omitted ? [`${omitted} unreadable or invalid memory file(s) omitted.`] : []),
  ].join("\n");
};

export const recallCommand = (prompt: string, opts: RecallOptions) =>
  Effect.gen(function* () {
    const { pathChars, promptChars } = CONTEXTUAL_RECALL_LIMITS;
    if (opts.path !== undefined && (opts.path.length > pathChars || !validRetrievalPath(opts.path)))
      return yield* Effect.fail(
        new ValidationError({
          message: `--path must be repository-relative without traversal and at most ${pathChars} UTF-16 code units`,
        }),
      );
    if (prompt.length > promptChars)
      return yield* Effect.fail(
        new ValidationError({ message: `prompt exceeds ${promptChars} UTF-16 code units` }),
      );

    const { text, details } = yield* contextualRecallPreviewOp({
      prompt,
      intent: "task",
      activePaths: opts.path === undefined ? undefined : [opts.path],
    });
    yield* out(text || noSelection(details.reason));
    if (opts.explain) yield* err(explainRecall(details));
  });
