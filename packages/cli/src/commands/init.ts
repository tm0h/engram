/** `foretext init` — set up project memory in a project and choose tracking. */
import { Effect } from "effect";
import chalk from "chalk";
import { basename } from "node:path";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import { ConfigRepo } from "@foretext/core";
import { findProjectRoot, findGitRoot } from "@foretext/core";
import {
  DEFAULT_NOTES_NAME,
  LEGACY_NOTES_NAME,
  projectDir,
  projectNotesDir,
  projectReadmePath,
  projectStoreName,
} from "@foretext/core";
import { projectReadmeContent, injectSnippet } from "@foretext/core";
import { isInteractive, promptConfirm, promptText } from "../interactive.js";
import { ensureGitignoreLine, removeGitignoreLine } from "@foretext/core";
import { detectAuthor } from "@foretext/core";
import { out } from "../io.js";

export interface InitOptions {
  readonly tracked?: boolean;
}

export const initCommand = (opts: InitOptions) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const cfg = yield* ConfigRepo;

    const existing = yield* findProjectRoot(fs, path, process.cwd());
    if (existing !== null) {
      yield* out(`Already initialized: ${projectDir(existing)}`);
      return;
    }

    const gitRoot = yield* findGitRoot(fs, path, process.cwd());
    const root = gitRoot ?? process.cwd();

    let tracked: boolean;
    if (opts.tracked !== undefined) {
      tracked = opts.tracked;
    } else {
      const tty = yield* isInteractive();
      if (tty) {
        yield* out(chalk.bold("Initializing project memory at: ") + chalk.cyan(root));
        tracked = yield* promptConfirm(
          "Track team memory in Git (shared with your whole team & cloud sessions)?",
          true,
        );
      } else {
        tracked = true;
      }
    }

    const storeName = projectStoreName(root);

    // Structure
    const notesDir = projectNotesDir(root);
    yield* fs.makeDirectory(notesDir, { recursive: true });
    yield* cfg.saveProject(root, { version: 1, tracked, defaultType: "note" });
    yield* fs.writeFileString(
      projectReadmePath(root),
      projectReadmeContent(tracked, storeName, basename(notesDir)),
    );

    // Global author (if missing)
    const global = yield* cfg.loadGlobal();
    if (global.author === undefined) {
      const tty = yield* isInteractive();
      const author = tty
        ? yield* promptText("Your name (for authoring notes)", yield* detectAuthor())
        : yield* detectAuthor();
      yield* cfg.saveGlobal({ ...global, author });
    }

    // .gitignore handling
    if (gitRoot !== null) {
      if (tracked) {
        yield* removeGitignoreLine(fs, gitRoot, `${storeName}/`);
        yield* removeGitignoreLine(fs, gitRoot, `${storeName}/${DEFAULT_NOTES_NAME}/`);
        yield* removeGitignoreLine(fs, gitRoot, `${storeName}/${LEGACY_NOTES_NAME}/`);
      } else {
        yield* ensureGitignoreLine(fs, gitRoot, `${storeName}/`);
      }
    }

    // Summary
    yield* out("");
    yield* out(chalk.green("✓ Project memory initialized."));
    yield* out(`  ${chalk.gray("location:")} ${projectDir(root)}`);
    yield* out(
      `  ${chalk.gray("tracking:")} ${
        tracked
          ? chalk.green("git-tracked (shared with team)")
          : chalk.yellow("gitignored (local only)")
      }`,
    );
    yield* out("");
    yield* out(chalk.bold("Next steps"));
    yield* out(`  ${chalk.gray("1.")} Record your first note:`);
    yield* out(
      `     ${chalk.cyan('foretext add --title "Replaced X with Y" --type decision "because..."')}`,
    );
    yield* out(`  ${chalk.gray("2.")} See what's stored:    ${chalk.cyan("foretext list")}`);
    yield* out(
      `  ${chalk.gray("3.")} Commit ${chalk.cyan(`${storeName}/`)} so teammates inherit it.`,
    );
    if (!tracked) {
      yield* out(
        `     ${chalk.yellow("(memory is gitignored — toggle with `foretext config set tracked on` later)")}`,
      );
    }
    yield* out("");
    yield* out(chalk.bold("Agent integration"));
    yield* out(
      chalk.gray("Put this in your agent/harness system prompt (or run `foretext inject`):"),
    );
    yield* out(chalk.gray("---"));
    yield* out(injectSnippet());
    yield* out(chalk.gray("---"));
  });
