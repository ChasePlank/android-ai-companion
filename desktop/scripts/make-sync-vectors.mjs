// Regenerates test/sync-vectors.json from the JS engine. The Kotlin port is tested against the same file.
import { merge3, mergeJsonl, newestWins } from '../server/sync.js';
import { writeFileSync } from 'node:fs';
const m = [
  ['both append', 'a\nb\n', 'a\nb\nL\n', 'a\nb\nR\n'],
  ['both append same', 'a\nb\n', 'a\nb\nX\n', 'a\nb\nX\n'],
  ['different line edits', 'a\nb\nc\n', 'a\nB\nc\n', 'a\nb\nC\n'],
  ['same edit', 'a\nb\nc\n', 'a\nB\nc\n', 'a\nB\nc\n'],
  ['conflicting edit', 'a\nb\nc\n', 'a\nL\nc\n', 'a\nR\nc\n'],
  ['delete vs append', 'a\nb\n', 'a\n', 'a\nb\nR\n'],
  ['empty base', '', 'x\n', 'y\n'],
  ['local append remote early edit', 'a\nb\n', 'a\nb\nL\n', 'A\nb\n'],
  ['no trailing newline', 'a\nb', 'a\nb\nL', 'A\nb'],
  ['blank lines kept', 'a\n\nb\n', 'a\n\nb\nL\n', 'a\n\nb\nR\n'],
  ['insert in middle both', 'a\nb\nc\nd\n', 'a\nb\nL\nc\nd\n', 'a\nb\nc\nR\nd\n'],
].map(([name, base, local, remote]) => ({ name, base, local, remote, ...merge3(base, remote, local) }));
const j = [
  ['union', '{"id":"2","ts":2}\n{"id":"1","ts":1}\n', '{"id":"3","ts":3}\n{"id":"2","ts":2}\n'],
  ['empty one side', '', '{"id":"1","ts":1}\n'],
  ['opaque lines', 'x\n', 'y\nx\n'],
].map(([name, a, b]) => ({ name, a, b, out: mergeJsonl(a, b) }));
const w = [
  ['local newer', '{"updatedAt": 20, "a": 1}', '{"updatedAt": 10}'],
  ['remote newer', '{"updatedAt": 5}', '{"updatedAt": 9, "b": 2}'],
  ['tie keeps remote', '{"updatedAt":7,"x":1}', '{"updatedAt":7,"x":2}'],
  ['missing stamp loses', '{"x":1}', '{"updatedAt":1}'],
].map(([name, local, remote]) => ({ name, local, remote, out: newestWins(local, remote).text }));
writeFileSync(new URL('../test/sync-vectors.json', import.meta.url), JSON.stringify({ merge3: m, jsonl: j, newest: w }, null, 1) + '\n');
console.log(m.length, 'merge vectors,', j.length, 'jsonl vectors');
