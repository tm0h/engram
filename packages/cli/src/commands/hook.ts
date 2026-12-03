/**
 * `foretext hook <host> <event>` — lifecycle hook entry point (ENG-58).
 *
 * Fail-open contract (leader ruling A2; bounds in the shared constants
 * module at @foretext/harnesses/installer):
 * - Valid invocations ALWAYS exit 0; any failure produces empty output.
 * - Injected stdout is capped at HOOK_STDOUT_CAP_BYTES with TRUNCATION_MARKER.
 * - Context loading is bounded by HOOK_TIMEOUT_MS wall clock.
 * - stderr is suppressed unless HOOK_DEBUG_ENV (FORETEXT_DEBUG) is set.
 *   Console output from the digest pipeline is buffered and only flushed in
 *   debug mode, so injected stdout is exactly the digest.
 *
 * A5: installed hook entries invoke `note` bare; the host shell resolves
 * PATH at hook runtime. Nothing here depends on install-time paths.
 */
import { Console, Duration, Effect, Option } from "effect";
import type { Console as ConsoleService } from "effect/Console";
import { spawn } from "node:child_process";
import process from "node:process";
import chalk from "chalk";
import {
  hookDebugEnabled,
  HOOK_STDOUT_CAP_BYTES,
  HOOK_TIMEOUT_MS,
  TRUNCATION_MARKER,
} from "@foretext/harnesses/installer";
import {
  autoContextOp,
  elapsedUsageMs,
  recordBootstrapUsage,
  recordUsage,
  statsDisabledByEnvironment,
} from "@foretext/harnesses/shared";

export const HOOK_HOSTS = ["claude-code", "codex"] as const;
export const HOOK_EVENTS = ["startup", "resume", "compact"] as const;
export const HOOK_USAGE_COMMAND = "_record-hook-usage";
const HOOK_USAGE_WAIT_MS = 250;

// A pending Node filesystem request can keep a CLI process alive after its
// Effect times out. Let a separate process finish the write and clean up its
// lock while the hook returns the context to its host.
const recordInChild: typeof recordUsage = (usage) =>
  Effect.tryPromise(
    () =>
      new Promise<void>((resolve) => {
        if (statsDisabledByEnvironment() || !process.argv[1]) {
          resolve();
          return;
        }
        const child = spawn(
          process.execPath,
          [...process.execArgv, process.argv[1], HOOK_USAGE_COMMAND, JSON.stringify(usage)],
          { stdio: "ignore", windowsHide: true },
        );
        child.once("exit", () => resolve());
        child.once("error", () => resolve());
        child.unref();
      }),
  ).pipe(Effect.timeout(HOOK_USAGE_WAIT_MS), Effect.ignore);

export interface HookOptions {
  readonly host: string;
  readonly event: string;
  /** Test override; defaults to HOOK_TIMEOUT_MS. */
  readonly timeoutMs?: number;
}

/** Byte-accurate cap: cuts at the last complete UTF-8 codepoint that fits. */
export const capToBytes = (text: string, cap: number, marker: string): string => {
  if (Buffer.byteLength(text, "utf8") <= cap) return text;
  const allowed = Math.max(0, cap - Buffer.byteLength(marker, "utf8"));
  const cut = Buffer.from(text, "utf8").subarray(0, allowed).toString("utf8");
  return `${cut.replace(/\uFFFD+$/, "")}${marker}`;
};

/** A Console service that buffers output instead of writing it. */
interface BufferedConsole {
  readonly console: ConsoleService;
  readonly stdout: () => string;
  readonly stderr: () => string;
}

const bufferedConsole = (): BufferedConsole => {
  const outBuf: string[] = [];
  const errBuf: string[] = [];
  const push =
    (buf: string[]) =>
    (...args: ReadonlyArray<any>): void => {
      buf.push(args.map(String).join(" "));
    };
  const noop = (): void => {};
  const console: ConsoleService = {
    assert: noop,
    clear: noop,
    count: noop,
    countReset: noop,
    debug: push(outBuf),
    dir: noop,
    dirxml: noop,
    error: push(errBuf),
    group: noop,
    groupCollapsed: noop,
    groupEnd: noop,
    info: push(outBuf),
    log: push(outBuf),
    table: noop,
    time: noop,
    timeEnd: noop,
    timeLog: noop,
    trace: noop,
    warn: push(errBuf),
  };
  return { console, stdout: () => outBuf.join(""), stderr: () => errBuf.join("") };
};

export const hookCommand = ({ host, event, timeoutMs = HOOK_TIMEOUT_MS }: HookOptions) =>
  Effect.gen(function* () {
    if (
      !HOOK_HOSTS.includes(host as (typeof HOOK_HOSTS)[number]) ||
      !HOOK_EVENTS.includes(event as (typeof HOOK_EVENTS)[number])
    ) {
      // Usage errors are command errors, not hook runtime errors: they may
      // fail loudly. Valid hook invocations never reach this branch.
      return yield* Effect.fail(
        new Error(`usage: foretext hook <${HOOK_HOSTS.join("|")}> <${HOOK_EVENTS.join("|")}>`),
      );
    }
    // Hook output is context injection -> force plain text.
    chalk.level = 0;
    const debug = hookDebugEnabled();
    const buffered = bufferedConsole();
    let failure: string | null = null;
    const started = performance.now();
    const digest = yield* autoContextOp().pipe(
      Effect.map((result) => {
        if (typeof result.details.error === "string") failure = result.details.error;
        return result;
      }),
      Effect.provideService(Console.Console, buffered.console),
      Effect.timeoutOption(Duration.millis(timeoutMs)),
      Effect.catchDefect((d) => {
        failure = d instanceof Error ? d.message : String(d);
        return Effect.succeedSome({ text: "", isError: false, details: { error: failure } });
      }),
    );
    const ms = elapsedUsageMs(started);
    const result = Option.getOrUndefined(digest);
    const text = capToBytes(result?.text ?? "", HOOK_STDOUT_CAP_BYTES, TRUNCATION_MARKER);
    // The trailing newline is part of the cap budget: injected stdout never
    // exceeds HOOK_STDOUT_CAP_BYTES bytes (the truncation marker ends with a
    // newline, so capped output is written as-is).
    if (text !== "") {
      const withNewline = text.endsWith("\n") ? text : `${text}\n`;
      process.stdout.write(
        Buffer.byteLength(withNewline, "utf8") <= HOOK_STDOUT_CAP_BYTES ? withNewline : text,
      );
    }

    if (debug) {
      const notes = `${buffered.stdout()}${buffered.stderr()}`;
      if (notes !== "") process.stderr.write(notes);
      if (Option.isNone(digest) || failure !== null) {
        const reason = failure !== null ? failure : "no result";
        process.stderr.write(
          failure !== null
            ? `foretext hook: context load failed: ${reason}\n`
            : `foretext hook: context load timed out after ${timeoutMs}ms\n`,
        );
      }
    }
    yield* recordBootstrapUsage("hook", ms, result, text, recordInChild);
  }).pipe(Effect.catchDefect(() => Effect.void));
