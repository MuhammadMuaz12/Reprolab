import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

const dataDirectory = path.resolve(__dirname, ".playwright-data");
const browserOrigin = "http://127.0.0.1:3100";
const apiOrigin = "http://127.0.0.1:8100";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: browserOrigin,
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: [
    {
      command: "python -m uvicorn app.main:app --app-dir ..\\backend --host 127.0.0.1 --port 8100",
      cwd: __dirname,
      url: `${apiOrigin}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ...process.env,
        REPROLAB_DATA_DIR: dataDirectory,
        REPROLAB_CORS_ORIGINS: browserOrigin,
      },
    },
    {
      command: "npm run dev -- --hostname 127.0.0.1 --port 3100",
      cwd: __dirname,
      url: browserOrigin,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ...process.env,
        NEXT_PUBLIC_API_URL: apiOrigin,
      },
    },
  ],
});
