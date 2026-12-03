import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In dev the React app runs on :5173 and proxies /api (incl. the SSE stream) and vanilla /dining routes to the Node API on :3000.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:3000', changeOrigin: true },
      '/dining': { target: 'http://localhost:3000', changeOrigin: true },
      '/r': { target: 'http://localhost:3000', changeOrigin: true },
      '/reservation': { target: 'http://localhost:3000', changeOrigin: true },
      '/admin/restaurant': { target: 'http://localhost:3000', changeOrigin: true },
      '/js': { target: 'http://localhost:3000', changeOrigin: true },
      '/styles.css': { target: 'http://localhost:3000', changeOrigin: true },
      '/logo.jpg': { target: 'http://localhost:3000', changeOrigin: true },
    },
  },
  build: { outDir: 'dist', chunkSizeWarningLimit: 900 },
});
