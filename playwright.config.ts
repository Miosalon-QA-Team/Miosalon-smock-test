import { defineConfig, devices } from '@playwright/test';
import { env } from './config/env';

const isHeadlessEnv = process.env.HEADLESS === 'true' || process.env.HEADED === 'false';

// Strip fixed screen/DPR metrics when running headed with `viewport: null` so Playwright
// does not throw on `deviceScaleFactor` and the browser uses the maximized OS window bounds.
const desktopChrome = devices['Desktop Chrome'];

const chromiumUse = isHeadlessEnv
  ? {
      ...desktopChrome,
      viewport: { width: 1440, height: 900 },
    }
  : {
      userAgent: desktopChrome.userAgent,
      isMobile: desktopChrome.isMobile,
      hasTouch: desktopChrome.hasTouch,
      defaultBrowserType: desktopChrome.defaultBrowserType,
      viewport: null,
      launchOptions: {
        args: ['--start-maximized'],
      },
    };

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  outputDir: 'test-results',
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
    ['./reporters/excelStatusReporter.ts'],
  ],
  metadata: {
    env: env.key,
    envName: env.name,
    baseUrl: env.baseUrl,
    outletId: env.outletId,
  },
  use: {
    baseURL: env.baseUrl,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
    headless: isHeadlessEnv,
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: ['**/unit/**'],
      use: chromiumUse,
    },
    {
      name: 'unit',
      testMatch: ['**/unit/**/*.spec.ts'],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        headless: true,
      },
    },
  ],
});
