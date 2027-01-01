import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Self-contained server for the Docker image (docker/Dockerfile).
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  // Workspace packages are shipped as TypeScript source.
  transpilePackages: [
    "@kash/contract",
    "@kash/core",
    "@kash/db",
    "@kash/api-client",
    "@kash/ui",
    "@kash/integrations",
  ],
  serverExternalPackages: ["pg", "pg-boss", "nodemailer"],
  async headers() {
    return [
      {
        // The worker must be re-fetched on every launch so an update is noticed.
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
