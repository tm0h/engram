import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_STORE_NAME = ".foretext";
export const LEGACY_STORE_NAME = ".engram";

export const globalRoot = (): string => {
  const home = os.homedir();
  const legacy = path.join(home, LEGACY_STORE_NAME);
  return existsSync(legacy) ? legacy : path.join(home, DEFAULT_STORE_NAME);
};
export const personalStoreName = (): string => path.basename(globalRoot());
export const globalEngramsDir = (): string => path.join(globalRoot(), "engrams");
export const globalConfigPath = (): string => path.join(globalRoot(), "config.json");

export const projectStoreName = (root: string): string => {
  const legacy = path.join(root, LEGACY_STORE_NAME);
  // An initialized store takes precedence over an unused directory.
  if (existsSync(path.join(legacy, "config.json"))) return LEGACY_STORE_NAME;
  if (existsSync(path.join(root, DEFAULT_STORE_NAME, "config.json"))) return DEFAULT_STORE_NAME;
  // Preserve partial legacy stores so init can repair them in place.
  return existsSync(legacy) ? LEGACY_STORE_NAME : DEFAULT_STORE_NAME;
};
export const projectDir = (root: string): string => path.join(root, projectStoreName(root));
export const projectEngramsDir = (root: string): string => path.join(projectDir(root), "engrams");
export const projectConfigPath = (root: string): string =>
  path.join(projectDir(root), "config.json");
export const projectReadmePath = (root: string): string => path.join(projectDir(root), "README.md");
export const gitignorePath = (gitRoot: string): string => path.join(gitRoot, ".gitignore");
