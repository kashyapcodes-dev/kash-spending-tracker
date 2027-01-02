import type { MetadataRoute } from "next";
import { PAGE_BACKGROUND } from "@/lib/theme-colors";

/** The installed app. Its launch screen cannot follow the theme choice, so it is always dark. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Kash",
    short_name: "Kash",
    description: "Open-source, self-hostable budgeting.",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    theme_color: PAGE_BACKGROUND.dark,
    background_color: PAGE_BACKGROUND.dark,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Add expense",
        short_name: "Add expense",
        url: "/app?quickadd=1",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }],
      },
    ],
  };
}
