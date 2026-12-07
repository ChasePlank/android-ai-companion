import test from 'node:test';
import assert from 'node:assert/strict';
import { StreamCleaner, SentenceChunker, extractRemember, extractActions, finalizeReply, stripThink, limitText, stripFrontmatter, speakable } from '../src/core/text.js';

const run = (chunks) => {
  const c = new StreamCleaner(); let out = ''; const actions = [];
  for (const ch of chunks) { out += c.push(ch); actions.push(...c.drainActions()); }
  out += c.finish();
  return { out, actions };
};

test('stream cleaner passes plain text through', () => {
  assert.equal(run(['Hello ', 'there.']).out, 'Hello there.');
});

test('stream cleaner hides a memory tag split across chunks', () => {
  const r = run(['Sure. [REM', 'EMBER: likes carrot', ' cake] Anything else?']);
  assert.equal(r.out, 'Sure.  Anything else?');
});

test('stream cleaner extracts action tags split across chunks, in order', () => {
  const r = run(['Yes [A', 'CT: nod] and ', '[ACT: look_left]no.']);
  assert.equal(r.out, 'Yes  and no.');
  assert.deepEqual(r.actions, ['nod', 'look_left']);
});

test('stream cleaner hides think blocks even when split', () => {
  const r = run(['<thi', 'nk>planning', ' stuff</thi', 'nk>\n\nHi!']);
  assert.equal(r.out, 'Hi!');
});

test('stream cleaner does not eat an ordinary bracket or less-than', () => {
  assert.equal(run(['a [note] b < c']).out, 'a [note] b < c');
  assert.equal(run(['see [REMEMBER', ' to bring it\nok']).out, 'see [REMEMBER to bring it\nok');
});

test('stream cleaner flushes a held prefix at the end', () => {
  assert.equal(run(['cost is 5 <']).out, 'cost is 5 <');
});

test('final reply parsing', () => {
  const r = finalizeReply('<think>x</think>Okay [ACT: nod] I will. [REMEMBER: Chase prefers short answers]');
  assert.equal(r.clean, 'Okay I will.');
  assert.deepEqual(r.notes, ['Chase prefers short answers']);
  assert.deepEqual(r.actions, ['nod']);
});

test('remember keeps at most three distinct notes', () => {
  const { notes } = extractRemember('[REMEMBER: aaa] [REMEMBER: aaa] [REMEMBER: bbb] [REMEMBER: ccc] [REMEMBER: ddd]');
  assert.deepEqual(notes, ['aaa', 'bbb', 'ccc']);
});

test('actions: at most three, tags removed', () => {
  const r = extractActions('[ACT: nod][ACT: shake][ACT: blink][ACT: squint] hi');
  assert.equal(r.actions.length, 3);
  assert.equal(r.clean, 'hi');
});

test('stripThink handles unterminated think', () => {
  assert.equal(stripThink('Answer<think>never closes'), 'Answer');
});

test('limitText keeps the end when asked', () => {
  const text = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
  const out = limitText(text, 500, true);
  assert.ok(out.length <= 520);
  assert.ok(out.startsWith('line 0'));
  assert.ok(out.endsWith('line 199'));
  assert.ok(out.includes('\n...\n'));
});

test('front matter is stripped', () => {
  assert.equal(stripFrontmatter('---\ndescription: "x"\n---\nBody\n\n\n\nMore'), 'Body\n\nMore');
});

test('sentence chunker splits streamed text', () => {
  const c = new SentenceChunker(8);
  assert.deepEqual(c.push('Hello there. How are'), ['Hello there.']);
  assert.deepEqual(c.push(' you today? Fine'), ['How are you today?']);
  assert.deepEqual(c.flush(), ['Fine']);
});

test('speakable drops asterisk actions and markdown noise', () => {
  assert.equal(speakable('*smiles* Hello `world`  # ok'), 'Hello world ok');
});
