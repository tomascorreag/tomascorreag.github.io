import { defineConfig, devices } from '@playwright/test';

// UI tests run against the production build (`npm run build` first; `npm test`
// does both). Playwright starts and stops the preview server itself.
// PW_BASE_URL=https://… points the same tests at a deployed copy instead.
const PORT = 4174;
const external = process.env.PW_BASE_URL;
// GitHub's runners have 4 slow cores and no GPU: WebKit draws the deck in
// software there and one test can take a minute.
const ci = !!process.env.CI;
// Firefox's Back skips entries added without a user gesture. Tests that open
// things from page script would leave the site instead; real clicks are fine.
const firefoxPrefs = { launchOptions: { firefoxUserPrefs: { 'browser.navigation.requireUserInteraction': false } } };

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  workers: ci ? 2 : 4, // pages decode video and run rAF loops; more starves their timers
  timeout: ci ? 120_000 : 40_000,
  expect: { timeout: ci ? 25_000 : 8_000 },
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  // 'github' puts each failure on the run page, readable without the full log.
  reporter: ci ? [['list'], ['github']] : [['list']],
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
    { name: 'firefox', testIgnore: /(unit|mobile)\.spec/, use: { ...devices['Desktop Firefox'], ...firefoxPrefs, viewport: { width: 1600, height: 900 } } },
    { name: 'mobile-chromium', testMatch: /mobile\.spec/, use: { ...devices['Pixel 7'] } },
    { name: 'mobile-webkit', testMatch: /mobile\.spec/, use: { ...devices['iPhone 14'] } },
    // Playwright can't emulate a mobile Firefox (no isMobile); the narrow
    // viewport is what routes it to the mobile app.
    { name: 'mobile-firefox', testMatch: /mobile\.spec/, use: { browserName: 'firefox', ...firefoxPrefs, viewport: { width: 412, height: 839 }, hasTouch: true } },
  ],
});
