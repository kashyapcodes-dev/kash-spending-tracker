# ADR-0006: M0 tooling choices

- **Status:** Accepted
- **Date:** 2026-11-14
- **Milestone:** M0

## Context

[ADR-0001](0001-foundational-decisions.md) fixes the monorepo, Next.js, Vitest and Playwright. [M0](../specs/M0/SPEC.md) leaves the remaining tooling choices to implementation time. The first scaffold left versions drifting (one package silently resolved TypeScript 7 while the rest used 5.8) and configuration copied between packages.

## Decision

- **Package manager and tasks:** pnpm 10 workspaces, Turborepo. Node 24 (`.nvmrc`, `engines`, CI).
- **One version per tool:** shared tool versions (`typescript`, `vitest`, `eslint`, `prettier`, `zod`, `@types/node`) live in the pnpm `catalog` in `pnpm-workspace.yaml`. Packages reference them as `catalog:`.
- **TypeScript:** 5.8, `strict` and `noUncheckedIndexedAccess`, from `packages/config/tsconfig.base.json`. Packages extend it by relative path. Workspace packages export TypeScript source (`exports` points at `src/index.ts`); there is no build step for libraries.
- **ESLint:** one flat config at the repo root, non-type-checked `typescript-eslint` recommended rules. `next lint` is not used (deprecated in Next 15.5). Boundary rules use core `no-restricted-imports`. The `.js`/`.jsx` ban is a small local rule applied by `files` glob to source directories only.
- **Prettier:** one root run, wired into Turborepo as the root tasks `//#prettier:check` and `//#prettier:write`.
- **Vitest:** one config per package, spreading `baseTestConfig` from `@kash/config/vitest.base`. `packages/contract` is the exception and inlines its config, because it must not import internal packages.
- **Web:** Next.js 15 App Router, Tailwind CSS 4 (CSS-first config), shadcn/ui conventions (`components.json`, `cn`, class-variance-authority, Radix Slot). The one component, `Button`, is added by hand in shadcn's shape.
- **Playwright:** lives in `apps/web/e2e`, Chromium only, serves the production build on port 3100. `test:e2e` depends on `build` in Turborepo.
- **Repository checks:** `pnpm check:repo` runs `tools/check-repo.ts` through `tsx`.

## Alternatives considered

- **`@tsconfig/node20` as the base:** pulls in Node 20 targets we do not use. Rejected for a ten-line own base.
- **Type-aware ESLint (`projectService`):** slower and needs per-package setup; revisit when there is domain code worth the checks.
- **Root-level Vitest workspace instead of per-package configs:** hides which package owns which test and fights Turborepo caching.
- **TypeScript 7:** was installed by accident through an unpinned `*` range and broke `baseUrl`; Next 15 tooling targets 5.x. Revisit deliberately.

## Consequences

Adding a package means copying one `package.json`, one `tsconfig.json` and one `vitest.config.ts`. Upgrading a shared tool is a one-line catalog change. Libraries that need a build (none yet) would need `tsup` or similar and a new ADR.
