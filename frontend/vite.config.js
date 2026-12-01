import { defineConfig } from 'vite';

export default defineConfig({
  envDir: false,
  envPrefix: [],
  esbuild: { jsx: 'automatic' },
});
