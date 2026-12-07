// Copies the few three.js modules the renderer needs into renderer/vendor/three so the packaged
// app does not depend on node_modules at runtime. Follows relative imports recursively.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(root, 'node_modules', 'three');
const to = path.join(root, 'renderer', 'vendor', 'three');

const entries = [
  'build/three.module.js',
  'examples/jsm/loaders/GLTFLoader.js',
  'examples/jsm/controls/OrbitControls.js',
];

const seen = new Set();
function copy(rel) {
  if (seen.has(rel)) return;
  seen.add(rel);
  const src = path.join(from, rel);
  const text = fs.readFileSync(src, 'utf8');
  const dest = path.join(to, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text);
  for (const m of text.matchAll(/from\s+'(\.[^']+)'/g)) copy(path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1])));
}

if (!fs.existsSync(from)) throw new Error('Run "npm install" first: node_modules/three is missing.');
fs.rmSync(to, { recursive: true, force: true });
entries.forEach(copy);
console.log(`Vendored ${seen.size} three.js files into renderer/vendor/three`);
