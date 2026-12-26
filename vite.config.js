import { defineConfig, configDefaults } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:4000',
    },
  },
  test: {
    // e2e/ holds Playwright specs — vitest must not collect them.
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
});
