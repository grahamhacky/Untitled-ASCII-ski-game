// Bundles the game into one self-contained HTML file: dist/index.html.
// It runs from disk with a double-click; no server is needed.
import * as esbuild from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const watch = process.argv.includes('--watch');
mkdirSync('dist', { recursive: true });

async function build() {
  const res = await esbuild.build({
    entryPoints: ['src/main.js'],
    bundle: true,
    format: 'iife',
    minify: true,
    target: ['es2020'],
    write: false,
    legalComments: 'none',
    alias: { 'three/addons': './node_modules/three/examples/jsm' },
  });
  const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const css = readFileSync('src/style.css', 'utf8');
  const html = readFileSync('src/index.html', 'utf8')
    .replace('/*__CSS__*/', () => css)
    .replace('/*__JS__*/', () => js);
  writeFileSync('dist/index.html', html);
  console.log(`dist/index.html  ${(html.length / 1024).toFixed(0)} KB`);
}

if (watch) {
  const ctx = await esbuild.context({ entryPoints: ['src/main.js'], bundle: true, write: false, plugins: [{ name: 'rebuild', setup(b) { b.onEnd(() => build().catch(console.error)); } }], alias: { 'three/addons': './node_modules/three/examples/jsm' } });
  await ctx.watch();
} else {
  await build();
}
