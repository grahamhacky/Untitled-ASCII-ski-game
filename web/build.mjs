// Bundles the game into one self-contained HTML file: dist/index.html.
// It runs from disk with a double-click; no server is needed.
import * as esbuild from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const watch = process.argv.includes('--watch');

// The fonts (SIL Open Font License) are embedded in the page, so the game
// never fetches anything: it works the same offline and in the desktop app.
function fontFaces() {
  const faces = [];
  const add = (family, pkg, file, weight, style) => {
    const b64 = readFileSync(`node_modules/@fontsource/${pkg}/files/${file}`).toString('base64');
    faces.push(`@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${b64}) format('woff2');}`);
  };
  for (const w of [500, 600, 700, 800]) {
    for (const st of ['normal', 'italic']) add('Barlow Condensed', 'barlow-condensed', `barlow-condensed-latin-${w}-${st}.woff2`, w, st);
  }
  for (const w of [400, 500, 600, 700]) add('Inter', 'inter', `inter-latin-${w}-normal.woff2`, w, 'normal');
  return faces.join('\n') + '\n';
}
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
  const css = fontFaces() + readFileSync('src/style.css', 'utf8');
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
