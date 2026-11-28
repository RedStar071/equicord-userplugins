import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['plugins/*'],
    coverage: {
      enabled: true,
      include: ['plugins/*/src/**'],
      reporter: ['text', 'lcov', 'cobertura']
    }
  }
});
