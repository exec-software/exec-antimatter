import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron';
import renderer from 'vite-plugin-electron-renderer';

export default defineConfig({
  plugins: [
    react(),
    electron([
      {
        entry: '../../src/main/index.ts',
        vite: {
          build: {
            outDir: '../../dist-electron/main',
            rollupOptions: {
              // node-pty is a native module: bundling it would swallow the .node binary it
              // loads at runtime, so it stays a require() against node_modules.
              //
              // bufferutil and utf-8-validate are ws's optional native speedups. ws requires
              // them inside a try/catch and falls back to its JavaScript path, so leaving them
              // unresolved is correct — bundling refuses outright if they are not listed here.
              external: ['electron', 'node-pty', 'bufferutil', 'utf-8-validate'],
            },
          },
        },
      },
      {
        entry: '../../src/preload/index.ts',
        onstart(args) {
          args.reload();
        },
        vite: {
          build: {
            outDir: '../../dist-electron/preload',
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        // Antimatter's own MCP server. It runs as its own process, spawned by the main process,
        // so it is bundled separately and never imports electron.
        entry: '../../mcp/server.ts',
        vite: {
          build: {
            outDir: '../../dist-electron/mcp',
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
    ]),
    renderer(),
  ],
  root: 'renderer/src',
  build: {
    outDir: 'dist-electron',
  },
});
