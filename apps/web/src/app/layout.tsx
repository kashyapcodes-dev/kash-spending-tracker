import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { PwaProvider } from "@/components/pwa-provider";
import { ThemeControl } from "@/components/theme-control";
import { THEME_KEY, THEME_SCRIPT } from "@/lib/theme";
import "./globals.css";
import { APP_VERSION } from "@/server/version";

// The CSP nonce is per request, so pages cannot be prerendered (M9 scope 4).
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Kash",
  description: "Open-source, self-hostable budgeting.",
  manifest: "/manifest.webmanifest",
  icons: { apple: "/icons/apple-touch-icon.png" },
  other: { "apple-mobile-web-app-capable": "yes" },
  appleWebApp: {
    capable: true,
    title: "Kash",
    statusBarStyle: "black-translucent",
  },
};

/**
 * A budget's not-found page is an empty Next error shell until its scripts run, with neither
 * our CSS nor the boot script: only these meta tags. So the server names the chosen scheme
 * from the cookie. The browser bar color belongs to the boot script (`lib/theme.ts`).
 */
export async function generateViewport(): Promise<Viewport> {
  const choice = (await cookies()).get(THEME_KEY)?.value;
  return {
    viewportFit: "cover",
    colorScheme:
      choice === "light" || choice === "dark" ? choice : "light dark",
  };
}

/** The document every page renders into. */
export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    // The boot script changes <html> before React sees it, and browsers hide nonces.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }}
        />
      </head>
      <body>
        <PwaProvider />
        {children}
        {/* The bottom padding keeps the theme control clear of the fixed chat and quick-add
            buttons. */}
        <footer className="mx-auto max-w-6xl p-4 pb-40 text-xs text-muted-foreground md:pb-16">
          Kash {APP_VERSION} ·{" "}
          <a
            className="underline"
            href="https://github.com/kashyapcodes-dev/kash-spending-tracker"
            target="_blank"
            rel="noopener noreferrer"
          >
            Source code (AGPL-3.0)
          </a>
          <ThemeControl />
        </footer>
      </body>
    </html>
  );
}
