import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const core = "packages/core/src/";
const harnesses = "packages/harnesses/src/";
const corpus = "corpus/capture/";
const harnessManifest = "packages/harnesses/package.json";
const sources = [
  ...[
    "atomic-file",
    "capture-admission",
    "capture-control",
    "capture-corpus",
    "capture-lock",
    "capture-policy",
    "capture-rules",
    "capture-score",
    "config",
    "domain",
    "frontmatter",
    "integrity",
    "location",
    "pack-source",
    "paths",
    "pending-store",
    "repository-reference",
    "secrets",
    "store",
    "write-advisory",
  ].map((name) => core + name + ".ts"),
  ...["pi/capture-hook", "pi/index", "opencode/capture-command", "opencode/index"].map(
    (name) => harnesses + name + ".ts",
  ),
  harnessManifest,
  "pnpm-lock.yaml",
  corpus + "manifest.json",
  ...readdirSync(new URL(corpus + "sessions/", root))
    .filter((name) => name.endsWith(".json"))
    .map((name) => corpus + "sessions/" + name),
];

export function captureFingerprint() {
  const hash = createHash("sha256");
  for (const file of sources.sort()) {
    hash.update(file + "\0");
    const contents = readFileSync(new URL(file, root));
    if (file === harnessManifest) {
      // Preserve the published fingerprint across version-only releases.
      const manifest = JSON.parse(contents.toString("utf8")) as Record<string, unknown>;
      manifest.version = "0.7.0";
      hash.update(JSON.stringify(manifest, null, 2) + "\n");
    } else {
      hash.update(contents);
    }
    hash.update("\0");
  }
  return hash.digest("hex");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify({ fingerprint: captureFingerprint() }, null, 2));
}
