import { readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const target = new URL('../../src/identity/vendor/ml-dsa65.js', import.meta.url);
const { outputFiles } = await build({
  stdin: { contents: "export { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';", resolveDir: import.meta.dirname },
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  minify: true,
  write: false,
  legalComments: 'none',
  banner: { js: '/* @noble/post-quantum 0.7.1, MIT. Build: npm ci --prefix tools/qdna-vendor && npm run build --prefix tools/qdna-vendor. See LICENSE.txt beside this module. */' }
});
const source = outputFiles[0].text;
if (process.argv.includes('--check')) {
  if (await readFile(target, 'utf8') !== source) throw Error('The vendored ML-DSA-65 module differs from the locked build.');
} else await writeFile(target, source);
