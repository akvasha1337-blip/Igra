import { defineConfig } from 'vite';

// Relative base so the build works from GitHub Pages subpaths, artifacts and Capacitor/Electron file:// shells.
export default defineConfig({
  base: './',
  build: { target: 'es2020', chunkSizeWarningLimit: 900 },
  test: { environment: 'node' },
} as any);
