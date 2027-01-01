/**
 * Repository checks (M0-R-1 to M0-R-4). Run with `pnpm check:repo`.
 * Exits non-zero and lists every problem if any check fails.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const problems: string[] = [];

// Everything under docs/ except self-hosting.md is kept out of git (.gitignore), so a clone or CI
// runner does not have it. Checks on those files run only where they exist.
const hasLocalDocs = existsSync(join(root, "docs", "specs"));
const isLocalOnly = (path: string) => {
  const inDocs = relative(join(root, "docs"), path);
  return !inDocs.startsWith("..") && inDocs !== "self-hosting.md";
};

function walk(
  dir: string,
  skip = new Set(["node_modules", ".next", ".turbo", "dist", ".git"]),
): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap(name => {
    if (skip.has(name)) return [];
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full, skip) : [full];
  });
}

// M0-R-1: no .js/.jsx/.mjs source under apps/*/src, apps/*/app, packages/*/src.
function checkNoJavaScriptSource() {
  const sourceDirs = ["apps", "packages"].flatMap(group => {
    const base = join(root, group);
    if (!existsSync(base)) return [];
    return readdirSync(base).flatMap(pkg =>
      ["src", "app"].map(d => join(base, pkg, d)),
    );
  });
  for (const file of sourceDirs.flatMap(d => walk(d))) {
    if (/\.(js|jsx|mjs)$/.test(file))
      problems.push(`M0-R-1: JavaScript source file ${relative(root, file)}`);
  }
}

// M0-R-2: relative links in README.md, CLAUDE.md and docs/**/*.md resolve.
function checkDocLinks() {
  const files = [
    join(root, "README.md"),
    join(root, "CLAUDE.md"),
    ...walk(join(root, "docs")).filter(f => f.endsWith(".md")),
  ];
  const link = /\[[^\]]*\]\(([^)\s]+)\)/g;
  for (const file of files.filter(existsSync)) {
    const text = readFileSync(file, "utf8")
      .replace(/```[\s\S]*?```/g, "")
      .replace(/`[^`\n]*`/g, "");
    for (const match of text.matchAll(link)) {
      const target = match[1] ?? "";
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const path = target.split("#")[0] ?? "";
      if (!path) continue;
      const resolved = resolve(dirname(file), path);
      if (!hasLocalDocs && isLocalOnly(resolved)) continue;
      if (!existsSync(resolved))
        problems.push(
          `M0-R-2: broken link "${target}" in ${relative(root, file)}`,
        );
    }
  }
}

// M0-R-3: every spec has the required headings.
const REQUIRED = [
  "Goal",
  "Scope",
  "Non-scope",
  "Data model changes",
  "API endpoints",
  "UI",
  "Acceptance tests",
  "Demo end state",
  "Devlog prompt",
  "Locked decisions covered",
];
function checkSpecHeadings() {
  if (!hasLocalDocs) return;
  const specsDir = join(root, "docs", "specs");
  for (const dir of readdirSync(specsDir).filter(d => /^M\d+$/.test(d))) {
    const spec = join(specsDir, dir, "SPEC.md");
    if (!existsSync(spec)) {
      problems.push(`M0-R-3: ${dir} has no SPEC.md`);
      continue;
    }
    const headings = new Set(
      [...readFileSync(spec, "utf8").matchAll(/^## (.+?)\s*$/gm)].map(
        m => m[1],
      ),
    );
    for (const h of REQUIRED)
      if (!headings.has(h))
        problems.push(`M0-R-3: ${dir}/SPEC.md is missing "## ${h}"`);
  }
}

// M0-R-4: LICENSE is the AGPL.
function checkLicence() {
  const file = join(root, "LICENSE");
  if (
    !existsSync(file) ||
    !readFileSync(file, "utf8")
      .trimStart()
      .startsWith("GNU AFFERO GENERAL PUBLIC LICENSE")
  ) {
    problems.push(
      'M0-R-4: LICENSE must begin with "GNU AFFERO GENERAL PUBLIC LICENSE"',
    );
  }
}

// M2-DOC-1: every variable in the environment schema is in docker/.env.example and docs/self-hosting.md.
function checkEnvDocs() {
  const source = readFileSync(
    join(root, "packages/core/src/config/index.ts"),
    "utf8",
  );
  const schemaBody =
    /z\s*\.object\(\{([\s\S]*?)\n  \}\)/.exec(source)?.[1] ?? "";
  const names = [...schemaBody.matchAll(/^\s{4}([A-Z][A-Z0-9_]+):/gm)].map(
    m => m[1] as string,
  );
  if (names.length < 8)
    return void problems.push(
      "M2-DOC-1: could not read variables from the environment schema",
    );
  const example = readFileSync(join(root, "docker/.env.example"), "utf8");
  const doc = readFileSync(join(root, "docs/self-hosting.md"), "utf8");
  for (const name of [...names, "POSTGRES_PASSWORD"]) {
    if (!new RegExp(`^#?\\s*${name}=`, "m").test(example))
      problems.push(`M2-DOC-1: ${name} is missing from docker/.env.example`);
    if (!doc.includes(`\`${name}\``))
      problems.push(`M2-DOC-1: ${name} is missing from docs/self-hosting.md`);
  }
}

// M2-DOC-2: the quick start's commands are the ones docker/test/run.sh runs.
function checkQuickStart() {
  const doc = readFileSync(join(root, "docs/self-hosting.md"), "utf8");
  const script = readFileSync(join(root, "docker/test/run.sh"), "utf8");
  const quick = /## Quick start\n+```\n([\s\S]*?)```/.exec(doc)?.[1] ?? "";
  if (!quick)
    return void problems.push(
      "M2-DOC-2: no quick start block in self-hosting.md",
    );
  if (!quick.includes("cp docker/.env.example docker/.env"))
    problems.push("M2-DOC-2: quick start must copy docker/.env.example");
  if (!script.includes("cp docker/.env.example"))
    problems.push(
      "M2-DOC-2: docker/test/run.sh does not copy docker/.env.example",
    );
  if (!quick.includes("docker compose -f docker/compose.yml up -d --wait"))
    problems.push(
      "M2-DOC-2: quick start must run `docker compose -f docker/compose.yml up -d --wait`",
    );
  if (
    !/docker compose .*-f docker\/compose\.yml/.test(script) ||
    !script.includes("compose up -d --wait")
  )
    problems.push(
      "M2-DOC-2: docker/test/run.sh must bring the stack up with `up -d --wait`",
    );
}

checkNoJavaScriptSource();
checkDocLinks();
checkSpecHeadings();
checkLicence();
checkEnvDocs();
checkQuickStart();

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("check:repo ok");
