// Bundles the renderer (three.js + shared modules) into dist/ with esbuild and copies static files.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
fs.rmSync(dist, { recursive: true, force: true }); fs.mkdirSync(dist, { recursive: true });
await build({ entryPoints: [path.join(root, 'renderer/app.js')], bundle: true, format: 'iife', outfile: path.join(dist, 'app.js'), minify: false, sourcemap: false, target: 'chrome120', logLevel: 'info' });
for (const f of ['index.html', 'style.css']) fs.copyFileSync(path.join(root, 'renderer', f), path.join(dist, f));
fs.writeFileSync(path.join(dist, 'build.json'), JSON.stringify({ commit: (process.env.GITHUB_SHA || 'local').slice(0, 7), built: new Date().toISOString() }));
