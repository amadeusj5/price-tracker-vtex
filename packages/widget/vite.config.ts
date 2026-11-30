import { transform } from 'esbuild';
import { defineConfig, type Plugin } from 'vite';

// Vite leaves whitespace in ES library output; minify it too so both bundles stay within budget.
function minifyEsOutput(): Plugin {
  return {
    name: 'minify-es-output',
    apply: 'build',
    async generateBundle(outputOptions, bundle) {
      if (outputOptions.format !== 'es') return;
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        const result = await transform(output.code, { minify: true, format: 'esm', target: 'es2020' });
        output.code = result.code;
      }
    },
  };
}

export default defineConfig({
  plugins: [minifyEsOutput()],
  build: {
    lib: {
      entry: 'src/index.ts',
      name: 'PriceTrackerWidget',
      formats: ['es', 'iife'],
      fileName: (format) => (format === 'es' ? 'widget.js' : 'widget.iife.js'),
    },
    target: 'es2020',
    minify: 'esbuild',
  },
  test: {
    environment: 'happy-dom',
    include: ['test/**/*.test.ts'],
  },
});
