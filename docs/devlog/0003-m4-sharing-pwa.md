# Devlog 0003: M4 sharing and PWA

- **Date:** 2026-11-14
- **Milestone:** M4 (M3 skipped by request)
- **Agent and model:** Claude Code, Claude Sonnet 5.5
- **Episode:** not yet published

## Goal of the session

Implement M4 using dummy data and test accounts wherever the spec asks for a real person or a real device.

## Prompts

1. The owner asked to defer M3, proceed to M4, and use made-up data and a test login so as not to be held up.

## What happened

1. **Backend first.** `budget_invites` table and migration; contract schemas and ten new endpoints in the one registry (so the OpenAPI document, typed client and authz matrix picked them up); member and invite services; an in-memory rate limiter; invite email through the existing mailer; the closed-signup hook now lets an invited address through.
2. **Authz matrix extended.** Every new `{budgetId}` endpoint has a row. The matrix's editor and viewer are now created through real invites (M4-AZ-6), not by inserting membership rows. Then `M4-AZ-1` to `AZ-5` and `M4-API-1` to `API-10`.
3. **UI.** Members page with invites, invite page, sign-in and sign-up that return to the invite, role shown in the budget switcher, bottom navigation, quick add (floating button, `n` on desktop, remembered category), offline banner and disabled write controls.
4. **PWA.** Manifest with a shortcut, icons rendered from SVG with Playwright's Chromium, a hand-written TypeScript service worker built with esbuild, an update prompt.
5. **Tests.** Playwright M4-E-1 to M4-E-8; the whole suite (21 tests) passed three runs in a row.

## Decisions

[ADR-0009](../adr/0009-m4-sharing-and-pwa-choices.md).

## Standing in for a second person

The request about test data was taken as: do not wait for a second person or a phone. Every "real person" step is two Playwright browser contexts with generated `@example.test` addresses; the dev seed now makes Sam an editor on Alex's budget through the real invite flow. **This is not the same as the devlog prompt** (a real second person on their own phone, airplane mode, a bug that only shows on a real device). None of that happened and none of it is claimed.

## Agent mistakes and corrections

- **The service worker never refreshed cached data.** The stale-while-revalidate code cloned the cached response after handing it to the page, which throws; the background refresh failed silently (`.catch(() => undefined)`), so cached reads stayed stale forever. Caught by `M4-E-2`: a demoted member still saw write controls after a reload. A throwaway debug spec that logged the worker's messages showed none were sent. Fix: read the stored body before returning it, and notify the page only after the new copy is stored. The lesson for the episode: a swallowed error in a worker is invisible.
- **The first `/offline` fallback was a Next page.** Offline its scripts were not cached, so it crashed on hydration ("Application error"), found by `M4-E-7`. It is now an inline HTML string in the worker.
- **Role, budget list and budget name were fetched once** in `useEffect`, so even a correct worker would not have updated them. They now go through the same loader that reacts to background refreshes.
- **First-install reload.** The worker taking control of a page on first install triggered the "new version, reload" path; reloads now happen only when an older worker was already in control.
- **A `process.env` read in the client provider** failed the M2-U-3 scan. NODE_ENV is inlined by Next and is not configuration, so it was allowlisted by file with a comment, not by loosening the rule.
- **Test mistakes, not product bugs:** accessible-name locators matched both the name cell and the actions cell (needed `exact: true`); a select wrapped in a `<label>` has the whole option list in its accessible name, so the test could not find it by `Role`; the concurrent-demotion test asserted `409` but the loser can also get `403` (already demoted). The invariant (exactly one owner) is what the test now asserts.
- **Python string replaces after Prettier** again silently did nothing (a log line meant to be removed stayed in the mailer). Found by grepping for the text afterwards.
- A Drizzle snapshot drifted after editing a generated migration by hand; regenerating from the schema fixed it.

## What was not verified

- Any real device: iOS "Add to Home Screen", the Android install prompt, a maskable icon on a real launcher, the status bar style, touch behaviour, airplane mode.
- A real second person using an invite.
- SMTP delivery of an invite (a fake mailer is tested; nodemailer against a real server is not).
- Accessibility beyond what the tests touch; 44 px targets are asserted for the bottom nav and the categories page buttons only.
- The Docker image with the new `public/` directory was built and run by the container tests (see the results line in the final report), but the amd64 image and CI have still never run.
- Safari: the service worker and CDP installability check were exercised in Chromium only.
- Rate limits are per process; no test with two replicas.
