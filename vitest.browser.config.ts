import { defineConfig } from 'vitest/config'

/** Slower, and they need a browser: Chrome, or the one that CHROMIUM names. */
export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.browser.test.ts', 'app/src/**/*.browser.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 300_000,
    maxConcurrency: 6,
  },
})
