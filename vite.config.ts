import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const root = import.meta.dirname;

export default defineConfig({
  // the downloaded car models live in ./assets and are served from the site root
  publicDir: 'assets',
  build: {
    rollupOptions: {
      input: {
        main: resolve(root, 'index.html'),
        maps: resolve(root, 'maps-demo.html'),
      },
    },
  },
});
