# ADR-0009: M4 sharing and PWA choices

- **Status:** Accepted
- **Date:** 2026-11-14
- **Milestone:** M4

## Context

[M4](../specs/M4/SPEC.md) adds invites and member management, and makes the app installable, mobile-friendly and readable offline. The spec leaves the service-worker approach to implementation time and says nothing about how invites interact with `SIGNUP_MODE`, how rate limits are kept, or how a worker can cache pages that are rendered per user.

## Decision

**Invites**

- The token is 32 random bytes, base64url; only its SHA-256 is stored. Resend replaces the hash, which is what kills the old link.
- Accepting is one transaction that claims the invite with `update ... where accepted_at is null and revoked_at is null returning`, so two simultaneous accepts cannot both win.
- An expired, never-accepted invite is revoked when the owner invites the same address again, so expiry never blocks a fresh invite. The 20-invite cap counts unexpired pending invites and answers `409` (it is a state limit; retrying later does not help).
- Role changes, removals and ownership transfer lock the budget row (`select ... for update`) before counting owners, so two requests cannot each leave "another owner". If the second request loses the race it gets `409` or, having just been demoted, `403`.
- **A usable invite for an address lets that address sign up when `SIGNUP_MODE=closed`.** The check is by email in Better Auth's `user.create.before` hook, because the sign-up call does not carry the token. Consequence: someone who knows an address has a pending invite could register that address on a closed instance first. They get an empty account but cannot accept the invite without the token. Accepted as low risk; revisit if email verification is added.
- No SMTP: nothing is sent and the link is not logged (unlike reset links); the owner copies it from the UI. The public preview returns only the masked address, so the sign-up form cannot prefill the email; it tells the person to use the invited address, and a mismatch on accept is a clear `403` explanation.

**Rate limits** are an in-memory fixed window per process (`packages/core/src/rate-limit.ts`). A single app container is the supported shape; replicas would each count separately. `KASH_DISABLE_AUTH_RATE_LIMIT` turns it off for tests. A test turns it on to prove the `429`.

**Service worker: hand-written, TypeScript, built with esbuild** (`apps/web/src/sw/sw.ts` to `public/sw.js`, git-ignored). A library such as Serwist would precache a manifest of build assets, but here the HTML is rendered per signed-in user, so there is no static shell to precache, and the worker has to know who is signed in. About 250 lines was less than configuring a library around those two facts.

- Static assets (`/_next/static`, icons): cache-first. Pages: network-first, the last good copy is the offline fallback. API reads (`/api/v1/me`, `/api/v1/budgets...` except members and invites): stale-while-revalidate. `/api/auth/*`, non-GET, errors and redirects are never cached. A successful write drops the user's cached reads.
- Per-user caches (`kash-pages-<id>`, `kash-data-<id>`). The page tells the worker who is signed in; sign-out, or a session fetch that succeeds with no user while online, deletes them. Offline, a failed session fetch does not clear anything.
- First visits are not seen by a worker that does not yet control the page, so the page sends a `warm` message: the worker caches that page's static assets and HTML, and the page repeats its API reads through the worker. This costs one extra render per page visited.
- When a cached read is served and the network copy differs, the worker stores it first and then messages the page, which reloads its data. (An early version cloned the cached body after the page had consumed it; the refresh threw silently and cached data was never updated. The role-change e2e test caught it.)
- A new worker waits; the page offers "Update available" and sends `skip-waiting`. The first install does not reload the page.
- The offline fallback is an inline HTML string in the worker. A first attempt used a precached `/offline` Next page; offline its JavaScript chunks were missing and it crashed on hydration.
- Because stale data is served first, a viewer demoted a moment ago can briefly see the old role until the refresh lands (a sub-second flash online). The API still refuses the write.

**Installability** is checked with Chromium's own `Page.getInstallabilityErrors` in Playwright, plus manifest and icon assertions. Lighthouse dropped its PWA category in v12, so it is not used.

**Icons** are rendered from an inline SVG with the Chromium Playwright already installs (`apps/web/scripts/make-icons.ts`) and committed.

## Alternatives considered

- Serwist / Workbox: see above.
- Fetching `/api/v1/budgets/...` data only in the page with `localStorage`: no per-user partitioning by the browser's own cache API and no offline page loads.
- A separate "accept invite" step carrying the token through sign-up: Better Auth's sign-up has no hook for it without custom endpoints.
- Redis or Postgres for rate limits: a new moving part for self-hosters, against the one-container goal.

## Consequences

Offline pages exist only for pages opened online first on that device. The in-memory limiter resets on restart. Behind a proxy `X-Forwarded-For` must be set or every client shares one bucket. Anything that changes the cached URL set (new read endpoints) must be added to `isCacheableApi` in the worker.
