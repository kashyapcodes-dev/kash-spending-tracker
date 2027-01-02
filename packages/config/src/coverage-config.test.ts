import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import rootConfig from "../../../vitest.config";
import type { CoverageSummary } from "./coverage-report";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

/** Runs the root config's coverage settings over a throwaway package. */
function measure(files: Record<string, string>): {
  root: string;
  summary: CoverageSummary;
} {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "coverage-config-")));
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"));
  write("package.json", '{ "type": "module" }');
  write(
    "vitest.config.mjs",
    `export default ${JSON.stringify({
      test: {
        globals: true,
        include: ["packages/*/src/**/*.test.ts"],
        coverage: rootConfig.test?.coverage,
      },
    })};`,
  );
  for (const [path, content] of Object.entries(files)) write(path, content);

  const run = spawnSync(
    process.execPath,
    [join(repo, "node_modules/vitest/vitest.mjs"), "run", "--coverage"],
    { cwd: root, encoding: "utf8" },
  );
  expect(run.status, run.stdout + run.stderr).toBe(0);
  const summary = JSON.parse(
    readFileSync(join(root, "coverage/coverage-summary.json"), "utf8"),
  ) as CoverageSummary;
  return { root, summary };
}

describe("root coverage settings", () => {
  it("AC-2 counts a file no test loads as uncovered in all four metrics", () => {
    // The first line is erased by transpiling, as in most of the app's files.
    const unloaded = [
      'import type { Size } from "./size";',
      "",
      "export function pick(size: Size): number {",
      "  return size > 1 ? size : 1;",
      "}",
      "",
    ].join("\n");

    // Folders like Next.js's `[id]` have URL-encoded paths; a provider can drop them.
    const paths = [
      "packages/demo/src/unloaded.ts",
      "packages/demo/src/[id]/unloaded.ts",
    ];

    const { root, summary } = measure({
      ...Object.fromEntries(paths.map(path => [path, unloaded])),
      "packages/demo/src/noop.test.ts": 'test("noop", () => {});\n',
    });

    for (const path of paths) {
      const counts = summary[join(root, path)];
      expect(counts, path).toBeDefined();
      for (const metric of [
        "lines",
        "statements",
        "branches",
        "functions",
      ] as const) {
        expect(counts![metric].total, `${path} ${metric}`).toBeGreaterThan(0);
        expect(counts![metric].covered, `${path} ${metric}`).toBe(0);
      }
    }
  });
});
