import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  use: { ...devices['Desktop Chrome'], trace: 'retain-on-failure' },
  timeout: 25_000,
  expect: { timeout: 10_000 },
})
