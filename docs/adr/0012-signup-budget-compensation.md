# ADR-0012: Signup budget creation is compensated, not transactional

- **Status:** Accepted
- **Date:** 2026-11-14
- **Milestone:** M1 (audit follow-up)

## Context

[M1-API-1](../specs/M1/SPEC.md) asked for the user, the default budget and the owner membership to be created together. [ADR-0007](0007-m1-implementation-choices.md) recorded that this is not possible with Better Auth's `user.create.after` hook and relied on `GET /me` creating a missing budget. Reading Better Auth 1.7.25 (`db/with-hooks`) confirms why: `create.after` hooks are queued with `queueAfterTransactionHook`, so they run after the user insert has committed. Hooks also get no handle on the transaction.

## Decision

Keep creating the budget in `user.create.after`. If that fails, delete the just-created user (cascading its sessions and accounts) and rethrow, so the signup request fails and no account exists without a budget. `GET /me` still creates a budget for a user who has none, as a second line of defence (for example a crash between the two steps).

## Alternatives considered

- Enabling `transaction: true` on the Drizzle adapter and creating the budget in `create.before`: the user id is not final there and the hook has no transaction handle.
- Creating the budget on first `GET /me` only: works, but leaves a window where an account exists without a budget.

## Consequences

The visible invariant (a successful or failed signup leaves no budget-less account) now has a test (`apps/web/test/signup-mode.test.ts`, which fails without the compensation). A hard crash between the two steps can still leave a budget-less user; `GET /me` heals it. Revisit if Better Auth exposes the transaction to hooks.
