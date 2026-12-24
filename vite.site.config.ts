import path from 'node:path';
import { defineConfig } from 'vite';
import { policies, sectionIds } from './site/src/i18n/privacy';

export default defineConfig({
  root: path.resolve(__dirname, 'site'),
  publicDir: 'public',
  assetsInclude: ['**/*.glb'],
  server: { host: '127.0.0.1', strictPort: true, fs: { allow: [__dirname] } },
  plugins: [{
    // Keep the policy readable if JS is blocked or a client bundle fails.
    name: 'prerender-privacy',
    transformIndexHtml(html, { filename }) {
      if (path.basename(filename) !== 'privacy.html') return html;
      const copy = policies['zh-CN'];
      const contents = sectionIds.map(id => `<li><a href="#${id}">${copy.sections[id][0]}</a></li>`);
      const article = sectionIds.map((id, i) => {
        const [title, ...paragraphs] = copy.sections[id];
        return `<section id="${id}"><h2>${i + 1}. ${title}</h2>${paragraphs.map(p => `<p>${p}</p>`).join('')}</section>`;
      });
      return html.replace('<h1></h1>', `<h1>${copy.title}</h1>`)
        .replace('</time>', `${copy.date}</time>`)
        .replace('<p></p>', `<p>${copy.intro}</p>`)
        .replace('id="contents"></h2>', `id="contents">${copy.contents}</h2>`)
        .replace('<ol></ol>', `<ol>${contents.join('')}</ol>`)
        .replace('<article></article>', `<article>${article.join('')}</article>`);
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
        feedback: path.resolve(__dirname, 'site/feedback.html'),
        privacy: path.resolve(__dirname, 'site/privacy.html'),
      },
    },
  },
});
