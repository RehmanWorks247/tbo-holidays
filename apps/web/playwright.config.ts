import { defineConfig, devices } from '@playwright/test';

const web = 'http://localhost:3115';
const api = 'http://localhost:4115/api/v1';
const isolated = process.env.CI === 'true';

export default defineConfig({
  testDir: './e2e/browser',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  workers: 2,
  reporter: [['list'], ['json', { outputFile: '../../test-results/holiday-browser/report.json' }]],
  outputDir: '../../test-results/holiday-browser/artifacts',
  use: {
    baseURL: web,
    screenshot: 'only-on-failure',
    locale: 'en-GB',
    timezoneId: 'Europe/London',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 960 } },
    },
    { name: 'mobile', use: { ...devices['Pixel 7'], defaultBrowserType: 'chromium' } },
  ],
  webServer: [
    {
      command: 'pnpm --filter @hotel/api exec node dist/main.js',
      url: api + '/hotels/destinations',
      timeout: 90_000,
      reuseExistingServer: !isolated,
      env: {
        HOTEL_DATA_MODE: 'mock',
        TBO_READS_ENABLED: 'false',
        TBO_AIR_READS_ENABLED: 'false',
        TBO_CATALOG_SYNC_ENABLED: 'false',
        NODE_ENV: 'development',
        HOST: '127.0.0.1',
        PORT: '4115',
        WEB_ORIGIN: web,
      },
    },
    {
      command: 'pnpm exec next dev -H 127.0.0.1 -p 3115',
      url: web,
      timeout: 120_000,
      reuseExistingServer: !isolated,
      env: {
        NEXT_PUBLIC_API_URL: api,
        NEXT_PUBLIC_SITE_URL: web,
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: '',
        CLERK_SECRET_KEY: '',
      },
    },
  ],
});
