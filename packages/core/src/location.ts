/**
 * Filesystem-backed location resolution: walking up to find a project root or a
 * git root. These are Effects that take the captured FileSystem/Path services so
 * they don't add runtime requirements to the calling context.
 */
import { Effect } from "effect";
import os from "node:os";
import type { FileSystem } from "effect/FileSystem";
import type { Path } from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import { DEFAULT_STORE_NAME, LEGACY_STORE_NAME } from "./paths.js";

const SEP = "/";

/** Walk up from `start` to the nearest directory with a project memory config.
 *
 * Two boundaries keep discovery local:
 * - The walk stops at the nearest `.git`: a project engram lives inside its
 *   repo, so a store above the Git root is never treated as the project store.
 * - The home directory holds personal memory and is never a project root.
 */
export const findProjectRoot = (
  fs: FileSystem,
  path: Path,
  start: string = process.cwd(),
): Effect.Effect<string | null, PlatformError> =>
  Effect.gen(function* () {
    let dir = path.resolve(start);
    const home = path.resolve(os.homedir());
    // eslint-disable-next-line no-constant-condition
    while (true) {
      if (dir !== home) {
        for (const name of [LEGACY_STORE_NAME, DEFAULT_STORE_NAME]) {
          if (yield* fs.exists(path.join(dir, name, "config.json"))) return dir;
        }
      }
      if (yield* fs.exists(`${dir}${SEP}.git`)) return null;
      const parent = path.dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  });

/** Walk up from `start` to the nearest `.git` directory. */
export const findGitRoot = (
  fs: FileSystem,
  path: Path,
  start: string = process.cwd(),
): Effect.Effect<string | null, PlatformError> =>
  Effect.gen(function* () {
    let dir = path.resolve(start);
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const exists = yield* fs.exists(`${dir}${SEP}.git`);
      if (exists) return dir;
      const parent = path.dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  });
