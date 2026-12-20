import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { CHARACTERS } from '../shared/characters.js';
import { startServer } from '../server/server.js';
import { Store } from '../server/store.js';
import { createResearch, quoteOk, parseItems, domainOf, researchIntent } from '../server/research.js';

const PAGES = {
  'https://helluva.fandom.com/wiki/Loona': 'Loona is a hellhound who works as the receptionist at I.M.P. She is sarcastic and guarded, and she hides how much she cares. Loona loves her pet snakes. She hates being treated like a pet.',
  'https://en.wikipedia.org/wiki/Helluva_Boss': 'Helluva Boss characters: Loona is a sarcastic and guarded hellhound and the receptionist at I.M.P. Blitzo adopted her.',
  'https://www.tvtropes.org/Loona': 'Loona is the receptionist at I.M.P. She secretly hopes for a normal life.',
  'https://archiveofourown.org/works/1': 'Loona is a sweet shy angel in this story.',
};
const web = { cfg: () => ({ enabled: true }), search: async () => Object.keys(PAGES).map((url) => ({ url, title: url })), read: async (u) => `${u}\n\n${PAGES[u]}` };
const llmFor = (hallucinate) => ({ chatOpenAI: async ({ user }) => {
  if (user.includes('fandom.com')) return '```json\n' + JSON.stringify([
    { category: 'personality', claim: 'Loona is sarcastic and guarded', quote: 'She is sarcastic and guarded, and she hides how much she cares.' },
    { category: 'backstory', claim: 'Loona is the receptionist at I.M.P.', quote: 'Loona is a hellhound who works as the receptionist at I.M.P.' },
    { category: 'likes', claim: 'Loona loves her pet snakes', quote: 'Loona loves her pet snakes.' },
    ...(hallucinate ? [{ category: 'backstory', claim: 'Loona was born in Paris', quote: 'Loona was born in Paris in 1999 to a famous chef.' }] : []),
  ]) + '\n```';
  if (user.includes('wikipedia')) return JSON.stringify([{ category: 'personality', claim: 'Loona is a sarcastic and guarded hellhound', quote: 'Loona is a sarcastic and guarded hellhound and the receptionist at I.M.P.' }]);
  if (user.includes('tvtropes')) return JSON.stringify([{ category: 'memory', claim: 'Loona secretly hopes for a normal life', quote: 'She secretly hopes for a normal life.' }]);
  return '[]';
} });
const mkStore = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-')); fs.mkdirSync(path.join(root, 'a')); return { root, store: new Store({ dataDir: path.join(root, 'd'), assetsDir: path.join(root, 'a'), env: {} }) }; };
const waitDone = async (r) => { for (let i = 0; i < 200 && !r.status()?.done; i++) await new Promise((ok) => setTimeout(ok, 10)); return r.status(); };

test('helpers: quotes must be in the page, JSON is parsed leniently, domains group', () => {
  assert.ok(quoteOk('She is  SARCASTIC and guarded, really.', 'is sarcastic and guarded')); assert.ok(!quoteOk('abc', 'something not there at all'));
  assert.equal(parseItems('Sure!\n[{"a":1}]\nDone').length, 1); assert.deepEqual(parseItems('nope'), []);
  assert.equal(domainOf('https://www.en.wikipedia.org/x'), 'wikipedia.org'); assert.equal(domainOf('https://helluva.fandom.com/wiki/A'), 'helluva.fandom.com');
});
test('research: invented quotes dropped, two sites verify, one site stays single, fan sites skipped', async () => {
  const { store } = mkStore(); store.saveSettings({ web: { enabled: true } });
  const r = createResearch({ store, web, llm: llmFor(true), getSettings: () => store.settings() });
  assert.deepEqual(r.start({ char: 'Loona' }).started, true); assert.equal(r.start({ char: 'Loona' }).error, 'A research job is already running');
  const st = await waitDone(r); assert.equal(st.error, ''); const rep = r.report('Loona');
  assert.equal(rep.franchise, 'Loona Helluva Boss'); assert.ok(!rep.items.some((i) => /Paris/.test(i.claim)), 'hallucinated fact must be dropped');
  const sarcastic = rep.items.find((i) => /sarcastic/.test(i.claim)); assert.equal(sarcastic.status, 'verified'); assert.ok(sarcastic.sources.length >= 2 && sarcastic.sources[0].quote);
  assert.equal(rep.items.find((i) => /pet snakes/.test(i.claim)).status, 'single');
  assert.ok(rep.skipped.some((s) => /archiveofourown/.test(s.url) && /fan-made/.test(s.reason)));
  assert.ok(!JSON.stringify(rep.items).includes('shy angel'));
  // apply only what the player kept
  assert.throws(() => r.apply('Loona', { ids: [] }), /at least one/);
  const keep = rep.items.filter((i) => i.status === 'verified').map((i) => i.id);
  r.apply('Loona', { ids: keep, baseline: 'annoyed', volatility: 1.2 });
  const p = store.personalityFor('Loona'); assert.match(p.persona, /sarcastic/); assert.doesNotMatch(p.persona, /pet snakes/); assert.match(p.persona, /stay vague in character/);
  assert.equal(p.mood.baseline, 'annoyed'); assert.ok(p.provenance.sources.some((u) => /fandom/.test(u)));
});
test('research: needs a franchise for unknown characters; fan versions need a description, link or location; web off is refused', async () => {
  const { store } = mkStore(); store.saveSettings({ web: { enabled: true } });
  const r = createResearch({ store, web, llm: llmFor(false), getSettings: () => store.settings() });
  assert.equal(r.start({ char: 'Fexa' }).needs, 'hint'); assert.equal(r.start({ char: 'Loona', fan: { label: 'x' } }).needs, 'fan');
  const fanPage = { ...web, read: async (u) => `${u}\n\n${u === 'https://example.org/my-loona' ? 'My Loona is a cheerful baker who loves rainy days and never swears.' : PAGES[u] ?? ''}` };
  const llm = { chatOpenAI: async ({ user }) => (user.includes('cheerful baker') ? JSON.stringify([{ category: 'personality', claim: 'Cheerful and never swears', quote: 'a cheerful baker who loves rainy days and never swears' }]) : '[]') };
  const r2 = createResearch({ store, web: fanPage, llm, getSettings: () => store.settings() });
  assert.ok(r2.start({ char: 'Fexa', fan: { label: 'Baker AU', link: 'https://example.org/my-loona' } }).started); await waitDone(r2);
  const rep = r2.report('Fexa'); assert.equal(rep.variant, 'fan:Baker AU'); assert.equal(rep.items[0].status, 'player'); assert.equal(rep.items[0].origin, 'fan');
  r2.apply('Fexa', { ids: [rep.items[0].id] }); assert.match(store.personalityFor('Fexa').persona, /Baker AU/);
  store.saveSettings({ web: { enabled: false } }); assert.match(createResearch({ store, web: { ...web, cfg: () => ({ enabled: false }) }, llm, getSettings: () => store.settings() }).start({ char: 'Loona' }).error, /turned off/);
});
test('chat intent detection', () => {
  assert.ok(researchIntent('search the web for your personality and build it'));
  assert.equal(researchIntent("research Fexa's personality, she is from Five Nights in Anime.").hint, 'Five Nights in Anime');
  assert.ok(researchIntent('build her personality from a fan version: she is a cheerful baker, loves rainy days, and never swears at anyone at all').fan.description.includes('cheerful baker'));
  assert.ok(researchIntent('use the fanmade version at https://example.org/x and build her personality').fan.link);
  assert.equal(researchIntent('how are you today'), null); assert.equal(researchIntent('what is your personality like?'), null);
});

function glb() {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, nodes: [{ name: 'Head' }], meshes: [{}] })); const j = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const h = Buffer.alloc(20); h.write('glTF', 0, 'latin1'); h.writeUInt32LE(2, 4); h.writeUInt32LE(20 + j.length, 8); h.writeUInt32LE(j.length, 12); h.writeUInt32LE(0x4e4f534a, 16); return Buffer.concat([h, j]);
}
test('server: chat asks for research, review report, apply, export', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rv-')); const assets = path.join(root, 'a'); fs.mkdirSync(assets);
  fs.writeFileSync(path.join(assets, 'persona.md'), '---\ndescription: d\n---\nI am Roxanne.'); fs.writeFileSync(path.join(assets, 'memory.md'), '');
  const dist = path.join(root, 'dist'); fs.mkdirSync(dist); fs.writeFileSync(path.join(dist, 'index.html'), 'ok');
  for (const c of CHARACTERS) fs.writeFileSync(path.join(root, c.file), glb());
  const store = new Store({ dataDir: path.join(root, 'd'), assetsDir: assets, env: {} });
  store.saveSettings({ web: { enabled: true }, art: { enabled: false }, activeModel: CHARACTERS.find((c) => c.name === 'Loona').file });
  const seen = []; const base = llmFor(false);
  const llm = { chatOpenAI: async (a) => { if (a.system.startsWith('You extract facts')) return base.chatOpenAI(a); seen.push(a.system); return 'On it.'; },
    completeOpenAI: async ({ messages }) => { seen.push(messages[0].content); return { content: 'On it.' }; } };
  const { server, port } = await startServer({ store, distDir: dist, modelsDir: root, llm, webImpl: web });
  const call = (m, p, b) => fetch(`http://127.0.0.1:${port}${p}`, { method: m, headers: { 'X-Companion': '1', 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  const first = await call('POST', '/api/chat', { message: 'search the web for your personality and build it from the show' }); assert.equal(first.status, 200, JSON.stringify(await first.json()));
  assert.match(seen.at(-1), /background search has started/, seen.at(-1).slice(-700));
  let rep; for (let i = 0; i < 200; i++) { rep = (await (await call('GET', '/api/research')).json()); if (rep.job?.done) break; await new Promise((ok) => setTimeout(ok, 10)); }
  assert.equal(rep.report.franchise, 'Loona Helluva Boss'); assert.ok(rep.report.items.length >= 3);
  const ids = rep.report.items.filter((i) => i.status === 'verified').map((i) => i.id);
  const ap = await (await call('POST', '/api/research/apply', { ids, baseline: 'annoyed', volatility: 1.1 })).json(); assert.equal(ap.ok, true);
  await call('POST', '/api/chat', { message: 'hello' }); assert.match(seen.at(-1), /Stay true to your canon personality/); assert.match(seen.at(-1), /sarcastic and guarded/);
  const ex = await call('GET', '/api/personality/export'); assert.match(await ex.text(), /^---\nname: Loona\nbaseline: annoyed/);
  assert.equal((await call('POST', '/api/research/apply', { ids: [] })).status, 400);
  await call('DELETE', '/api/research'); assert.equal((await (await call('GET', '/api/research')).json()).report, null);
  server.closeAllConnections(); server.close();
});
