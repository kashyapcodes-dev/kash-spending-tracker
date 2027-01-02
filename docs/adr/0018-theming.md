# ADR-0018: Theming with CSS tokens and a nonce'd boot script

- **Status:** Accepted
- **Date:** 2027-01-02
- **Milestone:** none ([issue #32](https://github.com/kashyapcodes-dev/kash-spending-tracker/issues/32))

## Context

Kash needs a dark theme that follows the system setting, with a manual System / Light / Dark choice kept in the browser. It has to apply from the first painted frame, work on saved pages opened offline and with storage blocked, and leave the content security policy of [ADR-0013](0013-trusted-proxy-and-csp.md) as strict as before.

One page complicates this. The not-found page of a budget the user cannot open is served by Next as an empty error shell, with neither our stylesheet nor the root layout, until its scripts run. Only the meta tags are there.

## Decision

- **CSS tokens, system by default.** Colors are hex custom properties in `apps/web/src/app/globals.css`, light on `:root`. The same dark set appears twice: under `prefers-color-scheme: dark` unless `data-theme="light"`, and under `data-theme="dark"`. `color-scheme` switches with it, so native controls follow. Components use tokens only, never `dark:` variants or raw palette colors. System mode needs no JavaScript.
- **A nonce'd boot script applies a manual choice.** One inline script in `<head>`, carrying the request's nonce, sets `data-theme` before first paint and owns the `theme-color` meta tag. It is the only implementation of the logic and is exposed as `window.__kashTheme`. The CSP builder and middleware are unchanged. To stay inside the policy, zod runs with `jitless`, because its probe for `eval` was reported as a violation on every page.
- **`localStorage` is the store.** A saved page then applies the current choice, not the one in force when it was saved. Where storage is blocked the choice is held in memory.
- **A `kash-theme` cookie mirrors it,** and the server reads it for one thing only: the `color-scheme` meta tag. That tag is all that reaches the error shell before scripts run, so without it a manual dark choice would start on a white frame there. The script rewrites the cookie on every load.
- **The installed app's colors are always dark,** since a launch screen cannot follow a browser-stored choice. The never-saved offline page follows the system setting only.

A unit test keeps the two dark blocks identical, checks WCAG contrast of the token pairs and rejects raw colors in `apps/web/src` and `packages/ui/src`.

## Alternatives considered

- **`next-themes`.** A provider and many options, and it does not cover blocked storage, the browser bar color or the error shell.
- **CSS `light-dark()`.** Needs Safari 17.5, newer than Tailwind v4 requires.
- **A variable "space toggle" to declare each token once.** Depends on the CSS minifier keeping empty values.
- **`data-theme` rendered by the server from a cookie.** Pages saved for offline use would keep the theme they were saved with.
- **A cookie as the only store.** Safari expires script-set cookies after 7 days.
- **Tokens owned by `@kash/ui`.** More package surface than needed; `ui` only names the variables.
- **Syncing open tabs.** Not asked for; the next page load is correct.

## Consequences

- A new screen or widget is themed by default, and a raw color fails the unit tests.
- A changed dark value must be edited in both blocks.
- A few places that CSS variables cannot reach (manifest, browser bar, offline page) use constants in `apps/web/src/lib/theme-colors.ts`, tied to the CSS by a test.
- The boot script is the source text of a typed function, so that function can use only its arguments and must not be instrumented for coverage.
- Next's built-in crash page follows the system setting, not the manual choice.
- Revisit `light-dark()` once the supported browsers include Safari 17.5.
