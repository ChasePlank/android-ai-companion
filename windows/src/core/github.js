export class ConflictError extends Error {
  constructor(message = 'GitHub reported a conflicting update') { super(message); this.name = 'ConflictError'; }
}

const toBase64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const fromBase64 = (b64) => Buffer.from(String(b64).replace(/\s/g, ''), 'base64').toString('utf8');

/** Minimal client for reading and writing single files in the private memory repository. */
export class GitHubStore {
  constructor({ token, repo, fetchImpl = fetch, branch = '' }) {
    if (!token) throw new Error('A GitHub token is required');
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw new Error('Repository must look like owner/name');
    this.token = token; this.repo = repo; this.fetch = fetchImpl; this.branch = branch;
  }

  #url(path) {
    const base = `https://api.github.com/repos/${this.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
    return this.branch ? `${base}?ref=${encodeURIComponent(this.branch)}` : base;
  }

  #headers() {
    return {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'roxy-companion-windows',
    };
  }

  /** Returns { text, sha } or null when the file does not exist. */
  async get(path) {
    const res = await this.fetch(this.#url(path), { headers: this.#headers() });
    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403) throw new Error(`GitHub refused the token (HTTP ${res.status})`);
    if (!res.ok) throw new Error(`GitHub HTTP ${res.status} reading ${path}`);
    const json = await res.json();
    if (typeof json.content !== 'string' || json.encoding !== 'base64') throw new Error(`${path} is not a readable file`);
    return { text: fromBase64(json.content), sha: json.sha };
  }

  /** Creates or updates a file. Throws ConflictError if sha is stale. */
  async put(path, text, sha, message) {
    const body = { message, content: toBase64(text) };
    if (sha) body.sha = sha;
    if (this.branch) body.branch = this.branch;
    const res = await this.fetch(this.#url(path).split('?')[0], {
      method: 'PUT',
      headers: { ...this.#headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 409 || res.status === 422) throw new ConflictError(`HTTP ${res.status}`);
    if (res.status === 401 || res.status === 403) throw new Error(`GitHub refused the token (HTTP ${res.status})`);
    if (!res.ok) throw new Error(`GitHub HTTP ${res.status} writing ${path}`);
    const json = await res.json();
    return { sha: json.content?.sha };
  }
}
