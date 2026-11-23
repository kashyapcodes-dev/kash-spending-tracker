import { defineConfig, devices } from "@playwright/test";

// Runs against an already-running stack (docker/test/run.sh), not a dev server.
const baseURL = process.env.E2E_BASE_URL;
if (!baseURL) throw new Error("E2E_BASE_URL is required");

export default defineConfig({
  testDir: "./e2e-docker",
  workers: 1,
  reporter: "list",
  use: { baseURL },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
