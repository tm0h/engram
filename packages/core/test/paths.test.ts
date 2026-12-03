import { describe, it, expect, vi } from "vite-plus/test";
import os from "node:os";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  globalRoot,
  globalEngramsDir,
  globalConfigPath,
  projectDir,
  projectEngramsDir,
  projectConfigPath,
  projectReadmePath,
  gitignorePath,
} from "../src/paths.js";

it("chooses new paths for fresh scopes and keeps initialized legacy stores", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "foretext-paths-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  try {
    const root = path.join(home, "project");
    expect(globalRoot()).toBe(path.join(home, ".foretext"));
    expect(globalEngramsDir()).toBe(path.join(home, ".foretext", "engrams"));
    expect(globalConfigPath()).toBe(path.join(home, ".foretext", "config.json"));
    expect(projectDir(root)).toBe(path.join(root, ".foretext"));
    expect(projectEngramsDir(root)).toBe(path.join(root, ".foretext", "engrams"));
    expect(projectConfigPath(root)).toBe(path.join(root, ".foretext", "config.json"));
    expect(projectReadmePath(root)).toBe(path.join(root, ".foretext", "README.md"));
    expect(gitignorePath(root)).toBe(path.join(root, ".gitignore"));

    mkdirSync(path.join(home, ".engram"));
    expect(globalRoot()).toBe(path.join(home, ".engram"));
    expect(projectDir(root)).toBe(path.join(root, ".foretext"));

    for (const name of [".foretext", ".engram"]) {
      mkdirSync(path.join(root, name), { recursive: true });
      writeFileSync(path.join(root, name, "config.json"), "{}");
    }
    expect(projectDir(root)).toBe(path.join(root, ".engram"));
    expect(projectConfigPath(root)).toBe(path.join(root, ".engram", "config.json"));
  } finally {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});
