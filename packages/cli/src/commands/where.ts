/** `foretext where` — show resolved paths and current default scope. */
import { Effect, Option } from "effect";
import chalk from "chalk";
import { NoteStore } from "@foretext/core";
import { resolveScope } from "@foretext/core";
import {
  globalRoot,
  globalNotesDir,
  globalConfigPath,
  projectNotesDir,
  projectConfigPath,
} from "@foretext/core";
import { out } from "../io.js";

export const whereCommand = () =>
  Effect.gen(function* () {
    const store = yield* NoteStore;
    const projectRoot = yield* store.projectRoot();
    const scope = resolveScope(undefined, projectRoot);

    yield* out(chalk.bold("Current scope:    ") + chalk.cyan(scope));
    yield* out(chalk.bold("CWD:              ") + process.cwd());
    yield* out("");
    yield* out(chalk.bold("Personal (global)"));
    yield* out(`  root:     ${globalRoot()}`);
    yield* out(`  config:   ${globalConfigPath()}`);
    yield* out(`  notes:    ${globalNotesDir()}`);
    yield* out("");
    yield* out(chalk.bold("Project"));
    if (Option.isSome(projectRoot)) {
      const root = projectRoot.value;
      yield* out(`  root:     ${chalk.cyan(root)}`);
      yield* out(`  config:   ${projectConfigPath(root)}`);
      yield* out(`  notes:    ${projectNotesDir(root)}`);
    } else {
      yield* out(chalk.gray("  (no project memory store initialized here)"));
    }
  });
