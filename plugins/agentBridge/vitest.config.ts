import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const mock = (file: string) => fileURLToPath(new URL(`./tests/mocks/${file}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@webpack/common': mock('webpack-common.ts'),
      '@utils/discord': mock('utils-discord.ts')
    }
  },
  test: {
    name: 'agentBridge',
    globals: true,
    include: ['tests/**/*.test.ts']
  }
});
