import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'cli',
    globals: true,
    include: ['tests/**/*.test.ts']
  }
});
