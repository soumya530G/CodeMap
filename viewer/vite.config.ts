import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/graph.json': 'http://localhost:4173',
      '/source': 'http://localhost:4173',
      '/state': 'http://localhost:4173',
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
