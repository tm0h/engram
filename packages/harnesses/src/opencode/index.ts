/**
 * The note opencode plugin.
 *
 * Registers the foretext_* tools over the @foretext/harnesses shared ops plus the
 * experimental chat.system.transform hook that injects memory into the active
 * model request. Retrieval runs in-process against @foretext/core.
 *
 * Loaded by opencode through the foretext package's exports["./server"]
 * entry (bundled as dist/opencode-plugin.js).
 */
import type { Hooks, Plugin } from "@opencode-ai/plugin";
import { createCaptureCommand } from "./capture-command.js";
import { createContextTransform, resolveActiveRequest } from "./context-transform.js";
import {
  noteAddTool,
  noteContextTool,
  noteEditTool,
  noteSearchTool,
  noteShowTool,
} from "./tools.js";

const notePlugin: Plugin = async (input) => {
  const autoContext = createContextTransform(resolveActiveRequest(input.client));
  const capture = createCaptureCommand(input, autoContext.invalidate);

  const writeToolWithRefresh = <
    Args,
    Ctx,
    Result extends {
      metadata?: Record<string, unknown>;
    },
  >(base: {
    execute: (args: Args, context: Ctx) => Promise<Result>;
  }) => ({
    ...base,
    async execute(args: Args, context: Ctx): Promise<Result> {
      const result = await base.execute(args, context);
      // Project and personal memory can both be shared by several sessions.
      if (result.metadata?.isError === false) autoContext.invalidate();
      return result;
    },
  });

  // Pre-existing narrow type boundary: the shared tool adapters expose zod
  // raw shapes for `args` while the SDK's ToolDefinition expects a
  // z.ZodObject, so the tool map needs this one cast. Everything else in the
  // returned Hooks object is checked against the installed SDK contract.
  const tool = {
    foretext_context: noteContextTool,
    foretext_search: noteSearchTool,
    foretext_show: noteShowTool,
    foretext_add: writeToolWithRefresh(noteAddTool),
    foretext_edit: writeToolWithRefresh(noteEditTool),
  } as unknown as NonNullable<Hooks["tool"]>;

  const hooks: Hooks = {
    tool,
    config: capture.config,
    "chat.message": capture.observe,
    "command.execute.before": capture.command,
    "experimental.chat.system.transform": autoContext.transform,
    event: async ({ event }) => {
      // Opportunistic cleanup; correctness never depends on this event — the
      // cache is bounded and evicts FIFO.
      if (event.type === "session.deleted") {
        autoContext.dropSession(event.properties.info.id);
        capture.dropSession(event.properties.info.id);
      }
    },
  };

  return hooks;
};

export default notePlugin;
