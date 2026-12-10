import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createTools, ApprovalQueue } from '../server/tools.js';

function setup() {
  delete process.env.GITHUB_TOKEN;
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-')));
  const repo = path.join(root, 'proj');
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  fs.mkdirSync(repo); g('init', '-q', '-b', 'main'); g('config', 'user.email', 'a@b.c'); g('config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n'); g('add', '-A'); g('commit', '-qm', 'init');
  const approvals = new ApprovalQueue(2000);
  const store = { settings: () => ({ tools: { enabled: true, roots: [root], commands: false, githubToken: '' } }), active: () => null };
  return { root, repo, g, approvals, tools: createTools({ store, approvals }) };
}

test('git tools are offered when folders are allowed, even without a GitHub token', () => {
  const { tools } = setup();
  const names = tools.definitions().map((d) => d.function.name);
  assert.ok(names.includes('git_commit') && names.includes('git_push') && !names.includes('github_read'));
});
test('status/diff work without approval; commit needs approval and refuses secrets', async () => {
  const { tools, repo, approvals, g } = setup();
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  assert.match(await tools.run('git_diff', { path: repo }), /\+two/);
  const run = tools.run('git_commit', { path: repo, message: 'change a' });
  while (!approvals.list().length) await new Promise((r) => setTimeout(r, 20));
  approvals.resolve(approvals.list()[0].id, true);
  assert.match(await run, /change a/);
  assert.match(g('log', '--oneline'), /change a/);
  fs.writeFileSync(path.join(repo, '.env'), 'KEY=1\n');
  assert.match(await tools.run('git_commit', { path: repo, message: 'oops' }), /secret/);
});
test('push refuses the default branch before asking for approval', async () => {
  const { tools, repo, approvals } = setup();
  const out = await tools.run('git_push', { path: repo });
  assert.match(out, /default branch/);
  assert.equal(approvals.list().length, 0);
});
test('denied commit leaves nothing staged', async () => {
  const { tools, repo, approvals, g } = setup();
  fs.writeFileSync(path.join(repo, 'b.txt'), 'x\n');
  const run = tools.run('git_commit', { path: repo, message: 'nope' });
  while (!approvals.list().length) await new Promise((r) => setTimeout(r, 20));
  approvals.resolve(approvals.list()[0].id, false);
  assert.match(await run, /denied/);
  assert.equal(g('diff', '--cached', '--name-only').trim(), '');
});
