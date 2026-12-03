/**
 * The note Pi extension.
 *
 * Registers the foretext_* tools (LLM-facing) and the /foretext dispatcher
 * (human-facing) over the @foretext/harnesses shared ops. Everything runs
 * in-process against @foretext/core; no CLI binary or network required.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerCapture } from "./capture-hook.js";
import { registerAutoContext } from "./context-hook.js";
import { registerNoteCommand } from "./commands.js";
import { registerNoteTools } from "./tools.js";

export default function noteExtension(pi: ExtensionAPI): void {
  const autoContext = registerAutoContext(pi);
  registerCapture(pi, autoContext.invalidate);
  registerNoteTools(pi, { onWriteSuccess: autoContext.invalidate });
  registerNoteCommand(pi, { onWriteSuccess: autoContext.invalidate });
}
