# Devlog 0013: dark mode

- **Date:** 2027-01-01 to 2027-01-02
- **Milestone:** none (issue 32)
- **Agent and model:** Claude Code; this entry written by Claude Sonnet 5.6
- **Episode:** not yet published

## Goal of the session

Add a dark theme that follows the system setting, with a manual System / Light / Dark choice.

## Prompts

Summarised.

1. The owner's issue asked for dark mode following the system setting, with a manual toggle remembered in the browser.
2. The spec was approved with its recommended defaults: toggle in the footer, minimal light-color fixes where contrast fails, a dark launch screen for everyone, and an offline page that follows the system only.
3. The agent was then given one task at a time: color tokens, the toggle, the installed app and offline page, a contrast sweep, and this record.

## What happened

1. Design: two independent drafts were compared and combined. A spike on a build then showed that both left the budget not-found page white before scripts run, which led to the cookie mirror.
2. Added dark tokens and moved every hard-coded color in the app and widgets onto them. Light values changed only for muted text, focus ring, input border and two chart colors, which failed contrast.
3. Added the theme controller, boot script, footer select and `color-scheme` meta tag.
4. Made the manifest colors dark and the offline page follow the system setting.
5. Added an axe contrast sweep in both themes over routes, dialogs, banners, phone width and widget states, then a manual screenshot pass.
6. Review found text the sweep never seeded: inactive accounts and rows pending at the bank were dimmed by opacity, and placeholders used half the text color. Both rows now use the muted text color, placeholders take the same token, and the sweep covers all three.
7. Review also found that the offline page set no bar color, so an installed app showed the dark manifest color over a light page. It now names one per system setting.
8. QA found that a compared line chart never said which line was which. It now has a legend.
9. QA opened the app with all site data blocked. Theme and control worked, but the refused service worker registration (older than this change) threw; it is now ignored.

## Decisions

[ADR-0018](../adr/0018-theming.md): CSS tokens with system default, a nonce'd boot script under the unchanged content security policy, `localStorage` with a cookie mirror.

## Agent mistakes and corrections

- Both design drafts assumed CSS or the boot script would reach every page. The not-found shell has neither; the spike caught it.
- zod's `eval` probe had been raising a policy violation on every page before this work. The toggle task's no-violation requirement exposed it; fixed with `jitless`, policy unchanged.
- The select was first wrapped in its label, so its accessible name was not exactly "Theme". An end-to-end test caught it; switched to `label htmlFor`.
- The dark focus ring was only 2.74:1 on the update banner's button. Found by hand during the contrast sweep, then covered by a token test.
- The sweep only judged states it had seeded, and axe does not judge placeholders, so a clean run had missed all three. The independent review caught it.
- The compared line chart had no legend, so its two periods could not be told apart. The tasks, the contrast sweep and two review rounds passed it; QA caught it against the acceptance criterion. The two lines still differ by hue only.
- A refused service worker registration threw on every page with site data blocked. The tasks and review did not open the app that way; QA did.
- The first test data for the sweep was skipped entirely, because the CSV import assumed positive amounts were expenses for those headers.

## Verification

Each task ran its own checks and the repository's `.sr-checks`: lint, typecheck, unit and security tests, build, format and repository checks. The full end-to-end suite passed during the toggle task (56 tests) and again in the contrast task. One import test (M5-E-3) failed once and passed on rerun, probably timing. axe reported no contrast violations, and a deliberately bad element was caught.

At the end, review passed after three rounds and QA passed on a fresh clone with the full end-to-end suite (69 tests).

Not verified:

- The launch screen and status bar on a real iOS or Android device.
- Safari and Firefox, including chart colors set through CSS variables. Automation ran Chromium only.
- Native dropdown popups and scrollbars by eye (headless browser).
- The invalid-widget card in a browser: the API cannot produce that state.

## Next

- Check the installed app on real iOS and Android, and the charts in Safari and Firefox. iOS may ignore the manifest's background color, and its translucent status bar may be hard to read in the light theme.
- Outside this change: the navigation shows the Proposals badge twice; the tokens view uses a `text-destructive` class with no token; the chart currency label is clipped at large values.
- The grid's drag placeholder keeps the library's color.
- At 360 px wide, chart-view widgets draw no chart. Older than this change, found in QA.
