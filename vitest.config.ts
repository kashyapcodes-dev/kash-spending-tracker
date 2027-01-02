import { defineConfig } from "vitest/config";
import { BaseSequencer, type TestSpecification } from "vitest/node";

/**
 * Runs test files in path order. Vitest's default order follows the last run's timings, and
 * merging v8 coverage in another order shifts the branch counts, so figures would not repeat.
 */
class PathSequencer extends BaseSequencer {
  override sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return Promise.resolve(
      [...files].sort((a, b) => (a.moduleId < b.moduleId ? -1 : 1)),
    );
  }
}

/** One run over every package, so Vitest merges their coverage itself. */
export default defineConfig({
  test: {
    projects: ["apps/*", "packages/*"],
    // `apps/web` shares one test database. Vitest ignores this setting inside a project.
    fileParallelism: false,
    sequence: { sequencer: PathSequencer },
    coverage: {
      provider: "v8",
      // Results are merged as each file is read; one at a time keeps that order, see PathSequencer.
      processingConcurrency: 1,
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
