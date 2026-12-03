import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    env: { FORETEXT_STATS: "off" },
    hookTimeout: 20000,
    testTimeout: 20000,
  },
});
