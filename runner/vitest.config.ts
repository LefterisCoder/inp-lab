import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/**/*.test.ts'],
          // Without this the glob above also matches *.browser.test.ts, which needs a
          // real Chromium and must not run in the browser-free job.
          exclude: [...configDefaults.exclude, 'tests/**/*.browser.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'browser',
          include: ['tests/**/*.browser.test.ts'],
          environment: 'node',
          // Real Chromium runs: slow, and one scenario at a time per worker.
          testTimeout: 180_000,
          hookTimeout: 180_000,
          // One browser at a time: parallel runs would share the throttled CPU budget.
          fileParallelism: false,
        },
      },
    ],
  },
});
