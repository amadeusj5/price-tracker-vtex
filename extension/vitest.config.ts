import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    __API_BASE_URL__: JSON.stringify('http://localhost:8787'),
  },
  test: {
    environment: 'happy-dom',
    include: ['test/**/*.test.ts'],
  },
});
