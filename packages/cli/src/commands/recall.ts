import { Effect } from "effect";
import { ValidationError, validRetrievalPath } from "@foretext/core";
import {
  CONTEXTUAL_RECALL_LIMITS,
  previewContextualRecallOp,
  type OpResult,
} from "@foretext/harnesses/shared";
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
      return "No memories selected. Recall timed out.";
    default:
      return "No memories selected.";
  }
};

const explainRecall = (details: OpResult["details"]): string => {
  const { pathExcludedCount, rankedCount, confidentCount, limitedCount, outputLimitedCount } =
    details;
  const header = "Shared recall preview for the supplied prompt and path.";
  if (
    typeof pathExcludedCount !== "number" ||
    typeof rankedCount !== "number" ||
    typeof confidentCount !== "number" ||
    typeof limitedCount !== "number" ||
    typeof outputLimitedCount !== "number"
  )
    return header;
  return [
    header,
    `Path exclusions: ${pathExcludedCount}`,
    `Weak matches: ${rankedCount - confidentCount}`,
    `Skipped by result limit: ${limitedCount}`,
    `Skipped by output budget: ${outputLimitedCount}`,
  ].join("\n");
};

export const recallCommand = (prompt: string, { path, explain }: RecallOptions) =>
  Effect.gen(function* () {
    const { pathChars, promptChars } = CONTEXTUAL_RECALL_LIMITS;
    if (path !== undefined && (path.length > pathChars || !validRetrievalPath(path))) {
      return yield* Effect.fail(
        new ValidationError({
          message: `--path must be repository-relative without traversal and at most ${pathChars} UTF-16 code units`,
        }),
      );
    }
    if (prompt.length > promptChars) {
      return yield* Effect.fail(
        new ValidationError({ message: `prompt exceeds ${promptChars} UTF-16 code units` }),
      );
    }

    const { text, details } = yield* previewContextualRecallOp({
      prompt,
      intent: "task",
      activePaths: path === undefined ? undefined : [path],
    });
    yield* out(text || noSelection(details.reason));
    if (explain) yield* err(explainRecall(details));
  });
