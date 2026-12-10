// Tools the agent can call: browse files in folders YOU allow, read GitHub, edit memory, and (only with
// your approval each time) write files, run commands, and commit to GitHub.
//
// Safety model
//  - Reads are limited to the allowed roots. Paths are resolved with realpath, so symlinks and `..`
//    cannot escape. Secret-looking files (.env, keys, .git/config...) are never readable or writable.
//  - Anything that changes something outside memory needs an explicit approve click; the request shows
//    exactly what will happen. No answer for 5 minutes = denied. Stopping a reply denies everything pending.
//  - Tool output is untrusted data (a file or repo can contain instructions); the system prompt says so,
//    and approvals are the backstop.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const MAX_READ_BYTES = 200_000, MAX_WRITE_BYTES = 500_000, MAX_RESULT = 20_000;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.gradle', '.cxx', '__pycache__', 'release']);
const SECRET = /(^|[\\/])(\.env(\..*)?|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|p12|pfx|keystore|jks)|\.npmrc|\.netrc|\.pypirc|credentials(\.json)?|sync_token\.txt)$|(^|[\\/])\.ssh[\\/]|(^|[\\/])\.git[\\/]config$/i;

export class ApprovalQueue {
  constructor(timeoutMs = 300_000) { this.pending = new Map(); this.timeoutMs = timeoutMs; }
  request(tool, summary) {
    const id = randomUUID();
    return new Promise((resolve) => {
      const t = setTimeout(() => this.resolve(id, false), this.timeoutMs);
      this.pending.set(id, { id, tool, summary, resolve, t });
    });
  }
  list() { return [...this.pending.values()].map(({ id, tool, summary }) => ({ id, tool, summary })); }
  resolve(id, allow) { const p = this.pending.get(id); if (!p) return false; clearTimeout(p.t); this.pending.delete(id); p.resolve(!!allow); return true; }
  denyAll() { for (const id of [...this.pending.keys()]) this.resolve(id, false); }
}

const inside = (root, target) => { const r = path.relative(root, target); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const cap = (s, n = MAX_RESULT) => (s.length > n ? s.slice(0, n) + `\n…[truncated ${s.length - n} chars]` : s);
const isBinary = (buf) => buf.subarray(0, 4096).includes(0);
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const GH_PATH = (p) => { if (typeof p !== 'string' || p.includes('..') || p.startsWith('/') || p.includes('\\')) throw new Error('Bad path'); return p.split('/').map(encodeURIComponent).join('/'); };
const BRANCH = /^[A-Za-z0-9_./-]{1,100}$/;

const WEB_UA = 'Mozilla/5.0 (compatible; RoxanneCompanion/1.0)';
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(1[6-9]|2\d|3[01])\..*|\[?(::1?|fe80:.*|f[cd][0-9a-f]{2}:.*)\]?)$/i;
/** Only public http(s) pages; the model can never point the fetch at this machine or the local network. */
export function publicUrl(raw) {
  let u; try { u = new URL(String(raw)); } catch { throw new Error('Bad URL'); }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw new Error('Only plain http(s) URLs are allowed');
  if (PRIVATE_HOST.test(u.hostname) || !u.hostname.includes('.') && !u.hostname.startsWith('[')) throw new Error('That address is not public');
  return u.toString();
}
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ');
export function htmlToText(h) {
  return decode(h.replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, ' ').replace(/<\/(p|div|li|h\d|tr|br)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}
export function parseSearch(html) {
  const out = []; const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi; let m;
  while ((m = re.exec(html)) && out.length < 6) {
    let href = decode(m[1]); const q = /[?&]uddg=([^&]+)/.exec(href); if (q) href = decodeURIComponent(q[1]); if (href.startsWith('//')) href = 'https:' + href;
    const rest = html.slice(re.lastIndex); const next = rest.search(/class="result__a"/); const sn = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i.exec(next < 0 ? rest : rest.slice(0, next));
    out.push(`${out.length + 1}. ${htmlToText(m[2])}\n   ${href}\n   ${sn ? htmlToText(sn[1]) : ''}`);
  }
  return out.join('\n');
}

export function createTools({ store, approvals, fetchImpl = fetch, spawnImpl = spawn }) {
  const cfg = () => store.settings().tools;
  const roots = () => (cfg().roots ?? []).filter((r) => typeof r === 'string' && path.isAbsolute(r)).flatMap((r) => { try { return [fs.realpathSync(r)]; } catch { return []; } });
  const ghToken = () => cfg().githubToken || process.env.GITHUB_TOKEN || '';

  /** Resolves a user/model path to a real path inside an allowed root. `create` permits a not-yet-existing leaf. */
  function safePath(p, { create = false } = {}) {
    const rs = roots(); if (!rs.length) throw new Error('No folders are allowed. Add one in Settings → Agent tools.');
    if (typeof p !== 'string' || !p || p.includes('\0')) throw new Error('Bad path');
    const abs = path.isAbsolute(p) ? path.normalize(p) : path.resolve(rs[0], p);
    let real;
    if (fs.existsSync(abs)) real = fs.realpathSync(abs);
    else if (create) { let up = path.dirname(abs); while (!fs.existsSync(up)) { const n = path.dirname(up); if (n === up) break; up = n; } real = path.join(fs.realpathSync(up), path.relative(up, abs)); }
    else throw new Error(`Not found: ${p}`);
    if (!rs.some((r) => inside(r, real))) throw new Error('Path is outside the allowed folders');
    if (SECRET.test(real)) throw new Error('That file looks like a secret and is off limits');
    return real;
  }

  const gh = async (method, url, body) => {
    const t = ghToken(); if (!t) throw new Error('No GitHub token set');
    const res = await fetchImpl(`https://api.github.com${url}`, { method, headers: { Authorization: `Bearer ${t}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (!res.ok) throw new Error(`GitHub ${method} ${url} -> ${res.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : {};
  };
  const ask = async (tool, summary) => { if (!(await approvals.request(tool, summary))) throw new Error('The user denied this action'); };

  const repoDir = (p) => { const d = safePath(p); if (!fs.existsSync(path.join(d, '.git'))) throw new Error('Not a git repository (clone it first)'); return d; };
  /** Runs git without a shell. The GitHub token (if any) is passed for this one call as an HTTP header, so it is never written to disk. */
  function git(args, cwd, { auth = false, timeout = 60_000 } = {}) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|HOME|USERPROFILE|SystemRoot|ComSpec|TEMP|TMP|LANG|APPDATA|LOCALAPPDATA)$/i.test(k)));
    env.GIT_TERMINAL_PROMPT = '0'; env.GIT_CONFIG_NOSYSTEM = '1';
    const pre = []; const t = ghToken(); if (auth && t) pre.push('-c', `http.https://github.com/.extraheader=AUTHORIZATION: basic ${Buffer.from('x-access-token:' + t).toString('base64')}`);
    return new Promise((resolve) => { let out = ''; const c = spawnImpl('git', [...pre, ...args], { cwd, env, windowsHide: true });
      const kill = setTimeout(() => { c.kill(); out += '\n[timed out]'; }, timeout);
      const add = (d) => { if (out.length < 40_000) out += d; }; c.stdout?.on('data', add); c.stderr?.on('data', add);
      c.on('error', (e) => { clearTimeout(kill); resolve({ ok: false, out: 'git could not start: ' + e.message }); });
      c.on('close', (code) => { clearTimeout(kill); resolve({ ok: code === 0, out: out.split(t || '\u0000').join('***').trim() }); }); });
  }
  const defs = {
    // ---------------- files ----------------
    list_dir: { group: 'files', description: 'List a directory inside the allowed folders.', params: { path: { type: 'string', description: 'Directory path (absolute, or relative to the first allowed folder). Use "." for the root.' } }, required: ['path'],
      run: ({ path: p }) => { const d = safePath(p); const out = fs.readdirSync(d, { withFileTypes: true }).slice(0, 300).map((e) => { let size = ''; try { if (e.isFile()) size = ` ${fs.statSync(path.join(d, e.name)).size}B`; } catch { /* ignore */ } return `${e.isDirectory() ? 'dir ' : 'file'} ${e.name}${size}`; }); return `${d}\n${out.join('\n')}`; } },
    read_file: { group: 'files', description: 'Read a text file (200KB max). Optionally a line range.', params: { path: { type: 'string' }, start_line: { type: 'integer' }, max_lines: { type: 'integer' } }, required: ['path'],
      run: ({ path: p, start_line = 1, max_lines = 400 }) => { const f = safePath(p); const st = fs.statSync(f); if (!st.isFile()) throw new Error('Not a file'); if (st.size > MAX_READ_BYTES * 5) throw new Error('File too large'); const buf = fs.readFileSync(f); if (isBinary(buf)) throw new Error('Binary file'); const lines = buf.toString('utf8').split('\n'); const s = Math.max(1, start_line | 0), n = Math.min(Math.max(1, max_lines | 0), 2000); return cap(lines.slice(s - 1, s - 1 + n).map((l, i) => `${s + i}: ${l}`).join('\n'), MAX_READ_BYTES) + (s - 1 + n < lines.length ? `\n…[${lines.length} lines total]` : ''); } },
    search_text: { group: 'files', description: 'Search text files under a directory for a string (or regex).', params: { query: { type: 'string' }, path: { type: 'string' }, regex: { type: 'boolean' } }, required: ['query'],
      run: ({ query, path: p = '.', regex = false }) => {
        const base = safePath(p); let re; try { re = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); } catch { throw new Error('Bad regex'); }
        const hits = []; let files = 0;
        const walk = (d) => { if (hits.length >= 100 || files > 3000) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (hits.length >= 100 || files > 3000) return; const full = path.join(d, e.name); if (e.isSymbolicLink()) continue; if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(full); } else if (e.isFile() && !SECRET.test(full)) { let st; try { st = fs.statSync(full); } catch { continue; } if (st.size > 1_000_000) continue; files++; const buf = fs.readFileSync(full); if (isBinary(buf)) continue; buf.toString('utf8').split('\n').forEach((l, i) => { if (hits.length < 100 && re.test(l)) hits.push(`${path.relative(base, full) || e.name}:${i + 1}: ${l.trim().slice(0, 200)}`); }); } } };
        if (fs.statSync(base).isDirectory()) walk(base); else throw new Error('Not a directory');
        return hits.length ? hits.join('\n') : 'No matches'; } },
    write_file: { group: 'files', approval: true, description: 'Create or overwrite a text file. The user must approve.', params: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'],
      run: async ({ path: p, content }) => { if (typeof content !== 'string' || Buffer.byteLength(content) > MAX_WRITE_BYTES) throw new Error('Content missing or too large'); const f = safePath(p, { create: true }); const exists = fs.existsSync(f); await ask('write_file', `${exists ? 'OVERWRITE' : 'CREATE'} ${f} (${Buffer.byteLength(content)} bytes)\n---\n${content.slice(0, 1500)}${content.length > 1500 ? '\n…' : ''}`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); return `Wrote ${f}`; } },
    edit_file: { group: 'files', approval: true, description: 'Replace one exact, unique piece of text in a file. The user must approve.', params: { path: { type: 'string' }, old: { type: 'string' }, new: { type: 'string' } }, required: ['path', 'old', 'new'],
      run: async ({ path: p, old, new: neu }) => { const f = safePath(p); const text = fs.readFileSync(f, 'utf8'); const n = old ? text.split(old).length - 1 : 0; if (n !== 1) throw new Error(n === 0 ? 'Text to replace was not found' : `Text to replace appears ${n} times; include more context`); await ask('edit_file', `EDIT ${f}\n--- remove\n${old.slice(0, 1200)}\n--- add\n${String(neu).slice(0, 1200)}`); fs.writeFileSync(f, text.replace(old, () => neu)); return `Edited ${f}`; } },
    run_command: { group: 'commands', approval: true, description: 'Run a shell command in an allowed folder (60s limit). The user must approve every command.', params: { command: { type: 'string' }, cwd: { type: 'string' } }, required: ['command'],
      run: async ({ command, cwd = '.' }, ctx) => {
        if (typeof command !== 'string' || !command.trim() || command.length > 2000) throw new Error('Bad command'); const dir = safePath(cwd);
        await ask('run_command', `RUN in ${dir}\n$ ${command}`);
        const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|HOME|USERPROFILE|SystemRoot|ComSpec|TEMP|TMP|LANG|APPDATA|LOCALAPPDATA|JAVA_HOME|ANDROID_HOME)$/i.test(k)));
        return await new Promise((resolve) => { let out = ''; const c = spawnImpl(command, { cwd: dir, shell: true, env, windowsHide: true }); const kill = setTimeout(() => { c.kill(); out += '\n[timed out after 60s]'; }, 60_000); ctx?.signal?.addEventListener('abort', () => c.kill()); const add = (d) => { if (out.length < MAX_RESULT * 2) out += d; }; c.stdout?.on('data', add); c.stderr?.on('data', add); c.on('close', (code) => { clearTimeout(kill); resolve(cap(out) + `\n[exit ${code}]`); }); c.on('error', (e) => { clearTimeout(kill); resolve(`Failed to start: ${e.message}`); }); }); } },
    // ---------------- github ----------------
    github_list_repos: { group: 'github', description: 'List repositories the GitHub token can access.', params: {}, required: [],
      run: async () => (await gh('GET', '/user/repos?per_page=100&sort=pushed')).map((r) => `${r.full_name}${r.private ? ' (private)' : ''}`).join('\n') },
    github_read: { group: 'github', description: 'Read a file or list a directory in a GitHub repo.', params: { repo: { type: 'string', description: 'owner/name' }, path: { type: 'string' }, ref: { type: 'string' } }, required: ['repo'],
      run: async ({ repo, path: p = '', ref }) => { if (!REPO.test(repo)) throw new Error('repo must be owner/name'); if (ref && !BRANCH.test(ref)) throw new Error('Bad ref'); const j = await gh('GET', `/repos/${repo}/contents/${p ? GH_PATH(p) : ''}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`); if (Array.isArray(j)) return j.map((e) => `${e.type} ${e.path}`).join('\n'); if (SECRET.test(j.path)) throw new Error('Secret-looking file is off limits'); return cap(Buffer.from(j.content ?? '', 'base64').toString('utf8')); } },
    github_search_code: { group: 'github', description: 'Search code in a repo.', params: { repo: { type: 'string' }, query: { type: 'string' } }, required: ['repo', 'query'],
      run: async ({ repo, query }) => { if (!REPO.test(repo)) throw new Error('repo must be owner/name'); const j = await gh('GET', `/search/code?q=${encodeURIComponent(`${query} repo:${repo}`)}&per_page=20`); return (j.items ?? []).map((i) => i.path).join('\n') || 'No matches'; } },
    github_commit_file: { group: 'github', approval: true, description: 'Commit one file to a branch (created from the default branch if missing). Never the default branch. The user must approve.', params: { repo: { type: 'string' }, path: { type: 'string' }, content: { type: 'string' }, message: { type: 'string' }, branch: { type: 'string' } }, required: ['repo', 'path', 'content', 'message', 'branch'],
      run: async ({ repo, path: p, content, message, branch }) => {
        if (!REPO.test(repo) || !BRANCH.test(branch) || typeof content !== 'string' || Buffer.byteLength(content) > MAX_WRITE_BYTES || !message) throw new Error('Bad arguments'); if (SECRET.test(p)) throw new Error('Secret-looking file is off limits');
        const info = await gh('GET', `/repos/${repo}`); if (branch === info.default_branch) throw new Error(`Refusing to commit to the default branch (${branch}); use another branch and a pull request`);
        await ask('github_commit_file', `COMMIT to ${repo} on branch ${branch}\nfile: ${p}\nmessage: ${message}\n---\n${content.slice(0, 1500)}${content.length > 1500 ? '\n…' : ''}`);
        let sha; try { const cur = await gh('GET', `/repos/${repo}/contents/${GH_PATH(p)}?ref=${encodeURIComponent(branch)}`); sha = cur.sha; } catch { /* new file or new branch */ }
        try { await gh('GET', `/repos/${repo}/git/ref/heads/${branch.split('/').map(encodeURIComponent).join('/')}`); } catch { const base = await gh('GET', `/repos/${repo}/git/ref/heads/${info.default_branch}`); await gh('POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: base.object.sha }); }
        const r = await gh('PUT', `/repos/${repo}/contents/${GH_PATH(p)}`, { message, content: Buffer.from(content).toString('base64'), branch, ...(sha ? { sha } : {}) });
        return `Committed ${p} to ${repo}@${branch} (${r.commit?.sha?.slice(0, 7) ?? '?'})`; } },
    github_create_pr: { group: 'github', approval: true, description: 'Open a pull request. The user must approve.', params: { repo: { type: 'string' }, head: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' } }, required: ['repo', 'head', 'title'],
      run: async ({ repo, head, title, body = '' }) => { if (!REPO.test(repo) || !BRANCH.test(head) || !title) throw new Error('Bad arguments'); const info = await gh('GET', `/repos/${repo}`); await ask('github_create_pr', `OPEN PR in ${repo}\n${head} → ${info.default_branch}\n${title}\n${body.slice(0, 800)}`); const r = await gh('POST', `/repos/${repo}/pulls`, { title, head, base: info.default_branch, body }); return `Opened ${r.html_url}`; } },
    // ---------------- git (local clones inside the allowed folders) ----------------
    git_clone: { group: 'git', approval: true, description: 'Clone a GitHub repo into an allowed folder so you can read, edit, test and commit its code. The user must approve.', params: { repo: { type: 'string', description: 'owner/name' }, dir: { type: 'string', description: 'Target folder (default: repo name inside the first allowed folder)' } }, required: ['repo'],
      run: async ({ repo, dir }) => { if (!REPO.test(repo)) throw new Error('repo must be owner/name'); const target = safePath(dir || repo.split('/')[1], { create: true }); if (fs.existsSync(target) && fs.readdirSync(target).length) throw new Error('Target folder already exists and is not empty');
        await ask('git_clone', `CLONE https://github.com/${repo}.git\ninto ${target}`); const r = await git(['clone', '--', `https://github.com/${repo}.git`, target], path.dirname(target), { auth: true, timeout: 300_000 }); return r.ok ? `Cloned ${repo} into ${target}` : `Clone failed: ${r.out}`; } },
    git_status: { group: 'git', description: 'Show branch and changed files of a cloned repo.', params: { path: { type: 'string' } }, required: ['path'], run: async ({ path: p }) => (await git(['status', '-sb'], repoDir(p))).out },
    git_diff: { group: 'git', description: 'Show uncommitted changes of a cloned repo.', params: { path: { type: 'string' }, staged: { type: 'boolean' } }, required: ['path'], run: async ({ path: p, staged }) => (await git(['diff', ...(staged ? ['--cached'] : []), '--stat', '-p', '--no-color'], repoDir(p))).out || 'No changes' },
    git_log: { group: 'git', description: 'Recent commits of a cloned repo.', params: { path: { type: 'string' } }, required: ['path'], run: async ({ path: p }) => (await git(['log', '--oneline', '-20'], repoDir(p))).out },
    git_branch: { group: 'git', description: 'Create and switch to a new branch (work on a branch, never directly on the default branch).', params: { path: { type: 'string' }, name: { type: 'string' } }, required: ['path', 'name'],
      run: async ({ path: p, name }) => { if (!BRANCH.test(name) || name.startsWith('-') || name.includes('..')) throw new Error('Bad branch name'); const r = await git(['switch', '-c', name], repoDir(p)); return r.ok ? `On new branch ${name}` : `Failed: ${r.out}`; } },
    git_pull: { group: 'git', description: 'Fast-forward the current branch from GitHub.', params: { path: { type: 'string' } }, required: ['path'], run: async ({ path: p }) => (await git(['pull', '--ff-only'], repoDir(p), { auth: true, timeout: 180_000 })).out },
    git_commit: { group: 'git', approval: true, description: 'Stage and commit changes in a cloned repo. The user must approve; secret-looking files are never committed.', params: { path: { type: 'string' }, message: { type: 'string' }, files: { type: 'array', items: { type: 'string' }, description: 'Files to stage (default: all changes)' } }, required: ['path', 'message'],
      run: async ({ path: p, message, files }) => { const d = repoDir(p); if (typeof message !== 'string' || !message.trim() || message.length > 500) throw new Error('Bad message');
        const add = Array.isArray(files) && files.length ? ['add', '--', ...files.map(String)] : ['add', '-A']; const a = await git(add, d); if (!a.ok) throw new Error(a.out);
        const names = (await git(['diff', '--cached', '--name-only'], d)).out.split('\n').filter(Boolean); const bad = names.filter((n) => SECRET.test(n));
        if (bad.length) { await git(['reset', '-q'], d); throw new Error('Refusing to commit secret-looking files: ' + bad.join(', ')); } if (!names.length) throw new Error('Nothing to commit');
        try { await ask('git_commit', `COMMIT in ${d}\nmessage: ${message}\nfiles:\n${names.slice(0, 40).join('\n')}`); } catch (e) { await git(['reset', '-q'], d); throw e; }
        const r = await git(['-c', 'user.name=Roxanne Companion', '-c', 'user.email=companion@users.noreply.github.com', 'commit', '-m', message], d); return r.ok ? r.out : `Commit failed: ${r.out}`; } },
    git_push: { group: 'git', approval: true, description: 'Push the current branch to GitHub. Never pushes the default branch and never forces. The user must approve.', params: { path: { type: 'string' } }, required: ['path'],
      run: async ({ path: p }) => { const d = repoDir(p); const cur = (await git(['branch', '--show-current'], d)).out.trim(); if (!cur) throw new Error('Detached HEAD');
        const head = (await git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], d)).out.trim().replace(/^origin\//, ''); const defaults = new Set([head, 'main', 'master'].filter(Boolean));
        if (defaults.has(cur)) throw new Error(`Refusing to push the default branch (${cur}); use git_branch and open a pull request`);
        const log = (await git(['log', '--oneline', '-5'], d)).out; await ask('git_push', `PUSH branch ${cur} to origin\nrecent commits:\n${log}`);
        const r = await git(['push', '-u', 'origin', 'HEAD'], d, { auth: true, timeout: 180_000 }); return r.ok ? r.out || `Pushed ${cur}` : `Push failed: ${r.out}`; } },
    // ---------------- web (read only) ----------------
    web_search: { group: 'web', description: 'Search the web (DuckDuckGo) for facts, for example what a dance or pose looks like. Read only. Returns titles, links and snippets.', params: { query: { type: 'string' } }, required: ['query'],
      run: async ({ query }, ctx) => {
        if (typeof query !== 'string' || !query.trim() || query.length > 300) throw new Error('Bad query');
        const res = await fetchImpl('https://html.duckduckgo.com/html/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': WEB_UA }, body: `q=${encodeURIComponent(query)}`, signal: ctx?.signal ?? AbortSignal.timeout(15_000) });
        if (!res.ok) throw new Error(`Search failed (${res.status})`); return parseSearch(await res.text()) || 'No results'; } },
    web_fetch: { group: 'web', description: 'Fetch a public web page and return its text (read only, 12000 characters max). Private and local addresses are refused.', params: { url: { type: 'string' } }, required: ['url'],
      run: async ({ url }, ctx) => {
        let u = publicUrl(url); let res;
        for (let hop = 0; hop < 4; hop++) { // redirects are followed by hand so each hop is checked as public
          res = await fetchImpl(u, { headers: { 'User-Agent': WEB_UA, Accept: 'text/html,text/plain' }, redirect: 'manual', signal: ctx?.signal ?? AbortSignal.timeout(15_000) });
          const loc = res.status >= 300 && res.status < 400 ? res.headers?.get?.('location') : null; if (!loc) break; u = publicUrl(new URL(loc, u).toString());
        }
        if (!res.ok) throw new Error(`Fetch failed (${res.status})`); const type = res.headers?.get?.('content-type') ?? ''; if (type && !/text|html|json|xml/i.test(type)) throw new Error('Not a text page');
        return htmlToText((await res.text()).slice(0, 600_000)).slice(0, 12_000) || 'Empty page'; } },
    // ---------------- memory (imported agents) ----------------
    memory_append: { group: 'memory', description: 'Append a line to one of your memory blocks (e.g. human).', params: { label: { type: 'string' }, text: { type: 'string' } }, required: ['label', 'text'],
      run: ({ label, text }) => { const cur = store.readBlock(label) ?? ''; if (!store.blocks().includes(label) && label !== 'human') throw new Error(`No memory block "${label}". Blocks: ${store.blocks().join(', ')}`); if (typeof text !== 'string' || !text.trim() || text.length > 2000) throw new Error('Bad text'); store.writeBlock(label, cur + (cur === '' || cur.endsWith('\n') ? '' : '\n') + text.trim() + '\n'); return `Saved to ${label}`; } },
    memory_replace: { group: 'memory', description: 'Replace exact text inside one of your memory blocks.', params: { label: { type: 'string' }, old: { type: 'string' }, new: { type: 'string' } }, required: ['label', 'old', 'new'],
      run: ({ label, old, new: neu }) => { const cur = store.readBlock(label); if (cur == null) throw new Error(`No memory block "${label}"`); if (!old || cur.split(old).length !== 2) throw new Error('Old text must appear exactly once'); store.writeBlock(label, cur.replace(old, () => String(neu))); return `Updated ${label}`; } },
  };

  const enabledGroups = () => {
    const c = cfg(); const g = new Set();
    if (c.enabled && roots().length) g.add('files');
    if (c.enabled && roots().length && c.commands) g.add('commands');
    if (c.enabled && ghToken()) g.add('github');
    if (c.enabled && roots().length) g.add('git');
    if (store.active()) g.add('memory');
    if (c.web !== false) g.add('web');
    return g;
  };
  return {
    names: () => Object.keys(defs),
    definitions() { const g = enabledGroups(); return Object.entries(defs).filter(([, d]) => g.has(d.group)).map(([name, d]) => ({ type: 'function', function: { name, description: d.description, parameters: { type: 'object', properties: d.params, required: d.required } } })); },
    async run(name, args, ctx) {
      const d = defs[name]; if (!d || !enabledGroups().has(d.group)) return `Error: tool "${name}" is not available`;
      try { return cap(String(await d.run(args && typeof args === 'object' ? args : {}, ctx))); } catch (e) { return `Error: ${e.message}`; }
    },
  };
}
