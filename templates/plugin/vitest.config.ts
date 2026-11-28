import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const mock = (file: string) => fileURLToPath(new URL(`./tests/mocks/${file}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@utils/types': mock('utils-types.ts')
    }
  },
  test: {
    name: '__NAME__',
    globals: true,
    include: ['tests/**/*.test.ts']
  }
});
