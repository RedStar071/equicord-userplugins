import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const mock = (file: string) => fileURLToPath(new URL(`./tests/mocks/${file}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@api/PluginManager': mock('api-plugin-manager.ts'),
      '@api/Settings': mock('api-settings.ts'),
      '@components/Button': mock('components.ts'),
      '@components/CodeBlock': mock('components.ts'),
      '@components/Paragraph': mock('components.ts'),
      '@utils/discord': mock('utils-discord.ts'),
      '@utils/Logger': mock('utils-logger.ts'),
      '@utils/types': mock('utils-types.ts'),
      '@webpack/common': mock('webpack-common.ts'),
      'react/jsx-dev-runtime': mock('jsx-runtime.ts'),
      'react/jsx-runtime': mock('jsx-runtime.ts')
    }
  },
  test: {
    name: 'agentBridge',
    globals: true,
    include: ['tests/**/*.test.ts']
  }
});
