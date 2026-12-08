import { defineConfig, devices } from '@playwright/test'

/**
 * Two servers, one suite:
 * - port 5173 (`vite dev`) for the workspace specs, which import `/src/*` modules.
 * - port 4173 (`vite build && vite preview`) for the PWA spec, because the
 *   service worker only exists in a production build.
 */
export default defineConfig({
  testDir: './tests',
  webServer: [
    {
      command: 'npm run dev',
      port: 5173,
      reuseExistingServer: true,
    },
    {
      command: 'npm run build && npm run preview',
      port: 4173,
      reuseExistingServer: true,
      timeout: 180_000,
    },
  ],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: /pwa\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    { name: 'tablet-landscape', testIgnore: /pwa\.spec\.ts/, use: { ...devices['iPad Pro 11 landscape'], browserName: 'chromium' } },
    { name: 'tablet-portrait', testIgnore: /pwa\.spec\.ts/, use: { ...devices['iPad Pro 11'], browserName: 'chromium' } },
    {
      name: 'pwa',
      testMatch: /pwa\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:4173' },
    },
  ],
})
