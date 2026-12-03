/** Degraded-mode messages. Plain text: they end up in LLM tool results. */

/** Shown when reads fall back to personal scope (no project root found). */
export const PERSONAL_ONLY_NOTE = "No project note here - personal scope only.";

/** Why-style hints for a missing project root, per operation. */
export function projectUninitialized(kind: "read" | "add" | "edit"): string {
  if (kind === "add") {
    return (
      "No project memory store found in this directory.\n" +
      'Run `foretext init` (or /foretext init) first, or pass scope "personal" ' +
      "to record this note only on this machine."
    );
  }
  return (
    "No project memory store found in this directory.\n" +
    "Run `foretext init` (or /foretext init) to create one, or use the personal scope."
  );
}
