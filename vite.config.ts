import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  // Contentful serves an uploaded app from a sub-path, so asset links must be relative.
  base: './',
  server: { port: 3000, strictPort: true },
  build: { outDir: 'build', chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', include: ['test/**/*.test.{ts,tsx}'], testTimeout: 20000 },
});
