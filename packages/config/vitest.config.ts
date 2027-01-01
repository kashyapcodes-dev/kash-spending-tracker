import { defineConfig } from "vitest/config";
import { baseTestConfig } from "./vitest.base";

// ESLint-rule tests boot a full ESLint instance, so allow more time.
export default defineConfig({
  test: { ...baseTestConfig, testTimeout: 30_000 },
});
