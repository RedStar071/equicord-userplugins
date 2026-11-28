import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['plugins/*', 'cli'],
    coverage: {
      enabled: true,
      include: ['plugins/*/src/**', 'cli/src/**'],
      reporter: ['text', 'lcov', 'cobertura']
    }
  }
});
