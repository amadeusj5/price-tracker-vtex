// Prints minified and gzipped sizes of the build; fails above the 85 KB budget.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const BUDGET_BYTES = 85 * 1024;
let failed = false;
for (const file of ['dist/widget.js', 'dist/widget.iife.js']) {
  const bytes = readFileSync(new URL(`../${file}`, import.meta.url));
  const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
  console.log(`${file}: ${kb(bytes.length)} minified, ${kb(gzipSync(bytes).length)} gzip`);
  if (bytes.length > BUDGET_BYTES) failed = true;
}
if (failed) {
  console.error('Widget exceeds the 85 KB minified budget');
  process.exit(1);
}
