import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { formatCoverageReport, type CoverageSummary } from "./coverage-report";

/** Builds one json-summary entry from `[covered, total]` pairs. */
function entry(
  lines: [number, number],
  statements: [number, number] = lines,
  branches: [number, number] = lines,
  functions: [number, number] = lines,
) {
  const counts = ([covered, total]: [number, number]) => ({ covered, total });
  return {
    lines: counts(lines),
    statements: counts(statements),
    branches: counts(branches),
    functions: counts(functions),
  };
}

const header = [
  "| Package | Lines | Statements | Branches | Functions |",
  "| --- | ---: | ---: | ---: | ---: |",
];

describe("formatCoverageReport", () => {
  it("AC-1 gives every package a row with four metrics, then the total of the rows", () => {
    const summary: CoverageSummary = {
      // Deliberately wrong: the total must come from the rows.
      total: entry([999, 999]),
      "/repo/apps/web/src/a.ts": entry([1, 2], [2, 4], [0, 1], [1, 1]),
      "/repo/apps/web/src/b.ts": entry([1, 1], [1, 2], [1, 1], [0, 1]),
      "/repo/packages/db/src/c.ts": entry([0, 7], [0, 8], [0, 2], [0, 2]),
      "/repo/packages/db-extra/src/d.ts": entry([5, 5]),
    };

    expect(
      formatCoverageReport(summary, ["apps/web", "packages/db"], "/repo"),
    ).toBe(
      [
        ...header,
        "| apps/web | 66.7% (2/3) | 50.0% (3/6) | 50.0% (1/2) | 50.0% (1/2) |",
        "| packages/db | 0.0% (0/7) | 0.0% (0/8) | 0.0% (0/2) | 0.0% (0/2) |",
        "| Total | 20.0% (2/10) | 21.4% (3/14) | 25.0% (1/4) | 25.0% (1/4) |",
      ].join("\n"),
    );
  });

  it("AC-7 shows n/a for a package with nothing to measure", () => {
    const report = formatCoverageReport(
      { total: entry([0, 0]) },
      ["packages/config"],
      "/repo",
    );
    const cells = "n/a (0/0) | n/a (0/0) | n/a (0/0) | n/a (0/0)";

    expect(report).toBe(
      [
        ...header,
        `| packages/config | ${cells} |`,
        `| Total | ${cells} |`,
      ].join("\n"),
    );
  });
});

describe("coverage-report script", () => {
  const script = fileURLToPath(new URL("coverage-report.ts", import.meta.url));

  /** A throwaway repo holding two packages, one stray folder and, optionally, a summary. */
  function fakeRepo(withSummary: boolean): string {
    const root = mkdtempSync(join(tmpdir(), "coverage-report-"));
    const write = (path: string, content: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    };
    write("packages/db/package.json", "{}");
    write("apps/web/package.json", "{}");
    write("packages/stray/notes.md", "not a package");
    if (withSummary) {
      // The script sees the real path of its working directory (macOS links tmpdir).
      const real = spawnSync(process.execPath, ["-p", "process.cwd()"], {
        cwd: root,
        encoding: "utf8",
      }).stdout.trim();
      write(
        "coverage/coverage-summary.json",
        JSON.stringify({
          total: entry([0, 4]),
          [join(real, "apps/web/src/a.ts")]: entry([0, 4]),
        }),
      );
    }
    return root;
  }

  const run = (cwd: string, env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [script], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GITHUB_STEP_SUMMARY: "", ...env },
    });

  const zero = "0.0% (0/4) | 0.0% (0/4) | 0.0% (0/4) | 0.0% (0/4)";
  const none = "n/a (0/0) | n/a (0/0) | n/a (0/0) | n/a (0/0)";
  const table = [
    ...header,
    `| apps/web | ${zero} |`,
    `| packages/db | ${none} |`,
    `| Total | ${zero} |`,
    "",
  ].join("\n");

  it("AC-7 prints the table and exits 0 at 0% coverage", () => {
    const result = run(fakeRepo(true));

    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(table);
    expect(result.status).toBe(0);
  });

  it("AC-6 appends the table to the GitHub job summary", () => {
    const root = fakeRepo(true);
    const summaryFile = join(root, "step-summary.md");
    writeFileSync(summaryFile, "earlier\n");

    expect(run(root, { GITHUB_STEP_SUMMARY: summaryFile }).status).toBe(0);
    expect(readFileSync(summaryFile, "utf8")).toBe(`earlier\n${table}`);
  });

  it("AC-1 exits non-zero when the summary file is missing", () => {
    const result = run(fakeRepo(false));

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("coverage-summary.json");
  });
});
