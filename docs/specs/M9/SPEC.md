# M9: Security hardening

- **Status:** Implemented; the spec was revised twice (a self-review before coding, and the notes below after). See devlog 0007. Findings come from a static security audit of the codebase after M7; nothing in it was exploited, so each fix starts with a failing test that demonstrates the hole.
- **Depends on:** M1, M2, M4, M5, M7
- **ADRs:** [0001](../../adr/0001-foundational-decisions.md), [0004](../../adr/0004-background-jobs.md), [0005](../../adr/0005-encryption-at-rest.md), [0009](../../adr/0009-m4-sharing-and-pwa-choices.md). New ADRs: trusted proxy and client IP (ADR-0013), database roles and composite foreign keys (ADR-0014).

## Goal

Every finding of the post-M7 audit is closed, and the closure is held in place by tests. The authorization model (membership and role checked in `packages/core` before any data access) was found sound and is not redesigned here: no IDOR was found. What changes is the edges around it: outbound requests to user-supplied URLs, client identity behind a proxy, session and token lifetime, browser-side headers, request size, the pre-authentication webhook, and database least privilege. M9 comes before M8 and takes over the parts of M8 that are security baseline rather than hosting (security headers, the rate limiter, opt-in email verification).

## Scope

Finding numbers refer to the audit report; severity in brackets.

1. **SSRF in bank linking [High, F1].** Outbound requests built from user input go through one guarded fetch in `packages/integrations`:
   - SimpleFIN setup tokens decode to a claim URL. The claim URL host must be on an allowlist (default `beta-bridge.simplefin.org`, extendable by `SIMPLEFIN_ALLOWED_HOSTS`), scheme `https`, no userinfo, default port only.
   - The returned access URL must have the same scheme, host and port as the claim URL, and is rejected otherwise. Unlike the claim URL, a SimpleFIN access URL carries `user:pass` userinfo by design: it is accepted only there, split into an `Authorization: Basic` header before the request, and the userinfo is never logged, stored in `lastError`, or sent to the client (it is stored only encrypted per ADR-0005).
   - The guarded fetch sets `redirect: "error"`, a 10 s timeout and a 2 MB response cap, resolves the host itself and refuses loopback, link-local, private, CGNAT and metadata addresses (IPv4 and IPv6), and connects to the address it checked (no second resolution).
   - `lastError` and provider error messages never include response bodies or status text from a user-supplied host.
2. **Client identity and rate limits [Medium, F2].**
   - New `TRUSTED_PROXY` setting: `none` (default), `loopback`, or a CIDR list. `X-Forwarded-For` and `X-Real-IP` are read only when the direct peer is trusted; otherwise the socket address is used. For `X-Forwarded-For`, take the right-most entry not inside the trusted set.
   - One limiter module serves Better Auth (custom storage and IP source) and `/api/v1`, so both use the same client IP.
   - Add a per-account limit on sign-in failures (email-keyed, with exponential lockout of at most 15 minutes) in addition to per-IP, so a rotating IP cannot grind one password. The key is a hash of the normalised (trimmed, lower-cased) email and is tracked for unknown emails too, so lockout and its message do not reveal whether an account exists. Accepted trade-off: an attacker can lock a known email out for up to 15 minutes; the per-IP limit bounds how many accounts one source can lock, and the lockout never extends past the cap.
   - Add limits for token creation, CSV analyze, preview and stage, widget queries, chat messages and bank link calls. The in-memory limitation (per process) stays documented from ADR-0009.
3. **Email verification, opt-in [Medium, F3].** `REQUIRE_EMAIL_VERIFICATION` (default `false`, and refused unless SMTP is configured). When on: sign-up sends a verification email; an unverified user can sign in but every `/api/v1` route except `me`, resend-verification and sign-out returns `403` with code `email_unverified`; accepting an invite requires a verified address. With `SIGNUP_MODE=closed`, the "address has a pending invite" exception still lets that address create an account (it has to, to get to verification), but the account is unverified, and accepting an invite needs a verified address. Typing someone else's invited address therefore buys nothing: the invite cannot be accepted without owning the mailbox. (Revised during implementation; the first draft said signup itself waits for verification, which is circular.) `signOutEverywhere` is also allowed while unverified. M8 makes this mandatory when hosted.
4. **Security headers [Medium, F4].** Set in `next.config.ts` and `middleware.ts` on every response, both modes:
   - `Content-Security-Policy` with a per-request nonce (`default-src 'self'`, `script-src 'self' 'nonce-…'` with no `unsafe-eval` in production, `style-src 'self' 'unsafe-inline'` because React inline styles and recharts need it (recorded as an accepted trade-off in ADR-0013; scripts are the XSS vector that matters), `img-src 'self' data:`, `font-src 'self'`, `manifest-src 'self'`, `worker-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, `form-action 'self'`, `connect-src 'self'`). Pages that carry a nonce render dynamically; the spec accepts that cost. Dev mode may relax `script-src` for HMR only.
   - `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` denying camera, microphone and geolocation (quick-add keeps what it needs), and `Strict-Transport-Security` when `APP_URL` is `https`.
   - `Cache-Control: no-store` on `/api/v1` responses and `/api/auth` responses.
5. **Credential lifecycle [Medium, F5].**
   - Password reset and password change revoke all other sessions (`revokeSessionsOnPasswordReset`, and revoke-others on change) and revoke every personal access token of that user.
   - New "Sign out everywhere" action.
   - Reset links expire in one hour and are single use (confirm Better Auth's behaviour in its current documentation; wrap it if it falls short).
   - Session cookie flags verified by test: `HttpOnly`, `Secure` when `APP_URL` is https, `SameSite=Lax`.
   - Personal access tokens are stored only as a hash (verify; migrate if plaintext) and shown once at creation.
   - Changing the account email requires verifying the new address first when `REQUIRE_EMAIL_VERIFICATION` is on, and revokes other sessions.
6. **Plaid webhook [Medium, F6].**
   - Verify the JWT header and claims before any outbound call: pin `alg` to `ES256` (reject `none`, `HS*` and anything else), reject `kid` values that do not match `^[A-Za-z0-9_-]{1,64}$`.
   - After signature verification, compare the SHA-256 of the raw body bytes with the token's `request_body_sha256` claim using a constant-time comparison; a mismatch is rejected before the body is parsed or acted on. Without this a valid token can be replayed with a forged body.
   - The key cache is bounded (at most 16 entries), entries expire after 24 h, and failed lookups are not cached as keys. Failed lookups are negatively cached for 60 s. Outbound lookups are limited to 10 per minute.
   - Reject `iat` more than 60 s in the future, and verify the key's own expiry if present.
   - Body limit 64 KB, read as bytes before JSON parsing; unrecognised content types are refused.
     6b. **Cross-site request forgery [Medium, added in review].** `SameSite=Lax` is not the only guard. Every state-changing (`POST`, `PUT`, `PATCH`, `DELETE`) `/api/v1` and `/api/auth` request authenticated by the session cookie must carry an `Origin` (or, failing that, `Sec-Fetch-Site: same-origin`) matching `APP_URL`; otherwise `403 csrf_rejected`. Requests authenticated by a bearer token are exempt (no ambient credentials). Better Auth's own origin check is confirmed in its current documentation and wrapped if it falls short. Same-site sibling domains are not trusted.
7. **Request size limits [Medium, F7].**
   - `/api/v1` JSON bodies are capped at 1 MB (the CSV routes at 5 MB plus form overhead), enforced by reading the stream with a counter and aborting, not by trusting `Content-Length`. Over the cap returns `413 payload_too_large`.
   - Contract schemas get explicit maximums on every string and array that lacked one (found by a meta-test over `packages/contract`).
   - Widget query batches are capped by total estimated cost as well as count.
8. **Logs, errors and reset links [Low, F8, F10].**
   - With no SMTP, the password-reset link is no longer written to the log by default. `KASH_LOG_RESET_LINKS=true` restores it, documented as self-host-only and off in `.env.example`. The forgot-password page tells the user the instance administrator must supply the link.
   - `proposal.result.reason` and `lastError` store a short code and a fixed message, never `e.message`. Raw errors go to the server log with secrets scrubbed.
9. **Redirect safety [Low, F9].** `safeNext` accepts only paths matching `^/(?![/\\])[^\\\x00-\x1f\x7f]*$` (no backslash and no control character anywhere, because browsers strip tabs and newlines, so `/<TAB>/evil.com` becomes `//evil.com`), and the same helper guards `redirectTo` for reset flows. A unit test covers `//`, `/\`, `/%5c`, tabs, newlines and absolute URLs.
10. **Database least privilege and integrity [Low, F11].**
    - Three roles. `kash_migrator` owns the schema and runs migrations (`DATABASE_MIGRATION_URL`, falls back to `DATABASE_URL` in simple setups with a warning). `kash_app` has only `SELECT, INSERT, UPDATE, DELETE` on tables and `USAGE` on sequences, no `CREATE`, not a superuser, and cannot `TRUNCATE` or alter. `kash_jobs` is pg-boss, confined to its own `pgboss` schema (`DATABASE_JOBS_URL`); with a dedicated jobs role pg-boss is told not to create the schema (`createSchema: false`), because `CREATE SCHEMA IF NOT EXISTS` needs `CREATE` on the database even when the schema exists.
    - `ALTER DEFAULT PRIVILEGES FOR ROLE kash_migrator` grants the same rights on future tables and sequences to `kash_app`, so later migrations do not silently break the app or tempt operators to widen the role.
    - Compose creates the roles on first start (`docker/initdb/01-roles.sh`) and the entrypoint runs migrations as the migrator. Existing installs create the roles by hand (`docs/self-hosting.md`); they keep working meanwhile, with a warning.
    - Composite foreign keys so cross-budget references are impossible at the database level, not only in services: `(budget_id, id)` unique on `categories`, `transactions`, `bank_accounts`, `import_batches`, `ai_conversations`; references from `transactions.category_id`, `transactions.bank_account_id`, `staged_transactions` (`suggested_category_id`, `duplicate_of`, `transaction_id`, `bank_account_id`, `batch_id`), `category_targets.category_id`, `agent_proposals.conversation_id` become `(budget_id, x_id)` with `ON DELETE SET NULL (x_id)` where they were `SET NULL` (Postgres 15+; the Drizzle schema cannot express the column list, so these go in a hand-written migration checked by a schema test).
    - `docker/backup.sh` writes dumps with mode `600` in a `700` directory and documents encrypting them.
    - Session token storage: verified that Better Auth 1.7 stores the raw token and has no supported digest hook. Decision recorded in ADR-0014: accept and document, with compensating controls, and revisit if Better Auth adds hashed storage.
11. **Token and member hygiene [Low, F12].**
    - `expiresAt` on personal access tokens must be in the future and at most one year out; default 90 days if omitted (a never-expiring token needs an explicit `expiresAt: null` and shows a warning in the UI).
    - Members list: viewers and editors see names and roles; emails are returned only to owners (and to a member for themselves).
    - Token names are unique per user, and a user has at most 20 active tokens.
12. **Service worker cache [Low, F13].** Cached API responses carry a stored-at time and are discarded after 24 h and when the session cookie is gone (the worker checks `/api/v1/me` freshness when it can reach the network). Sign-out and "sign out everywhere" clear caches, as in M4.
13. **Security regression harness.** A `pnpm test:security` target groups the tests below, runs in CI, and a meta-test fails if a new outbound `fetch` appears outside the guarded fetch or if a contract string or array has no maximum.

## Non-scope

- No redesign of authorization, roles or the service layer.
- No new auth methods (OAuth, passkeys, 2FA). Listed in the roadmap.
- No Web Application Firewall, CAPTCHA, or distributed rate limiting (a multi-replica limiter is M8's Postgres-backed limiter).
- No dependency vulnerability scanning beyond wiring `pnpm audit` and Dependabot into CI as a non-blocking report.
- No penetration test. The manual checks below are a checklist, not an engagement.
- Hosted-only controls (terms, export, deletion, operator view) stay in M8.

## Data model changes

Migration `0005_security_hardening.sql` (hand-written parts marked):

- `user`: none beyond what Better Auth needs for `emailVerified` (already present); confirm in the generated schema.
- New `auth_throttle` (`key text primary key` holding a hash of the normalised email, never the address; `failures int`, `locked_until timestamptz`, `updated_at`): per-account sign-in failure counter. Rows older than a day are removed by the existing hourly job.
- `api_tokens`: `expires_at` stays nullable; a check constraint `expires_at is null or expires_at > created_at`.
- Composite unique constraints and composite foreign keys listed in Scope 10 (hand-written).
- Roles and grants for `kash_app` (hand-written, idempotent, skipped when the connecting user cannot create roles so managed-database users can apply them manually; documented in `docs/self-hosting.md`).

## API endpoints

No new resource endpoints beyond two auth-adjacent ones. Behaviour changes apply to existing endpoints as described in Scope.

| Method | Path                                                        | Purpose                                                        | Authz rule                                                                                                       |
| ------ | ----------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/me/sessions/revoke`                                | Sign out every other session and revoke personal access tokens | Authenticated, browser session only (tokens get `403`); acts only on the caller's own sessions                   |
| POST   | `/api/v1/me/verification/send`                              | Resend the verification email                                  | Authenticated, browser session only; rate limited to 3 per hour per user; always `204` (no account enumeration)  |
| GET    | `/api/v1/budgets/{budgetId}/members`                        | Changed: emails only for owners                                | Member of the budget; viewer or above (existing). Non-member `404`                                               |
| POST   | `/api/v1/me/tokens`                                         | Changed: `expiresAt` validated and defaulted                   | Authenticated, browser session only                                                                              |
| POST   | `/api/v1/budgets/{budgetId}/bank-connections/link/complete` | Changed: guarded outbound fetch                                | Owner of the budget; non-member `404`, lower role `403`                                                          |
| POST   | `/api/v1/webhooks/plaid`                                    | Changed: bounded key cache, pre-fetch checks                   | Public by design: authenticated by Plaid's signature; returns `404` unless `PLAID_WEBHOOKS=true`; limited per IP |

Both new endpoints go in `packages/contract` first, and in the authz table (`M1-AZ` meta-test) where they take a budget ID (neither does).

## UI

- **Settings → Security:** "Sign out everywhere", list of personal access tokens with expiry and a warning for tokens with none, and the verification status with a resend button when `REQUIRE_EMAIL_VERIFICATION` is on.
- **Verification gate:** when unverified and required, a full-page notice with the resend button and sign-out; nothing else loads.
- **Forgot password:** when SMTP is not configured, the page says reset links are not available and to ask the instance administrator (and, only if `KASH_LOG_RESET_LINKS` is on, that the link is in the server log).
- **Members:** non-owners see names and roles without emails.
- **Token creation:** expiry field defaults to 90 days; choosing "never" asks for confirmation.
- **Rate limit and lockout messages:** a clear "too many attempts, try again in N minutes" with `retry-after`.

## Acceptance tests

CI runs the whole existing suite plus the new tests, in `pnpm test:security` as well. Every test starts life failing against the pre-M9 code.

### Authz

- `M9-AZ-1` `/api/v1/me/sessions/revoke` and `/api/v1/me/verification/send` return `401` with no session and `403` with a personal access token.
- `M9-AZ-2` A viewer and an editor calling the members list receive no `email` field for other members; an owner does; every member sees their own email.
- `M9-AZ-3` After "sign out everywhere", the caller's previous sessions and all their tokens return `401`; another user's sessions and tokens are unaffected.
- `M9-AZ-4` With `REQUIRE_EMAIL_VERIFICATION=true`, an unverified user gets `403 email_unverified` on every endpoint in the generated authz table except the allowed three, and a non-member still gets `404` (membership is not leaked by the verification gate).
- `M9-AZ-5` The existing authz matrix (`M1-AZ-1` to `M1-AZ-7` and later additions) passes unchanged under the composite foreign keys and under the `kash_app` role.
- `M9-AZ-6` A token whose `expiresAt` has passed, or that was revoked by a password reset, is rejected on every route.

### Unit and integration (Vitest)

- `M9-U-1` Guarded fetch refuses: `http://`, userinfo, non-default ports, `localhost`, `127.0.0.1`, `[::1]`, `169.254.169.254`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, IPv4-mapped IPv6 forms, decimal and hex IP spellings, and a hostname that resolves to a private address.
- `M9-U-2` Guarded fetch does not follow a redirect to an allowed or disallowed host, and does not re-resolve a hostname between check and connect (fake resolver returns a public address first and a private address second).
- `M9-U-3` SimpleFIN `completeLink` with a setup token pointing at a local test server: the server receives zero requests; a token pointing at the allowed host (fake) succeeds; an access URL on a different host than the claim URL is rejected.
- `M9-U-4` Provider errors and `bank_connections.last_error` for a non-allowlisted host contain no response body or status text.
- `M9-U-5` Client IP: with `TRUSTED_PROXY=none`, a spoofed `X-Forwarded-For` does not change the key; with a trusted peer, the right-most untrusted entry is used; two requests with different spoofed values from one peer share one bucket.
- `M9-U-6` Sign-in lockout: 5 failures for one email from 5 different IPs lock that email for the window; a correct password during lockout is also refused; an unrelated email is unaffected; the lock decays.
- `M9-U-7` Verification: with the flag off nothing changes; with it on, sign-up sends one mail (test mail file), the link verifies, an unverified invite accept is refused, and the closed-signup invite exception requires a verified address.
- `M9-U-8` Password reset revokes other sessions and all tokens for that user; the reset link works once and fails after an hour.
- `M9-U-9` Plaid webhook: a token with an unusual `kid` makes zero outbound calls; 1,000 distinct `kid` values leave the cache at 16 entries and cause at most 10 outbound calls in a minute; `iat` in the future is rejected; a 65 KB body is rejected before parsing.
- `M9-U-10` Body limits: a 2 MB JSON body returns `413` without being fully buffered (assert on bytes read by a counting stream); a chunked body with a lying `Content-Length` is cut off at the cap; a CSV of 5 MB plus one byte returns `413`.
- `M9-U-11` Meta-test: every string and array in `packages/contract` request schemas has a maximum; the meta-test names offenders.
- `M9-U-12` Meta-test: no `fetch(` outside the guarded fetch and the AI provider adapters (which use fixed hosts or the operator's `OLLAMA_BASE_URL`).
- `M9-U-13` `safeNext` rejects `//evil.com`, `/\evil.com`, `/%5cevil.com`, `/\tevil.com`, `https://evil.com`, `javascript:alert(1)` and a path with a newline; accepts `/b/{id}/expenses?x=1`.
- `M9-U-14` Stored error text: a failing proposal approval stores a fixed reason and code; a forced database error's message appears in neither `proposal.result` nor any API response.
- `M9-U-15` No SMTP: a reset request writes nothing containing the link to the log unless `KASH_LOG_RESET_LINKS=true`.
- `M9-U-16` Token creation: past `expiresAt` is `422`; more than one year out is `422`; omitted becomes 90 days; the 21st active token is refused; duplicate name is `409`.
- `M9-U-18` SimpleFIN access URL with userinfo on the claim host is accepted and the credentials are sent only in the `Authorization` header; the same URL as a claim URL is refused; no log line, `lastError` or API response contains the userinfo.
- `M9-U-19` Plaid webhook: `alg: none` and `HS256` tokens are rejected; a valid token with a body whose SHA-256 differs from `request_body_sha256` is rejected before parsing.
- `M9-U-20` `safeNext` also rejects `/\t/evil.com`, `/\r/evil.com`, NUL and DEL characters.
- `M9-U-21` Lockout key is a hash; an unknown email locks and reports identically to a known one.
- `M9-U-22` CSRF: a cookie-authenticated `POST` with a foreign `Origin`, or with none and `Sec-Fetch-Site: cross-site`, gets `403 csrf_rejected`; the same request with a bearer token succeeds.
- `M9-U-23` Personal access tokens are stored hashed; the plaintext is not retrievable after creation.
- `M9-U-17` Service worker: a cached response older than 24 h is not served; the session cookie is HttpOnly and invisible to the worker, so it learns the session is gone from a `401` or a redirect to sign-in, and the next such response clears per-user caches.

### API behaviour

- `M9-API-1` Every response from `/api/v1` and `/api/auth` has `Cache-Control: no-store`.
- `M9-API-2` Every HTML response has a CSP with a nonce that changes per request, `frame-ancestors 'none'`, and no `unsafe-inline` or `unsafe-eval` in `script-src`; HSTS appears only when `APP_URL` is https.
- `M9-API-3` The session cookie has `HttpOnly` and `SameSite=Lax`, and `Secure` when `APP_URL` is https.
- `M9-API-4` The rate-limited routes return `429` with `retry-after`, and the response body is the standard error shape.

### Database (Vitest against Postgres)

- `M9-D-1` Composite foreign keys: inserting a transaction in budget A with a category from budget B fails at the database, bypassing the service; likewise for each reference listed in Scope 10.
- `M9-D-2` Deleting a category sets only `category_id` to null (the transaction keeps its `budget_id`); deleting a budget cascades as before.
- `M9-D-3` Connected as `kash_app`: `CREATE TABLE`, `DROP TABLE`, `TRUNCATE` and `ALTER ROLE` fail; ordinary reads and writes through every service succeed (the full suite runs under this role).
- `M9-D-4` The migration applies cleanly to a database populated by `pnpm db:seed` and by M3's import fixtures, and rolls forward from migration 0004 with no data loss. Existing cross-budget rows (should be none) make the migration fail with a message naming the table.
- `M9-D-5` `docker/test/run.sh` brings the stack up with the two roles and the app running as `kash_app`.

### End to end (Playwright)

- `M9-E-1` Sign-in lockout shows the message with a wait time and unlocks afterwards (the server clock cannot be driven from the browser, so the test expires the lock in the database; the lock's decay is covered by `M9-U-6` with an injected clock).
- `M9-E-2` With verification required: sign up, see the gate, verify through the test mailer, land in the app.
- `M9-E-3` Change password in one browser context; the other context is signed out on its next request.
- `M9-E-4` Embedding the app in an iframe on another origin renders nothing (frame denied), and the frame ends on the browser error page and none of the app renders. (Chrome does not report the violation to the embedding page's console under automation, so the test asserts the blocked frame and the `Content-Security-Policy` and `X-Frame-Options` headers instead.)
- `M9-E-5` Settings → Security: create a token with default expiry, see it listed with a date; "Sign out everywhere" signs out a second context.

### Manual (recorded in the devlog)

- `M9-M-1` With the real stack behind a reverse proxy, spoof `X-Forwarded-For` from outside and confirm limits still apply per real client.
- `M9-M-2` Run the SimpleFIN link flow against the real Bridge sandbox after the allowlist change.
- `M9-M-3` Re-run the original audit checklist and tick each finding with the test ID that now covers it.

## Demo end state

The audit report on one side, the test list on the other: each finding shown failing on the old commit and passing on the new one (an SSRF request that used to reach a local port, a spoofed header that used to reset the rate limit, a stolen session that survives a password change and no longer does). The app runs under a least-privileged database role, and an attempt to relate a transaction to another budget's category is refused by Postgres itself.

## Devlog prompt

Film and write: the audit itself, read by an agent from a cold start, what it found and what it confirmed as safe (no IDOR, and why the single `requireBudgetRole` choke point earned that). Show writing the failing test first for each finding. Be honest about what the audit could not see (it was static; nothing was run) and what the agent got wrong or overstated while fixing, such as assumptions about Better Auth defaults that had to be checked in its documentation. Close on the trade-off between app-level checks and database constraints.

## Locked decisions covered

Auth (Better Auth: session lifecycle, verification, rate limits), Self-host (works with no optional service: all new settings default safe and optional), Secrets (never reach logs or the client: error scrubbing, reset-link logging off), Quality (authz tests per endpoint extended, new security regression harness). No locked decision is re-opened.
