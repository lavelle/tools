import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Example configs import their package by name, as a user's config would.
    alias: {
      '@lavelle/portly': fileURLToPath(new URL('./packages/portly/src/config.ts', import.meta.url)),
      '@lavelle/macperms': fileURLToPath(
        new URL('./packages/macperms/src/config.ts', import.meta.url),
      ),
    },
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'packages/*/test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
