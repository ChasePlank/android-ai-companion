// Usage: LETTA_API_KEY=... node scripts/letta-export.mjs [--url https://api.letta.com] [--out <dir>] [--no-messages] [agent name or id ...]
import path from 'node:path';
import { LettaClient, exportAll } from '../server/letta-export.js';
import { defaultDataDir } from '../server/store.js';

const args = process.argv.slice(2); const only = []; let url = process.env.LETTA_URL || 'https://api.letta.com'; let out = path.join(defaultDataDir(), 'agents'); let messages = true;
for (let i = 0; i < args.length; i++) { if (args[i] === '--url') url = args[++i]; else if (args[i] === '--out') out = args[++i]; else if (args[i] === '--no-messages') messages = false; else only.push(args[i]); }
const key = process.env.LETTA_API_KEY || '';
if (!key && /api\.letta\.com/.test(url)) { console.error('Set LETTA_API_KEY (Letta Cloud). For a self-hosted server pass --url http://localhost:8283.'); process.exit(2); }
const res = await exportAll({ client: new LettaClient({ baseUrl: url, apiKey: key }), outDir: out, only, includeMessages: messages, log: console.log });
console.table(res); console.log(`Saved to ${out}`);
