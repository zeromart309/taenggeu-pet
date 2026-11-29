import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  assetsInclude: ['**/*.glb'],
  build: {
    target: ['safari14', 'chrome100'],
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        workshop: path.resolve(__dirname, 'workshop.html'),
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**', '**/references/**'],
    },
  },
});
