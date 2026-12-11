import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 90_000, // each test file boots its own in-process Postgres (PGlite) with migrations + seed
  },
});
