import { it, expect, vi } from "vite-plus/test";
import os from "node:os";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  globalRoot,
  globalNotesDir,
  globalConfigPath,
  projectDir,
  projectNotesDir,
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
    expect(globalNotesDir()).toBe(path.join(home, ".foretext", "notes"));
    expect(globalConfigPath()).toBe(path.join(home, ".foretext", "config.json"));
    expect(projectDir(root)).toBe(path.join(root, ".foretext"));
    expect(projectNotesDir(root)).toBe(path.join(root, ".foretext", "notes"));
    expect(projectConfigPath(root)).toBe(path.join(root, ".foretext", "config.json"));
    expect(projectReadmePath(root)).toBe(path.join(root, ".foretext", "README.md"));
    expect(gitignorePath(root)).toBe(path.join(root, ".gitignore"));

    mkdirSync(path.join(home, ".foretext", "engrams"), { recursive: true });
    mkdirSync(path.join(root, ".foretext", "engrams"), { recursive: true });
    expect(globalNotesDir()).toBe(path.join(home, ".foretext", "engrams"));
    expect(projectNotesDir(root)).toBe(path.join(root, ".foretext", "engrams"));

    mkdirSync(path.join(home, ".engram"));
    expect(globalRoot()).toBe(path.join(home, ".engram"));
    expect(globalNotesDir()).toBe(path.join(home, ".engram", "engrams"));
    expect(projectDir(root)).toBe(path.join(root, ".foretext"));

    for (const name of [".foretext", ".engram"]) {
      mkdirSync(path.join(root, name), { recursive: true });
      writeFileSync(path.join(root, name, "config.json"), "{}");
    }
    expect(projectDir(root)).toBe(path.join(root, ".engram"));
    expect(projectNotesDir(root)).toBe(path.join(root, ".engram", "engrams"));
    expect(projectConfigPath(root)).toBe(path.join(root, ".engram", "config.json"));
  } finally {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});
