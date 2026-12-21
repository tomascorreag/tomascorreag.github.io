import { defineConfig, devices } from '@playwright/test';

// UI tests run against the production build (`npm run build` first; `npm test`
// does both). Playwright starts and stops the preview server itself.
// PW_BASE_URL=https://… points the same tests at a deployed copy instead.
const PORT = 4174;
const external = process.env.PW_BASE_URL;

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  workers: 4, // pages decode video and run rAF loops; more starves their timers
  timeout: 40_000,
  expect: { timeout: 8_000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: external || `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  webServer: external ? undefined : {
    command: `npx vite preview --port ${PORT} --strictPort`,
    port: PORT,
    reuseExistingServer: false,
  },
  projects: [
    { name: 'unit', testMatch: /unit\.spec/ },
    { name: 'chromium', testIgnore: /(unit|mobile)\.spec/, use: { ...devices['Desktop Chrome'], viewport: { width: 1600, height: 900 } } },
    { name: 'webkit', testIgnore: /(unit|mobile)\.spec/, use: { ...devices['Desktop Safari'], viewport: { width: 1600, height: 900 } } },
    { name: 'mobile-chromium', testMatch: /mobile\.spec/, use: { ...devices['Pixel 7'] } },
    { name: 'mobile-webkit', testMatch: /mobile\.spec/, use: { ...devices['iPhone 14'] } },
  ],
});
