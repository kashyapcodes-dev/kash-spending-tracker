# ADR-0017: Specs, ADRs and devlog are tracked

- **Status:** Accepted
- **Date:** 2027-01-01
- **Milestone:** M0

## Context

`CLAUDE.md` tells every agent to work from `docs/specs/` and `docs/adr/` and to record sessions in `docs/devlog/`, and `README.md` and `CONTRIBUTING.md` link to them. [PR #1](https://github.com/kashyapcodes-dev/kash-spending-tracker/pull/1) ignored all of `docs/` except `self-hosting.md`, so a fresh clone had none of them. The repository is public, so committing a file publishes it.

## Decision

Reverse PR #1 ([issue #19](https://github.com/kashyapcodes-dev/kash-spending-tracker/issues/19), option A, chosen by the owner).

- `docs/specs/`, `docs/adr/` and `docs/devlog/` are committed and public.
- `docs/` is not git-ignored, so a new document is tracked by default.
- Review documents for keys, passwords, bank data and personal details **before pushing**. Pushing any branch publishes it.

## Alternatives considered

- **Commit specs and ADRs, keep the devlog local.** Notes written in a cloud session to an ignored folder are lost, and the devlog rule and links would have to go.
- **Keep all docs local and point `CLAUDE.md` at GitHub issues.** Agents would lose the specs and the ADRs the code cites.
- **Un-ignore only those three folders.** A fourth folder would silently be left out of clones again.

## Consequences

- A fresh clone has the documents `CLAUDE.md` names, and `pnpm check:repo` checks their links and spec headings.
- Publication cannot be undone. A leaked secret must be rotated; deleting the file is not enough.
- Private notes belong outside `docs/`.
- `pnpm check:repo` does not check that a referenced document is tracked.
