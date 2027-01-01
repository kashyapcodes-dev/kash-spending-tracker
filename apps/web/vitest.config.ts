import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/env.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // One shared test database; files run one after another so row counts stay predictable.
    fileParallelism: false,
  },
});
