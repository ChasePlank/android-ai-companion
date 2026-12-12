"""Keeps an in-flight reply alive when the phone is rotated: the activities handle configuration changes themselves instead of being rebuilt
(a rebuild cancelled the request and dropped the answer). Runs last in the workflow, on the already-patched manifest. Idempotent."""
import re
from pathlib import Path

m = Path('app/src/main/AndroidManifest.xml')
s = m.read_text()
CFG = 'android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout|keyboardHidden|keyboard|uiMode"'
for name in ['AlongsideActivity', 'SummonActivity', 'HandsFreeActivity', 'AgentSettingsActivity']:
    pat = re.compile(r'<activity android:name="\.' + name + r'"')
    assert len(pat.findall(s)) == 1, f'{name} not declared exactly once'
    tag = pat.search(s)
    end = s.index('>', tag.end())
    if 'configChanges' not in s[tag.start():end]:
        s = s[:tag.end()] + ' ' + CFG + s[tag.end():]
assert s.count('android.intent.category.LAUNCHER') == 1
m.write_text(s)
print('configChanges applied')
