import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// the browser calls /api on the same origin; Vite forwards it to the NestJS container (no CORS needed)
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: 'http://api:3000', changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
});
