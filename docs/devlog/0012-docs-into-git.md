# Devlog 0012: specs, ADRs and devlog into git

- **Date:** 2027-01-01
- **Milestone:** M0 (documentation, issue 19)
- **Agent and model:** Claude Code, Claude Sonnet 5.6
- **Episode:** not yet published

## Goal of the session

Make `CLAUDE.md` true from a fresh clone: track `docs/specs`, `docs/adr` and `docs/devlog`.

## Prompts

The owner's messages to the coordinating session, summarised from what was relayed to the agent:

1. After a merge, the owner asked for issue 18 to be closed and for the refinery to carry on with the remaining work.
2. The owner asked for the work to continue without further check-ins.
3. The owner let the agent do the push itself.
4. Later, the owner asked that the public repository not quote them.

## What happened

1. Planning (issue 19): three options were put to the owner (commit all docs, keep the devlog local, keep all docs local). The chosen one was to commit all three folders.
2. The files existed only on the owner's machine. They were committed to a `docs-import` branch and pushed, then checked out from it into the task branch.
3. Read every devlog entry and scanned `docs/` for keys, passwords, access URLs, bank data, emails and other personal details. Nothing found that blocks publishing.
4. Removed the `docs/*` ignore rule, ran Prettier over `docs/`, reworded the local env file sentence in `CLAUDE.md` and corrected a comment in `tools/check-repo.ts`.
5. Replaced the quoted prompts in the devlog with summaries, and changed the template, `CLAUDE.md`, `README.md` and `CONTRIBUTING.md` to ask for summaries (task 19-B1).

## Decisions

[ADR-0017](../adr/0017-docs-are-tracked.md) records that specs, ADRs and devlog are tracked and public, reversing PR #1. The import includes the M9 to M11 documents.

## Agent mistakes and corrections

- Two links pointed to a Chrome e2e runbook under `docs/testing/`, which was never imported. Caught by `pnpm check:repo`; the links became plain text saying the runbook is not in the repository.
- Devlog entries, this one included, reproduced the owner's prompts word for word because the template asked for that, and the publication review did not question it. The owner raised it.
- The reviewer's first CI run on the final branch failed in two places outside this diff: the M5-E-3 end-to-end test (likely a race between the page opening and the sync worker) and an emulator crash in the arm64 Docker build. Rerunning the failed jobs passed. The race is not fixed.

## Verification

`pnpm check:repo`, `pnpm format:check` and the repository's `.sr-checks` on the task branch. Review and QA passed on the milestone branch, with all eight acceptance criteria verified from a fresh clone. CI was green on that head after the reruns. QA did not rerun the database or end-to-end tests locally and relied on CI for them.

Review also left minor points open: stale names in `tools/check-repo.ts`, duplicate ADR 0012 and devlog 0006 numbers, and a stale sentence about account limits in ADR-0013.

## Next

- M11 code is not on `main`. The M11 spec status ("core, API and unit tests done"), devlog 0010 and ADR-0016 describe work that is not in this repository yet.
- The Chrome e2e runbook cited by devlog 0009 and the M11 spec needs to be committed or replaced.
- `README.md` still says only M0 to M2 are implemented (out of scope here).
