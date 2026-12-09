"""Build-time: bundle Roxanne's Letta persona/memory from the private repo, plus the sync token.

Shared by the Android build and the Windows desktop build. Skips quietly if no token is set.

The Letta agent's memory blocks live in ChasePlank/roxanne-memory. Letta exports them as
persona.md and human.md (currently under .github/workflows/), while the app's own sync writes
memory.md at the repo root. Each bundled name therefore tries a list of candidate paths in order,
newest app-written file first, and the app only ever sees persona.md and memory.md.

Usage: python3 tools/fetch_roxanne_files.py [output_dir ...]
Default output is the Android assets folder. Pass more directories to bundle for other targets.
"""
import base64
import json
import os
import pathlib
import sys
import urllib.error
import urllib.request

REPO = 'ChasePlank/roxanne-memory'
# bundled name -> candidate repo paths, first hit wins
SOURCES = {
    'persona.md': ['persona.md', '.github/workflows/persona.md'],
    # memory.md is written by the app's [REMEMBER] sync; human.md is the Letta "human" block it grew from.
    'memory.md': ['memory.md', 'human.md', '.github/workflows/human.md'],
}
ROOT = pathlib.Path(__file__).resolve().parents[1]
DEFAULT_DST = ROOT / 'app/src/main/assets/characters/letta'


def fetch(token, path, opener=urllib.request.urlopen):
    request = urllib.request.Request(
        f'https://api.github.com/repos/{REPO}/contents/{path}',
        headers={'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json'})
    return base64.b64decode(json.load(opener(request))['content'])


def fetch_first(token, candidates, opener=urllib.request.urlopen):
    """Returns (path, bytes) for the first candidate that exists, or (None, errors)."""
    errors = []
    for path in candidates:
        try:
            return path, fetch(token, path, opener)
        except urllib.error.HTTPError as e:
            errors.append(f'{path}: HTTP {e.code}')
        except Exception as e:  # network, bad JSON
            errors.append(f'{path}: {e}')
    return None, errors


def main(destinations, token, opener=urllib.request.urlopen):
    for dst in destinations:
        dst.mkdir(parents=True, exist_ok=True)
    if not token:
        print('No ROXANNE_MEMORY_TOKEN; Roxanne persona/memory not bundled.')
        return 0
    bundled = 0
    for dst in destinations:
        (dst / 'sync_token.txt').write_text(token)
    for name, candidates in SOURCES.items():
        path, data = fetch_first(token, candidates, opener)
        if path is None:
            print(f'Not bundled {name}: ' + '; '.join(data))
            continue
        for dst in destinations:
            (dst / name).write_bytes(data)
        bundled += 1
        print(f'Bundled {name} from {path} ({len(data)} bytes)')
    return 0 if bundled else 1


if __name__ == '__main__':
    dests = [pathlib.Path(a) for a in sys.argv[1:]] or [DEFAULT_DST]
    # A missing file must not silently produce an empty persona: fail the build step loudly.
    sys.exit(main(dests, os.environ.get('ROXANNE_MEMORY_TOKEN', '').strip()))
