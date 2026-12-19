import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'money', include: ['packages/money/test/**/*.test.ts'] } },
      {
        test: {
          name: 'db',
          include: ['supabase/tests/**/*.test.ts'],
          // Each file boots its own in-process Postgres; keep them off the same worker.
          testTimeout: 60_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
