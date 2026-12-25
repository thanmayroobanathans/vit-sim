// Production build: one minified, tree-shaken game bundle plus only the files the game loads at runtime.
//
//   npm i --no-save esbuild@0.24 && node tools/build_site.mjs [outDir=_site] [buildId]
//
// Used by the GitHub Pages deploy and by the Android and Windows app builds (they wrap the same folder).
// The dev setup (index.html + src/ through the import map, tools/serve.py) stays exactly as it is.
//   - src/main.js and three.js (vendor/) -> game-<hash>.js, minified, modules three never uses dropped
//   - index.html: the import map goes, the bundle is preloaded with the map data, so both download in parallel
//   - data/: the campus, its names, styles and props, and the detail textures; never raw/ or dem/ (build inputs)
//   - sw.js gets the build id, so each release has its own offline cache
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(root, '_site'));
const buildId = (process.argv[3] || process.env.GITHUB_SHA || String(Date.now())).slice(0, 12);
const DATA = ['vit.json', 'vit-names.json', 'vit-style.json', 'vit-props.json', 'tex'];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// 'three' and 'three/addons/...' resolve to the vendored copy, exactly as the import map does in dev
const vendorThree = {
  name: 'vendor-three',
  setup(b) {
    b.onResolve({ filter: /^three$/ }, () => ({ path: path.join(root, 'vendor/three/three.module.min.js') }));
    b.onResolve({ filter: /^three\/addons\// }, a => ({ path: path.join(root, 'vendor/three/addons', a.path.slice('three/addons/'.length)) }));
  },
};
const res = await build({
  entryPoints: { game: path.join(root, 'src/main.js'), real: path.join(root, 'src/real/real.js') }, bundle: true, minify: true, format: 'esm', target: 'es2022',
  outdir: out, entryNames: '[name]-[hash]', plugins: [vendorThree], metafile: true, legalComments: 'none', logLevel: 'warning',
});
const outs = Object.keys(res.metafile.outputs).map(f => path.basename(f));
const bundle = outs.find(f => /^game-.*\.js$/.test(f)), realBundle = outs.find(f => /^real-.*\.js$/.test(f));

let html = readFileSync(path.join(root, 'index.html'), 'utf8');
html = html.replace(/<!-- three\.js r170[^>]*-->\s*/, '').replace(/<script type="importmap">[\s\S]*?<\/script>\s*/, '');
const preload = `<link rel="modulepreload" href="${bundle}">\n<link rel="preload" href="data/vit.json" as="fetch" crossorigin>\n`;
html = html.replace('</head>', `${preload}</head>`);
if (!html.includes('src="src/main.js"')) throw new Error('index.html: main script tag not found');
html = html.replace('<script type="module" src="src/main.js"></script>', `<script type="module" src="${bundle}"></script>`);
writeFileSync(path.join(out, 'index.html'), html);

// Real 3D page: same treatment. A Google Maps key is injected only if the deploy has one (repo secret
// GOOGLE_MAPS_KEY, referrer-restricted to the site); otherwise players paste their own key on the page.
let real = readFileSync(path.join(root, 'real.html'), 'utf8');
real = real.replace(/<!-- three\.js r170[^>]*-->\s*/, '').replace(/<script type="importmap">[\s\S]*?<\/script>\s*/, '');
if (!real.includes('src="src/real/real.js"')) throw new Error('real.html: main script tag not found');
const gkey = (process.env.GOOGLE_MAPS_KEY || '').trim();
const inject = /^[A-Za-z0-9_-]{20,}$/.test(gkey) ? `<script>window.VITSIM_GMAPS_KEY=${JSON.stringify(gkey)};</script>\n` : '';
real = real.replace('<script type="module" src="src/real/real.js"></script>', `${inject}<script type="module" src="${realBundle}"></script>`);
writeFileSync(path.join(out, 'real.html'), real);
cpSync(path.join(root, 'vendor/three/addons/libs/draco/gltf'), path.join(out, 'vendor/three/addons/libs/draco/gltf'), { recursive: true });
cpSync(path.join(root, 'vendor/3d-tiles/LICENSE'), path.join(out, '3D-TILES-RENDERER-LICENSE.txt'));

mkdirSync(path.join(out, 'data'));
for (const f of DATA) cpSync(path.join(root, 'data', f), path.join(out, 'data', f), { recursive: true });
cpSync(path.join(root, 'icons'), path.join(out, 'icons'), { recursive: true, filter: f => !f.endsWith('icon-1024.png') });
cpSync(path.join(root, 'manifest.webmanifest'), path.join(out, 'manifest.webmanifest'));
cpSync(path.join(root, 'og.jpg'), path.join(out, 'og.jpg'));                       // link-preview image
writeFileSync(path.join(out, 'sw.js'), readFileSync(path.join(root, 'sw.js'), 'utf8').replace("const VERSION = 'dev';", `const VERSION = '${buildId}';`));
cpSync(path.join(root, 'vendor/three/LICENSE'), path.join(out, 'THREE-LICENSE.txt'));
writeFileSync(path.join(out, '.nojekyll'), '');

// size report: raw and gzipped (GitHub Pages serves gzip)
const walk = d => readdirSync(d).flatMap(f => { const p = path.join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
let raw = 0, gz = 0;
const rows = walk(out).map(p => {
  const b = readFileSync(p), z = /\.(js|json|html|webmanifest|txt)$/.test(p) ? gzipSync(b, { level: 9 }).length : b.length;
  raw += b.length; gz += z;
  return [path.relative(out, p), b.length, z];
}).sort((a, b) => b[2] - a[2]);
for (const [f, r, z] of rows.slice(0, 12)) console.log(`${(z / 1024).toFixed(0).padStart(6)} KB gz ${(r / 1024).toFixed(0).padStart(6)} KB  ${f}`);
console.log(`total: ${(raw / 1048576).toFixed(2)} MB raw, ${(gz / 1048576).toFixed(2)} MB over the wire  (build ${buildId}, ${bundle}, ${realBundle}${inject ? ', Google key injected' : ''})`);
