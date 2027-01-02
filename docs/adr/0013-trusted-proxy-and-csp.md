# ADR-0013: Trusted proxy, client IP and CSP

- **Status:** Accepted
- **Date:** 2026-11-16
- **Milestone:** M9

## Context

Rate limits keyed on the left-most `X-Forwarded-For` entry can be reset by any client that sets the header. Next.js route handlers cannot see the socket peer, so a "trust the header only when the peer is trusted" rule cannot be enforced inside the app. A nonce-based CSP also has to coexist with React inline styles and recharts.

## Decision

- `TRUSTED_PROXY` is `none` (default), `loopback`, or a CIDR list. With `none`, forwarding headers are ignored and every client shares the key `unknown`.
- With a proxy setting, `X-Forwarded-For` is read right to left, skipping trusted entries; the first untrusted entry is the client. The operator's setting stands in for the peer check, because the peer is not visible to route handlers. It must only be set when all traffic arrives through that proxy.
- One function (`clientIp` in `packages/core`) serves `/api/v1` and Better Auth. `/api/auth` requests have `X-Forwarded-For` and `X-Real-IP` stripped and the computed address placed in `x-kash-client-ip`, which is Better Auth's only IP header.
- CSP uses a per-request nonce for scripts and no `unsafe-eval` in production. `style-src` keeps `'unsafe-inline'`: injected styles are a much weaker attack than injected scripts, and removing it breaks React inline styles and recharts. Pages are therefore dynamic.
- Cookie-authenticated writes need origin evidence (`Origin` matching, or `Sec-Fetch-Site: same-origin`/`none`). Bearer-token requests are exempt.

## Alternatives considered

- Custom Node server to read the socket peer: more moving parts than a self-host default should carry.
- Hash-based `style-src`: not workable with runtime inline styles.

## Consequences

- Behind no proxy, the per-IP limit is effectively global for the instance. Per-account limits (not yet built) are what protect individual accounts.
- A misconfigured `TRUSTED_PROXY` on a directly exposed instance re-opens header spoofing. Documented in self-hosting.
