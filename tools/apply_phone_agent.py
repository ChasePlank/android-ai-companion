#!/usr/bin/env python3
"""Runs after the other apply_*.py scripts. Small, exact-anchor edits that connect the existing hands-free service to the
phone agent (synced history, "Hey Roxy", a plain notification). Every anchor must match exactly once or the build fails."""
from pathlib import Path

root = Path('app/src/main/java/com/chase/companion')
hf = root / 'HandsFreeActivity.kt'
s = hf.read_text()

def swap(old, new):
    global s
    assert s.count(old) == 1, f'anchor not found exactly once: {old[:70]!r}'
    s = s.replace(old, new, 1)

# "Hey Roxy" / "OK Roxy": optional greeting before the name; capture groups unchanged.
swap('Regex("^\\\\s*(roxy|roxanne|loona|fexa)\\\\b', 'Regex("^\\\\s*(?:(?:hey|hi|ok|okay)[\\\\s\\\\p{Punct}]+)?(roxy|roxanne|loona|fexa)\\\\b')
# Plain, constant notification text (the channel is created silent and minimal by SyncInitProvider).
swap('.setContentTitle("Roxy — local listening TEST").setContentText(message.take(180))', '.setContentTitle("Roxy").setContentText("Listening for “Hey Roxy”")')
# Save each exchange to the history that syncs with the desktop app.
swap('if (answer.isEmpty()) throw IOException("Empty local reply")', 'if (answer.isEmpty()) throw IOException("Empty local reply")\n                AgentSync.appendHistory(this, AgentSync.activeAgent(this), "user", prompt); AgentSync.appendHistory(this, AgentSync.activeAgent(this), "assistant", answer)')
hf.write_text(s)
print('phone agent patch applied')
