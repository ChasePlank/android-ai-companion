// GitHub sign-in (Device Flow). Anyone can sign in and works inside their own account and their own data folder;
// only the account named in OWNER_LOGIN gets Roxanne's private files, the original agents and the owner's repos.
// The GitHub token is kept in the app's data folder (auth.json) and is never sent to the page.
import fs from 'node:fs';
import path from 'node:path';
import { OWNER_LOGIN, CLIENT_ID, SCOPES } from '../shared/owner.js';

const J = { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'roxanne-companion' };

export function createAuth({ store, fetchImpl = fetch, env = process.env, owner = OWNER_LOGIN }) {
  const file = path.join(store.root, 'auth.json');
  const clientId = () => (env.COMPANION_GH_CLIENT_ID || CLIENT_ID || '').trim();
  const st = { login: null, token: null, owner: false, pending: null, error: null };

  const save = (o) => { fs.writeFileSync(file, JSON.stringify(o), { mode: 0o600 }); };
  const apply = (login, token) => { st.login = login; st.token = token; st.owner = isOwnerLogin(login); store.setSession({ login, token, owner: st.owner }); };
  const clear = () => { st.login = null; st.token = null; st.owner = false; fs.rmSync(file, { force: true }); store.setSession(null); };
  const who = async (token) => {
    const r = await fetchImpl('https://api.github.com/user', { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'roxanne-companion' } });
    if (r.status === 401 || r.status === 403) return { invalid: true };
    if (!r.ok) throw new Error(`GitHub returned ${r.status}`);
    return { login: String((await r.json()).login ?? '') };
  };
  const isOwnerLogin = (l) => l.toLowerCase() === owner.toLowerCase();

  return {
    isOwner: () => st.owner,
    status: () => ({ signedIn: !!st.token, owner: st.owner, login: st.login, ownerLogin: owner, configured: !!clientId(), pending: st.pending ? { userCode: st.pending.userCode, verificationUri: st.pending.uri } : null, error: st.error }),
    /** Startup: re-check a saved sign-in. Offline keeps it; a revoked token or a different account locks it. */
    async restore() {
      let saved; try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; }
      if (!saved?.token) return;
      try {
        const w = await who(saved.token);
        if (w.invalid) return clear();
        apply(w.login, saved.token);
      } catch { if (saved.login) apply(saved.login, saved.token); }
    },
    async start() {
      if (!clientId()) throw Object.assign(new Error('Sign-in is not set up in this build (no GitHub OAuth Client ID).'), { code: 400 });
      const r = await fetchImpl('https://github.com/login/device/code', { method: 'POST', headers: J, body: JSON.stringify({ client_id: clientId(), scope: SCOPES }) });
      const j = await r.json(); if (!r.ok || !j.device_code) throw new Error(j.error === 'device_flow_disabled' ? 'GitHub sign-in is switched off for this app. In the GitHub OAuth App settings, tick Enable Device Flow and save.' : (j.error_description || j.error || `GitHub returned ${r.status}`));
      st.error = null; st.pending = { deviceCode: j.device_code, userCode: j.user_code, uri: j.verification_uri, interval: j.interval ?? 5, expires: Date.now() + (j.expires_in ?? 900) * 1000 };
      return { userCode: j.user_code, verificationUri: j.verification_uri, interval: st.pending.interval, expiresIn: j.expires_in };
    },
    /** Returns { state: 'pending' | 'ok' | 'denied' | 'expired' | 'not-owner', ... } */
    async poll() {
      const p = st.pending; if (!p) return { state: 'expired' };
      if (Date.now() > p.expires) { st.pending = null; return { state: 'expired' }; }
      const r = await fetchImpl('https://github.com/login/oauth/access_token', { method: 'POST', headers: J, body: JSON.stringify({ client_id: clientId(), device_code: p.deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }) });
      const j = await r.json();
      if (j.error === 'authorization_pending') return { state: 'pending' };
      if (j.error === 'slow_down') { p.interval = (j.interval ?? p.interval + 5); return { state: 'pending', interval: p.interval }; }
      if (j.error === 'access_denied') { st.pending = null; return { state: 'denied' }; }
      if (j.error === 'expired_token') { st.pending = null; return { state: 'expired' }; }
      if (!j.access_token) { st.pending = null; throw new Error(j.error_description || j.error || 'Sign-in failed'); }
      st.pending = null;
      const w = await who(j.access_token);
      if (w.invalid || !w.login) throw new Error('GitHub did not accept the new sign-in');
      save({ login: w.login, token: j.access_token }); apply(w.login, j.access_token); st.error = null;
      store.startup(); // restore Roxanne's files from the private repo now that the owner is verified
      return { state: 'ok', login: w.login, owner: st.owner };
    },
    logout() { st.pending = null; clear(); },
  };
}
