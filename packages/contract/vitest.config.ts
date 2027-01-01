import { defineConfig } from "vitest/config";

// Standalone: packages/contract must not import internal packages (see eslint.config.ts).
export default defineConfig({
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
