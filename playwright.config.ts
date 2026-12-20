import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e', testIgnore: ['pages/**','live/**'], fullyParallel: false, workers: 1, retries: 0,
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: { baseURL: 'http://127.0.0.1:3000', channel: 'chrome', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  timeout: 30000,
  expect: { timeout: 15000 },
  webServer: { command: 'npm run start', url: 'http://127.0.0.1:3000', reuseExistingServer: false, timeout: 90000, env: { NEXT_TELEMETRY_DISABLED: '1', DASHSCOPE_API_KEY: '', OPENROUTER_API_KEY: '', LIVE_HOME_TEST: '0', AI_ENABLE: '0' } }
});
