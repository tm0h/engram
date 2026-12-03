import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: [
      "src/index.ts",
      "src/pi-extension.ts",
      "src/opencode-plugin.ts",
      "src/capture-adapter.ts",
    ],
    dts: false,
    format: "esm",
    platform: "node",
    fixedExtension: false,
    deps: { alwaysBundle: ["@foretext/core", "@foretext/harnesses"] },
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    env: { FORETEXT_STATS: "off" },
    hookTimeout: 120000,
    testTimeout: 120000,
  },
});
