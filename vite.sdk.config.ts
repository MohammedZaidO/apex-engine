import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist-sdk',
    emptyOutDir: false,
    sourcemap: true,
    target: 'es2022',
    lib: {
      entry: 'src/sdk.ts',
      name: 'ApexEngine',
      formats: ['es', 'umd'],
      fileName: (format) => (format === 'es' ? 'apex-engine.esm.js' : 'apex-engine.umd.js'),
    },
  },
});
