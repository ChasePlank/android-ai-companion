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
# Body movement: tell the model about its body, and act on the tags in its reply.
swap('put("content", CharacterPersona.prompt(this,CompanionCue.name))', 'put("content", CharacterPersona.prompt(this,CompanionCue.name) + BodyControl.help(CompanionCue.name))')
swap('val answer = RoxanneMemory.process(', 'val answer = BodyControl.process(CompanionCue.name, RoxanneMemory.process(')
swap('.getString("content").trim())', '.getString("content").trim()))')
# Phone voice: replies were text-only unless a diagnostic switch was turned on. Speak by default (ordinary offline TTS; Roxy's RVC voice is not on the phone),
# fall back to the default engine voice when no explicit offline English voice is listed, and use the model server chosen in Roxy settings.
swap('isChecked = getSharedPreferences("hands_free_options", MODE_PRIVATE).getBoolean("diagnostic_tts", false)', 'isChecked = getSharedPreferences("hands_free_options", MODE_PRIVATE).getBoolean("diagnostic_tts", true)')
swap('text = "Diagnostic ordinary offline TTS — NOT Roxy\'s voice"', 'text = "Speak replies aloud (ordinary phone voice, NOT Roxy\'s voice)"')
swap('val diagnostic = getSharedPreferences("hands_free_options", MODE_PRIVATE).getBoolean("diagnostic_tts", false)', 'val diagnostic = getSharedPreferences("hands_free_options", MODE_PRIVATE).getBoolean("diagnostic_tts", true)')
swap('if (voice != null) ttsReady = tts?.setVoice(voice) == TextToSpeech.SUCCESS', 'if (voice != null) ttsReady = tts?.setVoice(voice) == TextToSpeech.SUCCESS\n                    if (!ttsReady) { val l = tts?.setLanguage(java.util.Locale.US); ttsReady = l != null && l != TextToSpeech.LANG_MISSING_DATA && l != TextToSpeech.LANG_NOT_SUPPORTED }')
swap('URL("http://127.0.0.1:12434/v1/chat/completions")', 'URL(AgentBrain.baseUrl(this) + "/chat/completions")')
swap('put("model", "qwen2.5-0.5b-instruct-q4_k_m")', 'put("model", AgentBrain.model(this))')
hf.write_text(s)

ov = root / 'FloatingAvatarOverlay.kt'
o = ov.read_text()
a = 'if (ready) { idle?.update(time); v.animator?.updateBoneMatrices() }'
assert o.count(a) == 1, 'overlay frame anchor changed'
o = o.replace(a, 'if (ready) { idle?.update(time); BodyControl.update(v, time, character == 0); v.animator?.updateBoneMatrices() }', 1)
ov.write_text(o)
print('phone agent patch applied')
