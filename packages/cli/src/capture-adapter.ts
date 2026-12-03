import { Effect } from "effect";
import { MainLiveAt } from "@foretext/core";
import { stageCapture as stage } from "@foretext/core/capture";

export { CAPTURE_RULES_VERSION, evaluateCapture } from "@foretext/core/capture";

/** Run a single review-only admission using host-supplied provenance and cwd. */
export const stageCapture = (request: unknown, cwd: string) =>
  Effect.runPromise(stage(request, cwd).pipe(Effect.provide(MainLiveAt(cwd))));
