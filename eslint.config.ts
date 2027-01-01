import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import type { Linter, Rule } from "eslint";

/** One restricted-imports pattern entry. */
interface Pattern {
  group: string[];
  message: string;
}

const restrict = (patterns: Pattern[]): Linter.RulesRecord => ({
  "no-restricted-imports": ["error", { patterns }],
});

/**
 * Fails any file it is applied to. Used with a `files` glob so that a
 * `.js`/`.jsx`/`.mjs` file in a source directory is a lint error (M0-R-1).
 */
const noJsSource: Rule.RuleModule = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      forbidden: "Source files must be TypeScript (.ts/.tsx), not JavaScript.",
    },
  },
  create: context => ({
    Program(node) {
      context.report({ node, messageId: "forbidden" });
    },
  }),
};

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/.next/**",
      "**/node_modules/**",
      "**/.turbo/**",
      "**/next-env.d.ts",
      "apps/web/public/sw.js",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { ecmaVersion: 2022, globals: { ...globals.node } },
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },

  // `.js`, `.jsx`, `.mjs` source is forbidden. Config files at package roots are exempt
  // because the globs only cover source directories.
  {
    files: [
      "apps/*/src/**/*.{js,jsx,mjs,cjs}",
      "apps/*/app/**/*.{js,jsx,mjs,cjs}",
      "packages/*/src/**/*.{js,jsx,mjs,cjs}",
    ],
    plugins: { kash: { rules: { "no-js-source": noJsSource } } },
    rules: { "kash/no-js-source": "error" },
  },

  // Route handlers contain no data access: no Drizzle, no @kash/db. The composition root is src/server.
  {
    files: ["apps/web/src/app/**/*.{ts,tsx}"],
    ignores: ["**/*.test.ts"],
    rules: restrict([
      {
        group: ["drizzle-orm", "drizzle-orm/*", "@kash/db", "@kash/db/*", "pg"],
        message:
          "Route handlers must not query the database; call a service in @kash/core.",
      },
    ]),
  },

  // Dependency direction (CLAUDE.md): apps/* -> core -> db. contract depends on nothing internal.
  {
    files: ["packages/core/**/*.{ts,tsx}"],
    rules: restrict([
      {
        group: ["next", "next/*"],
        message: "packages/core must not import from next.",
      },
      {
        group: ["@kash/web", "@kash/mcp", "**/apps/**"],
        message: "packages/core must not import from apps/*.",
      },
    ]),
  },
  {
    files: ["packages/db/**/*.{ts,tsx}"],
    rules: restrict([
      {
        group: ["next", "next/*"],
        message: "packages/db must not import from next.",
      },
      {
        group: ["@kash/web", "@kash/mcp", "**/apps/**"],
        message: "packages/db must not import from apps/*.",
      },
      {
        group: ["@kash/core"],
        message: "packages/db must not import from packages/core.",
      },
    ]),
  },
  {
    files: ["packages/contract/**/*.{ts,tsx}"],
    rules: restrict([
      {
        group: ["@kash/*"],
        message: "packages/contract must not import internal packages.",
      },
    ]),
  },
);
