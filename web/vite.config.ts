import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here('.'),
  envDir: here('.'),
  plugins: [react()],
  resolve: { alias: { '@backend': here('./src/backend/index.ts'), '@cbtransport': here('./src/catbomb/transport.ts') } },
  // صفحتان: صكّها (index.html) وقنبلة القط (catbomb.html) بلا أي مساس بكود صكّها
  build: { outDir: 'dist', emptyOutDir: true, rollupOptions: { input: { main: here('./index.html'), catbomb: here('./catbomb.html') } } },
});
