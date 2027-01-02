/**
 * Turns Vitest's `json-summary` coverage output into one Markdown table per package.
 * Run from the repo root; coverage values are reported, never enforced.
 */
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const metrics = ["lines", "statements", "branches", "functions"] as const;

interface Count {
  covered: number;
  total: number;
}

type Counts = Record<(typeof metrics)[number], Count>;

/** Parsed `coverage-summary.json`: `total` plus one entry per absolute file path. */
export type CoverageSummary = Record<string, Counts>;

function sum(entries: Counts[]): Counts {
  const result = {} as Counts;
  for (const metric of metrics) {
    result[metric] = {
      covered: entries.reduce((n, entry) => n + entry[metric].covered, 0),
      total: entries.reduce((n, entry) => n + entry[metric].total, 0),
    };
  }
  return result;
}

function cell({ covered, total }: Count): string {
  const percent =
    total === 0 ? "n/a" : `${((100 * covered) / total).toFixed(1)}%`;
  return `${percent} (${covered}/${total})`;
}

const row = (name: string, counts: Counts): string =>
  `| ${[name, ...metrics.map(metric => cell(counts[metric]))].join(" | ")} |`;

/**
 * Renders a Markdown table with one row per package, then Total (the sum of those rows).
 *
 * @param summary parsed Vitest `json-summary` report
 * @param packages package folders relative to `root`, e.g. `apps/web`
 * @param root absolute path of the repo root
 */
export function formatCoverageReport(
  summary: CoverageSummary,
  packages: string[],
  root: string,
): string {
  const rows = packages.map(name => {
    const prefix = join(root, name) + sep;
    const files = Object.entries(summary)
      .filter(([path]) => path.startsWith(prefix))
      .map(([, counts]) => counts);
    return { name, counts: sum(files) };
  });
  return [
    "| Package | Lines | Statements | Branches | Functions |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...rows.map(({ name, counts }) => row(name, counts)),
    row("Total", sum(rows.map(({ counts }) => counts))),
  ].join("\n");
}

/** The folders under `apps/` and `packages/` that hold a `package.json`. */
function listPackages(root: string): string[] {
  return ["apps", "packages"].flatMap(group =>
    readdirSync(join(root, group))
      .map(name => `${group}/${name}`)
      .filter(path => existsSync(join(root, path, "package.json")))
      .sort(),
  );
}

function main(): void {
  const root = process.cwd();
  const summary = JSON.parse(
    readFileSync(join(root, "coverage/coverage-summary.json"), "utf8"),
  ) as CoverageSummary;
  const table = `${formatCoverageReport(summary, listPackages(root), root)}\n`;
  process.stdout.write(table);
  const jobSummary = process.env.GITHUB_STEP_SUMMARY;
  if (jobSummary) appendFileSync(jobSummary, table);
}

const invoked = process.argv[1];
if (invoked && realpathSync(invoked) === fileURLToPath(import.meta.url)) main();
