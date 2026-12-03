import { expect, it } from "vite-plus/test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const cli = join(repo, "packages/cli/src/index.ts");
const loader = join(repo, "node_modules/tsx/dist/loader.mjs");

it("previews shared recall and explains skips without echoing inputs or recording usage", () => {
  const root = mkdtempSync(join(tmpdir(), "engram-recall-"));
  const home = join(root, "home");
  const env = { ...process.env, HOME: home, ENGRAM_STATS: "on" };
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ["--import", loader, cli, ...args], {
      cwd: root,
      env,
      encoding: "utf8",
    });
  const prompt = "quartz packaging";
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    expect(run("init", "--tracked").status).toBe(0);
    const added = run(
      "add",
      "--title",
      "Quartz packaging",
      "--applies-to",
      "packages/cli/**",
      "The quartz packaging uses the violet manifest.",
    );
    expect(added.status).toBe(0);
    const id = added.stdout.match(/\[([^\]]+)\]/)?.[1];
    expect(id).toBeTruthy();

    const match = run("recall", prompt, "--path", "packages/cli/package.json", "--explain");
    expect(match.status).toBe(0);
    expect(match.stdout).toContain(`"id":"${id}"`);
    expect(match.stdout).toContain("violet manifest");
    expect(match.stderr).toContain("1 selected");
    const plain = run("recall", prompt, "--path", "packages/cli/package.json");
    expect(plain.stdout).toBe(match.stdout);
    expect(plain.stderr).toBe("");

    const blocked = run("recall", prompt, "--explain");
    expect(blocked.status).toBe(0);
    expect(blocked.stdout).toContain("No memories selected");
    expect(blocked.stderr).toContain("1 filtered by path");
    expect(blocked.stdout + blocked.stderr).not.toContain("violet manifest");

    const weak = run(
      "recall",
      "quartz unrepeatable-marker",
      "--path",
      "packages/cli/a",
      "--explain",
    );
    expect(weak.status).toBe(0);
    expect(weak.stderr).toContain("1 weak match");
    expect(weak.stdout + weak.stderr).not.toContain("unrepeatable-marker");

    const invalid = run("recall", prompt, "--path", "../private");
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain("--path must be repository-relative");
    expect(invalid.stderr).not.toContain("../private");
    expect(run("stats").stdout).toContain("No usage statistics recorded");

    expect(run("config", "set", "autoContext", "off").status).toBe(0);
    const disabled = run("recall", prompt, "--explain");
    expect(disabled.status).toBe(0);
    expect(disabled.stdout).toContain("Automatic recall is disabled");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
