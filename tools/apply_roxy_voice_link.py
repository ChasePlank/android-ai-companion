"""Hands-free replies use Roxanne's voice from the desktop when it is reachable (falls back to the phone voice). Runs last, on the patched sources."""
from pathlib import Path

p = Path('app/src/main/java/com/chase/companion/HandsFreeActivity.kt')
s = p.read_text()
a = '        if (!diagnostic || !ttsReady || !options.getBoolean("speech:${CompanionCue.file}", true)) {'
assert s.count(a) == 1, 'playReply anchor changed'
new = '''        if (RoxyVoice.wanted(this) && CompanionCue.name.equals("Roxanne", true) && options.getBoolean("speech:${CompanionCue.file}", true)) {
            speaking = true; phase("Speaking in Roxy's voice (desktop)")
            val id = SpeechJawState.prepare(); speechId = id; main.postDelayed(speechTimeout, 120000)
            RoxyVoice.speak(this, answer, options.getFloat("volume:${CompanionCue.file}", 1f), onStart = { SpeechJawState.started(id) }, onDone = { main.post { finishSpeech(id) } },
                onFail = { main.post { try { if (ttsReady && tts?.speak(answer.take(3500), TextToSpeech.QUEUE_FLUSH, null, id) == TextToSpeech.SUCCESS) phase("Desktop voice away; speaking with the phone voice") else finishSpeech(id) } catch (_: RuntimeException) { finishSpeech(id) } } })
            return
        }
'''
p.write_text(s.replace(a, new + a))
print('roxy voice link applied')
