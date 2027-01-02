# Devlog 0007: M9 spec security review

- **Date:** 2026-11-16
- **Milestone:** M9
- **Agent and model:** Claude Code, Sonnet 5.5
- **Episode:** n/a

## Goal of the session

Find and close security gaps in the M9 spec itself, before any M9 code is written.

## Prompts

- The owner asked for the M9 spec to be revised so that its security gaps were closed.

## What happened

Read the spec against the threat model it claims to cover. Patched the spec only; no code changed.

## Decisions

- Spec gaps closed: SimpleFIN access URL userinfo contradiction, Plaid body-hash and `alg` pinning, CSRF (new scope 6b), `safeNext` control characters, CSP `style-src` and other directives, default privileges for `kash_app`, lockout keyed by hashed email, hashed PATs, default to hashing session tokens, email-change verification.
- Added tests M9-U-18 to M9-U-23.

## Agent mistakes and corrections

- The request was ambiguous (fix the spec vs implement M9). Interpreted as fixing the spec; not confirmed with the owner.
- Also fixed the contradictory "Not started. Complete." status line.

## Verification

`pnpm check:repo` and prettier pass on the two files. Implementation untouched; no code tests run.

## Implementation (same day, branch `feat/m9-security`)

Prompts, summarised: a go-ahead to implement, then a request to trim the working context down to unfinished items and keep going until M9 was as complete as the agent could make it.

### Finding to test map (M9-M-3)

| Finding              | Closed by                                                             | Tests                                     |
| -------------------- | --------------------------------------------------------------------- | ----------------------------------------- |
| F1 SSRF              | `packages/integrations/src/net`, SimpleFIN allowlist and host binding | M9-U-1 to U-4, U-18                       |
| F2 client IP, limits | `TRUSTED_PROXY`, `clientIp`, per-account lockout, per-endpoint limits | M9-U-5, U-6, API-4                        |
| F3 verification      | `REQUIRE_EMAIL_VERIFICATION`, gate in the handler, `/verify-email`    | M9-U-7, AZ-4, E-2                         |
| F4 headers           | nonce CSP in middleware, static headers, `no-store`                   | M9-API-1, API-2, E-4                      |
| F5 credentials       | revoke on reset and change, sign out everywhere, one-hour reset links | M9-U-8, AZ-1, AZ-3, AZ-6, API-3, E-3, E-5 |
| F6 Plaid webhook     | `kid` check, bounded key store, body hash, limits                     | M9-U-9, U-19                              |
| F7 sizes             | byte-counting reads, contract maxima, widget batch cost               | M9-U-10, U-11                             |
| F8, F10 logs, errors | scrubbing, fixed stored reasons, reset links off by default           | M9-U-14, U-15                             |
| F9 redirects         | `safeNext`                                                            | M9-U-13, U-20                             |
| F11 database         | roles, composite foreign keys, backup modes                           | M9-D-1 to D-5, AZ-5                       |
| F12 tokens, members  | expiry, cap, unique names, emails owner-only                          | M9-U-16, AZ-2                             |
| F13 service worker   | 24 h expiry, sign-out detection                                       | M9-U-17                                   |
| (added) CSRF         | origin evidence for cookie writes                                     | M9-U-22                                   |

`pnpm test:security` runs them together (and the meta-tests M9-U-11, U-12); CI runs it and a non-blocking `pnpm audit`.

### Not verified or not done

- `M9-M-1` (real reverse proxy) and `M9-M-2` (SimpleFIN Bridge sandbox) are manual and were not run.
- Better Auth's own rate-limit storage stays in memory (keyed by our computed IP); the spec's "custom storage" was not built. A per-account lockout in Postgres covers the grinding case.
- `docker/.env.example` could not be edited (deny rule). `pnpm check:repo` reports `TRUSTED_PROXY`, `SIMPLEFIN_ALLOWED_HOSTS`, `KASH_LOG_RESET_LINKS` and `REQUIRE_EMAIL_VERIFICATION` as missing there until the owner adds them.
- Email change is not enabled in Better Auth here, so the "verify the new address" line is vacuous today.
- Bearer tokens of an unverified account are not gated (they can only have been created before the flag was turned on).
- Chrome does not surface the frame-ancestors violation to the embedder's console under automation, so M9-E-4 asserts the blocked frame and the headers.
- Session tokens are stored raw by Better Auth (ADR-0014).

### Agent mistakes (implementation)

- Wrote fixes and tests together for `safeNext` and the guarded fetch; did not first watch them fail on the old code, as the spec demands. Later pieces were also written test-and-code together.
- First commit swept in 359 files the owner had already staged. Caught from `git show --stat`; undone with a soft reset and recommitted by explicit path.
- Several macOS `sed -i` one-liners failed, and a chained `&&` skipped writing a test file; noticed only because the test count did not rise.
- The CSRF tightening broke 46 existing tests, then 2 e2e tests; fixed by limiting the rule to cookie-bearing requests and updating the clients that simulate a browser or a proxy.
- The spec review claimed Plaid `alg` pinning and the body hash were missing; the code already had both.
- A first typecheck was run from the wrong directory and missed a real type error (`groupBy` on targets queries).
- The widget cost test first passed for the wrong reason (a schema 422, not the cost cap); caught by asserting the error message.
- The reset-link wording change broke the password-reset e2e on instances that deliver through the test mail file; the notice now follows delivery mode.
- The container suite found that pg-boss could not start as `kash_jobs`: `CREATE SCHEMA IF NOT EXISTS` needs database-level `CREATE` even when the schema exists. Fixed with `createSchema: false` for a dedicated jobs role. Unit tests could not have caught it.
- A first draft of the lockout and verification tests assumed a correct password would pass during lockout and that the old session cookie survives a password change; Better Auth issues a fresh cookie, and the tests were corrected.
