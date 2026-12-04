import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  root: path.resolve(__dirname, 'site'),
  publicDir: 'public',
  assetsInclude: ['**/*.glb'],
  server: { fs: { allow: [__dirname] } },
  build: {
    outDir: path.resolve(__dirname, 'dist-site'),
    emptyOutDir: true,
    target: ['safari14', 'chrome100'],
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        index: path.resolve(__dirname, 'site/index.html'),
        download: path.resolve(__dirname, 'site/download.html'),
        workshop: path.resolve(__dirname, 'site/workshop.html'),
      },
    },
  },
});
