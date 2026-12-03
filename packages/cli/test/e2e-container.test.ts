import { describe, expect, it } from "vite-plus/test";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const resolveFileUrl = (url: URL): string => resolve(fileURLToPath(url));
const repoRoot = resolveFileUrl(new URL("../../..", import.meta.url));
const readRepoFile = (path: string): string => readFileSync(resolve(repoRoot, path), "utf8");

describe("Docker E2E runner", () => {
  it("decodes encoded checkout paths", () => {
    expect(resolveFileUrl(new URL("file:///tmp/foretext%20checkout/"))).toBe(
      "/tmp/foretext checkout",
    );
  });

  it("builds an isolated image containing the packaged CLI", () => {
    const dockerfile = readRepoFile("Dockerfile.e2e");

    expect(dockerfile).toContain("FROM node:24-bookworm-slim");
    expect(dockerfile).toContain("COREPACK_HOME=/opt/corepack");
    expect(dockerfile).toContain("--cache-dir /opt/pnpm-cache");
    expect(dockerfile).toContain("--store-dir /opt/pnpm-store");
    expect(dockerfile).toContain("PNPM_CONFIG_OFFLINE=true");
    expect(dockerfile).toContain("PNPM_CONFIG_CACHE_DIR=/opt/pnpm-cache");
    expect(dockerfile).toContain("PNPM_CONFIG_STORE_DIR=/opt/pnpm-store");
    expect(dockerfile).toContain("corepack install --global pnpm@11.21.0");
    expect(dockerfile).toContain("pnpm install --frozen-lockfile");
    expect(dockerfile).toContain("pnpm --filter foretext build");
    expect(dockerfile).toContain("pnpm --filter foretext pack");
    expect(dockerfile).toContain("install --ignore-scripts");
    expect(dockerfile).toContain("npm install --global --prefix /opt/foretext");
    expect(dockerfile).toContain("USER node");
    expect(dockerfile).toContain('ENTRYPOINT ["bash", "/workspace/scripts/e2e-cli.sh"]');
  });

  it("uses only a clean committed snapshot and disables the runtime network", () => {
    const runner = readRepoFile("scripts/run-e2e-container.sh");
    const dockerignore = readRepoFile(".dockerignore");

    expect(runner).toContain("git status --porcelain");
    expect(runner).toContain("git archive");
    expect(runner).toContain("docker build");
    expect(runner).toContain("--network none");
    expect(runner).toContain("--cap-drop ALL");
    expect(runner).toContain("--security-opt no-new-privileges");
    expect(runner).toContain("--tmpfs /var/tmp:rw,nosuid,nodev,exec");
    expect(runner).not.toMatch(/(?:--volume|-v)\s+[^\n]*(?:HOME|\.foretext|\.engram)/);
    expect(dockerignore).toContain(".engram");
    expect(dockerignore).toContain(".env");
    expect(dockerignore).toContain("node_modules");
  });

  it("runs the release gate and CLI journey inside disposable storage", () => {
    const e2e = readRepoFile("scripts/e2e-cli.sh");

    expect(e2e).toContain("pnpm check");
    expect(e2e).toContain("pnpm test");
    expect(e2e).toContain("pnpm --filter @foretext/core benchmark");
    expect(e2e).toContain("mktemp -d /var/tmp/foretext-e2e.XXXXXX");
    expect(e2e).toContain("foretext init --tracked");
    expect(e2e).toContain("foretext search");
    expect(e2e).toContain("foretext check --json");
    expect(e2e).toContain("foretext review --json");
    expect(e2e).toContain("foretext remove");
  });

  it("pins packaged CLI coverage for every post-0.4.0 command surface", () => {
    const e2e = readRepoFile("scripts/e2e-cli.sh");

    for (const scenario of [
      "Integrity failure diagnostics",
      "Lifecycle clearing and validation",
      "BM25 query syntax and pagination",
      "Secret scanner policies",
      "Duplicate repair",
      "Pipe closure",
      "Related entry links",
      "Call-form body search",
      "Host hook install surface",
      "Packaged template packs preview, stage, and preserve local decisions on upgrade",
    ]) {
      expect(e2e).toContain(`step "${scenario}"`);
    }

    expect(e2e).toContain("--clear-review-after");
    expect(e2e).toContain("--clear-supersedes");
    expect(e2e).toContain("--clear-source-ref");
    expect(e2e).toContain("--clear-related");
    expect(e2e).toContain("--related");
    expect(e2e).toContain("related_not_found");
    expect(e2e).toContain("SEC-INJECT-OVERRIDE");
    expect(e2e).toContain("--allow-secrets");
    expect(e2e).toContain("tag:ops AND title:alpha");
    expect(e2e).toContain("foretext dedupe --scope project");
    expect(e2e).toContain("head -c 1");
  });

  it("pins audit coverage for the ENG-37 project install targets", () => {
    const e2e = readRepoFile("scripts/e2e-cli.sh");

    expect(e2e).toContain('step "Project install targets"');
    expect(e2e).toContain("foretext install generic --dry-run");
    expect(e2e).toContain("foretext install generic --yes --uninstall");
    expect(e2e).toContain("foretext install cursor --yes");
    expect(e2e).toContain("foretext install claude --yes");
    expect(e2e).toContain('sh "$skill/bin/foretext" --version');
    expect(e2e).toContain("generic | cursor | claude | claude-code | codex | openclaw | hermes");
    expect(e2e).toContain('--root "$root_view"');
    // R3 pinned at the e2e level: byte-exact uninstall of a no-NL AGENTS.md
    expect(e2e).toContain("sha256sum");
    // deny-cases capture expected-failing output to files (pipefail-safe)
    expect(e2e).toContain('"$run_root/deny-home.txt" 2>&1');
    expect(e2e).toContain('grep -F -- "--root" "$run_root/deny-home.txt"');
    expect(e2e).toContain(
      "grep -F 'generic | cursor | claude | claude-code | codex | openclaw | hermes' \"$run_root/deny-menu.txt\"",
    );
  });

  it("runs the packaged skill references and scaffold upgrade scenario", () => {
    const e2e = readRepoFile("scripts/e2e-cli.sh");
    expect(e2e).toContain('step "Packaged skill references and Claude scaffold upgrades"');
    expect(e2e).toContain('assert_skill_references "$pi_skill" "$pi_skill"');
    expect(e2e).toContain('assert_skill_references "$marketplace_skill" "$marketplace_skill"');
    expect(e2e).toContain('assert_skill_references "$previous" "$scaffold_source"');
    expect(e2e).toContain("blocked asset(s): foretext-claude-reference-search");
    expect(e2e).toContain("blocked asset(s): foretext-claude-reference-review");
  });

  it("runs the Hermes profile scenario against the packaged CLI", () => {
    const e2e = readRepoFile("scripts/e2e-cli.sh");
    expect(e2e).toContain(
      'step "Packaged Hermes skill guides local-only project memory and preserves the profile"',
    );
    expect(e2e).toContain(
      'node "$audit_source/e2e-hermes.ts" "$run_root/hermes" "$FORETEXT_E2E_BIN" "$fixture"',
    );
  });

  it("pins audit coverage for the related, call-form, and hook install surfaces", () => {
    const e2e = readRepoFile("scripts/e2e-cli.sh");

    expect(e2e).toContain("foretext search 'abConfig(xyFoo)'");
    expect(e2e).toContain('part.token === "abconfig"');
    expect(e2e).toContain("foretext hook codex compact");
    expect(e2e).toContain("CLAUDE_CONFIG_DIR");
    expect(e2e).toContain("CODEX_HOME");
    expect(e2e).toContain('dirname "$FORETEXT_E2E_BIN"');
    expect(e2e).toContain('bash -c "$hook_command"');
    expect(e2e).toContain("foretext install claude-code --dry-run");
    expect(e2e).toContain("foretext install claude-code --yes");
    expect(e2e).toContain("foretext install claude-code --yes --uninstall");
    expect(e2e).toContain("foretext install codex --yes");
    expect(e2e).toContain("foretext install codex --yes --uninstall");
    expect(e2e).toContain("foretext hook claude-code startup");
    expect(e2e).toContain("Dry run: no changes were written.");
    expect(e2e).toContain("Nothing to do: hooks");
  });

  it("pins audit coverage for the post-0.5.0 link graph and alias surfaces", () => {
    const e2e = readRepoFile("scripts/e2e-cli.sh");

    for (const scenario of ["Link graph read surface", "Entry aliases"]) {
      expect(e2e).toContain(`step "${scenario}"`);
    }

    expect(e2e).toContain('foretext links "$graph_id"');
    expect(e2e).toContain('grep -F "Incoming"');
    expect(e2e).toContain('grep -F "9999 MISSING"');
    expect(e2e).toContain('grep -F "AMBIGUOUS (2 claimants)"');
    expect(e2e).toContain("links read mutated the store");
    expect(e2e).toContain('item.code === "related_ambiguous"');
    expect(e2e).toContain('item.code === "duplicate_id"');
    expect(e2e).toContain('foretext links "$amb_source_id"');
    expect(e2e).toContain('--aliases "Release Radar, deploy notes"');
    expect(e2e).toContain('grep -F "aliases: release radar, deploy notes"');
    expect(e2e).toContain('--aliases "incident bridge"');
    expect(e2e).toContain("--clear-aliases");
    expect(e2e).toContain('grep -F "[aliases_invalid]"');
    expect(e2e).toContain('item.code === "aliases_invalid"');
    expect(e2e).toContain("foretext search mimsy --json --explain");
    expect(e2e).toContain('part.field === "alias"');
    expect(e2e).toContain(`foretext search '"slithy toves"' --json`);
  });

  it("pins audit coverage for the schema version, frontmatter survival, and hook sidecar surfaces", () => {
    const e2e = readRepoFile("scripts/e2e-cli.sh");

    expect(e2e).toContain(`step "Entry schema version"`);
    expect(e2e).toContain('item.code === "schema_version_unsupported"');
    expect(e2e).toContain('item.code === "schema_version_invalid"');
    expect(e2e).toContain('grep -F "[schema_version_invalid]"');
    expect(e2e).toContain("/^updated: /i schemaVersion: 2");
    expect(e2e).toContain("did not preserve exactly one schemaVersion key");

    expect(e2e).toContain("confidence: high");
    expect(e2e).toContain('grep -F "confidence: high"');

    expect(e2e).toContain("doc.hooks.SessionStart ?? []");
    expect(e2e).toContain("group.matcher === source");
    expect(e2e).toContain('"foretext hook claude-code " + source');
    expect(e2e).toContain(
      'grep -F "foretext hook claude-code startup" "$hook_home/claude-config/foretext-managed.json"',
    );
    expect(e2e).toContain("claude-code install did not write the ownership sidecar");
    expect(e2e).toContain("claude-code uninstall left the ownership sidecar behind");
    expect(e2e).toContain("codex install did not write the ownership sidecar");
    expect(e2e).toContain("codex uninstall left the ownership sidecar behind");
  });

  it("exposes executable entry points through the workspace package", () => {
    const packageJson = JSON.parse(readRepoFile("package.json")) as {
      scripts: Record<string, string>;
    };

    expect(packageJson.scripts["test:e2e:docker"]).toBe("bash scripts/run-e2e-container.sh");
    expect(statSync(resolve(repoRoot, "scripts/run-e2e-container.sh")).mode & 0o111).not.toBe(0);
    expect(statSync(resolve(repoRoot, "scripts/e2e-cli.sh")).mode & 0o111).not.toBe(0);
  });

  it("runs as a bounded CI job after the fast checks", () => {
    const workflow = readRepoFile(".github/workflows/ci.yml");
    const agentGuide = readRepoFile("AGENTS.md");

    expect(workflow).toContain("docker-e2e:");
    expect(workflow).toContain("needs: check");
    expect(workflow).toContain("timeout-minutes: 15");
    expect(workflow).toContain("run: bash scripts/run-e2e-container.sh");
    expect(agentGuide).toContain("pnpm test:e2e:docker");
    expect(agentGuide).toContain("clean committed snapshot");
  });
});

it("audits importance add, edit and clear on the packaged CLI", () => {
  const audit = readRepoFile("scripts/e2e-cli.sh");
  expect(audit).toContain("--importance 5 --triggers");
  expect(audit).toContain('foretext edit "$retrieval_id" --importance 2');
  expect(audit).toContain('foretext edit "$retrieval_id" --importance ""');
});

it("audits the framed curated startup block", () => {
  const e2e = readRepoFile("scripts/e2e-cli.sh");
  expect(e2e).toContain('grep -F "# Foretext bootstrap"');
  expect(e2e).toContain("grep -Fx '</foretext-memory>'");
});
