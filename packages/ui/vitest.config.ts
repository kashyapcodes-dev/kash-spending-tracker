import { defineConfig } from "vitest/config";
import { baseTestConfig } from "@kash/config/vitest.base";

export default defineConfig({
  test: { ...baseTestConfig, include: ["src/**/*.test.{ts,tsx}"] },
});
