import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    __API_BASE_URL__: JSON.stringify('http://localhost:8787'),
    __MOCK_API__: 'false',
  },
  test: {
    environment: 'happy-dom',
    include: ['test/**/*.test.ts'],
  },
});
