import { defineConfig, devices } from "@playwright/test";
import {
  BASE_URL,
  E2E_ADMIN_USER,
  E2E_HOST,
  E2E_PORT,
  E2E_SETUP_TOKEN,
} from "./tests/e2e/constants";

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./.test-tmp/e2e-artifacts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [
    ["list"],
    ["html", { outputFolder: ".test-tmp/e2e-report", open: "never" }],
  ],
  use: {
    baseURL: BASE_URL,
    locale: "fr-FR",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  webServer: {
    command: "bash tests/e2e/start-server.sh",
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      E2E_HOST,
      E2E_PORT: String(E2E_PORT),
      E2E_SETUP_TOKEN,
      E2E_ADMIN_USER,
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
