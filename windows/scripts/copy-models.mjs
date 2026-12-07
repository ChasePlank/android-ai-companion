// Copies the character models that live at the repository root into windows/models so they are
// packaged with the app. Only the files listed in characters.json are copied.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(root, '..');
const { characters } = JSON.parse(fs.readFileSync(path.join(root, 'characters.json'), 'utf8'));
const dest = path.join(root, 'models');
fs.mkdirSync(dest, { recursive: true });

for (const c of characters) {
  const from = path.join(repoRoot, c.file);
  if (!fs.existsSync(from)) throw new Error(`Model not found: ${from}`);
  fs.copyFileSync(from, path.join(dest, c.file));
  console.log(`Copied ${c.file}`);
}
