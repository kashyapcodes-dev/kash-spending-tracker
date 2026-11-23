/**
 * Renders the app icons into public/icons with the Chromium that Playwright already installs.
 * Run by hand when the logo changes: pnpm --filter @kash/web exec tsx scripts/make-icons.ts
 */
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const BG = "#111111";
const FG = "#ffffff";

/** `inset` shrinks the glyph for the maskable icon, whose outer 20% may be cropped by the OS. */
const svg = (size: number, rounded: boolean, inset: number) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
  <rect width="100" height="100" rx="${rounded ? 22 : 0}" fill="${BG}"/>
  <g transform="translate(50 50) scale(${inset}) translate(-50 -50)">
    <path d="M30 22h10v22l20-22h13L51 47l24 31H62L45 55l-5 5v18H30z" fill="${FG}"/>
  </g>
</svg>`;

const icons = [
  { file: "icon-192.png", size: 192, rounded: true, inset: 1 },
  { file: "icon-512.png", size: 512, rounded: true, inset: 1 },
  { file: "icon-maskable-512.png", size: 512, rounded: false, inset: 0.72 },
  { file: "apple-touch-icon.png", size: 180, rounded: false, inset: 0.85 },
];

mkdirSync("public/icons", { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const i of icons) {
  await page.setViewportSize({ width: i.size, height: i.size });
  await page.setContent(
    `<body style="margin:0;background:transparent">${svg(i.size, i.rounded, i.inset)}</body>`,
  );
  await page.screenshot({
    path: `public/icons/${i.file}`,
    omitBackground: true,
  });
}
await browser.close();
