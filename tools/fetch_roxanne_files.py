"""Build-time: bundle Roxanne's persona/memory from the private repo and the sync token. Skips quietly if no token."""
import os, json, base64, urllib.request, pathlib
tok = os.environ.get('ROXANNE_MEMORY_TOKEN', '').strip()
dst = pathlib.Path('app/src/main/assets/characters/letta'); dst.mkdir(parents=True, exist_ok=True)
if not tok:
    print('No ROXANNE_MEMORY_TOKEN; Roxanne persona/memory not bundled.')
else:
    (dst / 'sync_token.txt').write_text(tok)
    for n in ['persona.md', 'memory.md']:
        r = urllib.request.Request('https://api.github.com/repos/ChasePlank/roxanne-memory/contents/' + n, headers={'Authorization': 'Bearer ' + tok, 'Accept': 'application/vnd.github+json'})
        try:
            (dst / n).write_bytes(base64.b64decode(json.load(urllib.request.urlopen(r))['content']))
            print('Bundled ' + n)
        except Exception as e:
            print('Not bundled ' + n + ': ' + str(e))
