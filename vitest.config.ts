import { defineConfig } from "vitest/config";

/** One run over every package, so Vitest merges their coverage itself. */
export default defineConfig({
  test: {
    projects: ["apps/*", "packages/*"],
    // `apps/web` shares one test database. Vitest ignores this setting inside a project.
    fileParallelism: false,
    coverage: {
      provider: "istanbul",
      include: [
        "apps/*/src/**/*.{ts,tsx}",
        "apps/web/scripts/**/*.ts",
        "packages/*/src/**/*.{ts,tsx}",
      ],
      exclude: ["**/*.test.{ts,tsx}", "**/*.d.ts"],
      reporter: ["json-summary"],
    },
  },
});
