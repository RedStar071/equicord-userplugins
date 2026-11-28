import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['plugins/*', 'cli', 'scripts'],
    coverage: {
      enabled: true,
      include: ['plugins/*/src/**', 'cli/src/**', 'scripts/lib/**'],
      reporter: ['text', 'lcov', 'cobertura']
    }
  }
});
