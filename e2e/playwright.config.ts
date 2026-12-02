import { defineConfig, devices } from "@playwright/test";

const deployed = Boolean(process.env.TASK_E2E_REHEARSAL_ORIGIN || process.env.TASK_E2E_PUBLIC_HTTPS_ORIGIN);

export default defineConfig({
  testDir: "./tests",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: process.env.TASK_E2E_PUBLIC_HTTPS_ORIGIN,
    headless: true,
    trace: "on",
    screenshot: "on",
    video: "on",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: deployed ? undefined : [
    {
      cwd: "../frontend",
      command: "(test -x node_modules/.bin/vite || npm ci) && npm run dev -- --host 127.0.0.1 --port 5173 --strictPort",
      url: "http://127.0.0.1:5173/",
      reuseExistingServer: false,
      timeout: 180000,
    },
    {
      cwd: "../backend",
      command: "(test -f ../e2e/.tmp/backend/.ready || (mkdir -p ../e2e/.tmp/backend-source && cp -R app pyproject.toml ../e2e/.tmp/backend-source/ && python3 -m venv ../e2e/.tmp/backend && ../e2e/.tmp/backend/bin/pip install ../e2e/.tmp/backend-source && touch ../e2e/.tmp/backend/.ready)) && ../e2e/.tmp/backend/bin/python -m app.serve --port 8000",
      env: { TASK_AUTH_ENABLED: "false", PYTHONDONTWRITEBYTECODE: "1" },
      url: "http://127.0.0.1:8000/health",
      reuseExistingServer: false,
      timeout: 180000,
    },
  ],
});
