import { defineConfig } from '@playwright/test';

import browserConfig from './playwright.config';

export default defineConfig({
  testDir: './e2e/staging',
  projects: browserConfig.projects,
  use: { ...browserConfig.use, baseURL: process.env.E2E_WEB_URL || 'http://localhost:3116' },
  workers: 1,
  timeout: 150_000,
  expect: { timeout: 20_000 },
  reporter: 'list',
  outputDir: '../../test-results/hotel-staging/browser-artifacts',
});
