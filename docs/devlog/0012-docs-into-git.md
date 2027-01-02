# Devlog 0012: specs, ADRs and devlog into git

- **Date:** 2027-01-01
- **Milestone:** M0 (documentation, issue 19)
- **Agent and model:** Claude Code, Claude Sonnet 5.6
- **Episode:** not yet published

## Goal of the session

Make `CLAUDE.md` true from a fresh clone: track `docs/specs`, `docs/adr` and `docs/devlog`.

## Prompts

The owner's messages to the coordinating session, as relayed to the agent:

1. > I merged it. Go ahead and close 18 and continue working on the rest with the refinery
2. > go ahead keep going autonomously
3. > push it yourself you can work autonomously here

## What happened

1. Planning (issue 19): three options were put to the owner (commit all docs, keep the devlog local, keep all docs local). The chosen one was to commit all three folders.
2. The files existed only on the owner's machine. They were committed to a `docs-import` branch and pushed, then checked out from it into the task branch.
3. Read every devlog entry and scanned `docs/` for keys, passwords, access URLs, bank data, emails and other personal details. Nothing found that blocks publishing.
4. Removed the `docs/*` ignore rule, ran Prettier over `docs/`, reworded the local env file sentence in `CLAUDE.md` and corrected a comment in `tools/check-repo.ts`.

## Decisions

[ADR-0017](../adr/0017-docs-are-tracked.md) records that specs, ADRs and devlog are tracked and public, reversing PR #1. The import includes the M9 to M11 documents.

## Agent mistakes and corrections

- Two links pointed to a Chrome e2e runbook under `docs/testing/`, which was never imported. Caught by `pnpm check:repo`; the links became plain text saying the runbook is not in the repository.

## Verification

`pnpm check:repo`, `pnpm format:check` and the repository's `.sr-checks` on the task branch. CI on the pull request had not run when this was written.

## Next

- M11 code is not on `main`. The M11 spec status ("core, API and unit tests done"), devlog 0010 and ADR-0016 describe work that is not in this repository yet.
- The Chrome e2e runbook cited by devlog 0009 and the M11 spec needs to be committed or replaced.
- `README.md` still says only M0 to M2 are implemented (out of scope here).
