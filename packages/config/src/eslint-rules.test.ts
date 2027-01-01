import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const eslint = new ESLint({ cwd: root });

async function lint(filePath: string, code: string) {
  const [result] = await eslint.lintText(code, {
    filePath: `${root}${filePath}`,
  });
  return result?.messages ?? [];
}

describe("M0-CI-2 import-boundary rules", () => {
  it("rejects next in packages/core", async () => {
    const messages = await lint(
      "packages/core/src/x.ts",
      `import { NextResponse } from "next/server";\nexport const a = NextResponse;\n`,
    );
    expect(
      messages.some(
        m =>
          m.ruleId === "no-restricted-imports" &&
          m.message.includes("packages/core must not import from next."),
      ),
    ).toBe(true);
  });

  it("rejects apps/* in packages/core", async () => {
    const messages = await lint(
      "packages/core/src/x.ts",
      `import { a } from "@kash/web";\nexport const b = a;\n`,
    );
    expect(
      messages.some(
        m =>
          m.ruleId === "no-restricted-imports" &&
          m.message.includes("packages/core must not import from apps/*."),
      ),
    ).toBe(true);
  });

  it("rejects internal packages in packages/contract", async () => {
    const messages = await lint(
      "packages/contract/src/x.ts",
      `import { a } from "@kash/core";\nexport const b = a;\n`,
    );
    expect(
      messages.some(
        m =>
          m.ruleId === "no-restricted-imports" &&
          m.message.includes(
            "packages/contract must not import internal packages.",
          ),
      ),
    ).toBe(true);
  });

  it("rejects core in packages/db", async () => {
    const messages = await lint(
      "packages/db/src/x.ts",
      `import { a } from "@kash/core";\nexport const b = a;\n`,
    );
    expect(
      messages.some(
        m =>
          m.ruleId === "no-restricted-imports" &&
          m.message.includes("packages/db must not import from packages/core."),
      ),
    ).toBe(true);
  });

  it("allows a clean file in packages/core", async () => {
    expect(
      await lint("packages/core/src/x.ts", `export const a = 1;\n`),
    ).toEqual([]);
  });

  it("allows core to import db", async () => {
    expect(
      await lint(
        "packages/core/src/x.ts",
        `import { a } from "@kash/db";\nexport const b = a;\n`,
      ),
    ).toEqual([]);
  });
});

describe("M0-R-1 no JavaScript source", () => {
  it("rejects a .js file under packages/*/src", async () => {
    const messages = await lint(
      "packages/core/src/x.js",
      `export const a = 1;\n`,
    );
    expect(messages.map(m => m.ruleId)).toContain("kash/no-js-source");
  });

  it("rejects a .jsx file under apps/web/src", async () => {
    const messages = await lint("apps/web/src/x.jsx", `export const a = 1;\n`);
    expect(messages.map(m => m.ruleId)).toContain("kash/no-js-source");
  });
});

describe("route handlers contain no data access", () => {
  it("rejects drizzle-orm and @kash/db under apps/web/src/app", async () => {
    for (const mod of ["drizzle-orm", "@kash/db"]) {
      const messages = await lint(
        "apps/web/src/app/api/v1/x/route.ts",
        `import { a } from "${mod}";\nexport const b = a;\n`,
      );
      expect(
        messages.some(m =>
          m.message.includes("Route handlers must not query the database"),
        ),
      ).toBe(true);
    }
  });

  it("allows them in the composition root", async () => {
    expect(
      await lint(
        "apps/web/src/server/x.ts",
        `import { createDb } from "@kash/db";\nexport const b = createDb;\n`,
      ),
    ).toEqual([]);
  });
});
