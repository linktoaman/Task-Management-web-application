import { defineConfig } from 'vite';

export default defineConfig({
  envDir: false,
  envPrefix: [],
  esbuild: { jsx: 'automatic' },
  server: {
    proxy: {
      '/auth': 'http://127.0.0.1:8000',
      '/api': 'http://127.0.0.1:8000',
    },
  },
});
