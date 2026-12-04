import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './test/browser',
  fullyParallel: true,
  timeout: 25_000,
  use: { baseURL: 'http://127.0.0.1:5174', reducedMotion: 'reduce', trace: 'retain-on-failure' },
  webServer: { command: 'npm run dev', url: 'http://127.0.0.1:5174', reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'iOS', use: { ...devices['iPhone 13'] } },
    { name: 'narrow', use: { ...devices['Pixel 5'], viewport: { width: 320, height: 640 } } }
  ]
});
