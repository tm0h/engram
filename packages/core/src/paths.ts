import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_STORE_NAME = ".foretext";
export const LEGACY_STORE_NAME = ".engram";
export const DEFAULT_NOTES_NAME = "notes";
export const LEGACY_NOTES_NAME = "engrams";

export const notesDirectoryName = (store: string): string => {
  if (existsSync(path.join(store, LEGACY_NOTES_NAME))) return LEGACY_NOTES_NAME;
  if (existsSync(path.join(store, DEFAULT_NOTES_NAME))) return DEFAULT_NOTES_NAME;
  return path.basename(store) === LEGACY_STORE_NAME ? LEGACY_NOTES_NAME : DEFAULT_NOTES_NAME;
};

export const globalRoot = (): string => {
  const home = os.homedir();
  const legacy = path.join(home, LEGACY_STORE_NAME);
  return existsSync(legacy) ? legacy : path.join(home, DEFAULT_STORE_NAME);
};
export const personalStoreName = (): string => path.basename(globalRoot());
export const globalNotesDir = (): string => {
  const store = globalRoot();
  return path.join(store, notesDirectoryName(store));
};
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
export const projectNotesDir = (root: string): string => {
  const store = projectDir(root);
  return path.join(store, notesDirectoryName(store));
};
export const projectConfigPath = (root: string): string =>
  path.join(projectDir(root), "config.json");
export const projectReadmePath = (root: string): string => path.join(projectDir(root), "README.md");
export const gitignorePath = (gitRoot: string): string => path.join(gitRoot, ".gitignore");
