import { defineConfig, devices } from '@playwright/test';

const port = process.env.PRINT_TEST_PORT ?? '5174';
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './test/browser',
  fullyParallel: true,
  timeout: 25_000,
  use: { baseURL, reducedMotion: 'reduce', trace: 'retain-on-failure' },
  webServer: { command: 'npm run dev', url: baseURL, env: { PORT: port }, reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'iOS', use: { ...devices['iPhone 13'] } },
    { name: 'narrow', use: { ...devices['Pixel 5'], viewport: { width: 320, height: 640 } } }
  ]
});
