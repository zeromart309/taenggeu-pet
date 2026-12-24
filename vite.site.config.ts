import path from 'node:path';
import { defineConfig, normalizePath } from 'vite';

export default defineConfig({
  root: path.resolve(__dirname, 'site'),
  publicDir: 'public',
  assetsInclude: ['**/*.glb'],
  server: { host: '127.0.0.1', strictPort: true, fs: { allow: [__dirname] } },
  plugins: [{
    name: 'site-app-icon-urls',
    apply: 'serve',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        // Resolve these outside-root URLs before Vite normalizes HTML paths.
        const icons = normalizePath(path.resolve(__dirname, 'src-tauri/icons'));
        return html.replaceAll('../src-tauri/icons/', `/@fs/${icons.replace(/^\//, '')}/`);
      },
    },
  }],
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
        privacy: path.resolve(__dirname, 'site/privacy.html'),
      },
    },
  },
});
