# Contributing to Kash

Kash is AGPL-3.0. By contributing you agree your work is licensed under the same terms.

## How work is done

Read [CLAUDE.md](CLAUDE.md); it applies to humans and agents.

- **Specs.** Every change belongs to a milestone in [`docs/specs`](docs/specs/README.md). The acceptance tests in the spec define done. If a spec is wrong, fix it in the same pull request.
- **ADRs.** A choice a future contributor would have to rediscover gets a numbered file in [`docs/adr`](docs/adr/0000-template.md). Accepted ADRs are superseded, never edited. [ADR-0001](docs/adr/0001-foundational-decisions.md) decisions are not reopened by a pull request; open an issue.
- **Devlog.** Each working session adds an entry in [`docs/devlog`](docs/devlog/0000-template.md): a summary of the prompts, decisions, and what the agent got wrong.

## Setup

```
nvm use            # Node 24
corepack enable
pnpm install
pnpm --filter @kash/web exec playwright install chromium
pnpm dev
```

## Before you open a pull request

```
pnpm check:repo && pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e
```

- One logical change per pull request. List the acceptance tests it satisfies.
- Conventional commits with the milestone as scope: `feat(m1): add transaction CRUD`.
- New endpoints need contract schemas and authz tests.

## Adding a CSV preset for your bank

Presets live in `packages/core/src/import/presets/` as one JSON file per bank: `id`, `name`, `institution` and a `mapping` (see `chase-card.json`). Add a fixture CSV with fake data in `presets/fixtures/`, import the file in `presets/index.ts`, and add a case to `mapping.test.ts`. A preset is recognised when the file's header matches its mapped columns.
