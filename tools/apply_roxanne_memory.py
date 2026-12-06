from pathlib import Path
R = Path(__file__).resolve().parents[1]; J = R / 'app/src/main/java/com/chase/companion'
def sub(p, old, new):
    s = p.read_text()
    if s.count(old) != 1: raise RuntimeError('Memory anchor changed: ' + old[:80])
    p.write_text(s.replace(old, new, 1))
sub(J / 'OfflineAi.kt', 'a.runOnUiThread { done(answer, null) }', 'val shown = RoxanneMemory.process(a, name, answer); a.runOnUiThread { done(shown, null) }')
sub(J / 'HandsFreeActivity.kt', 'val answer = JSONObject(raw.toString()).getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content").trim()', 'val answer = RoxanneMemory.process(this, CompanionCue.name, JSONObject(raw.toString()).getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content").trim())')
sub(J / 'StartupDiagnosticsApplication.java', 'super.onCreate();', 'super.onCreate();\n  RoxanneMemory.INSTANCE.startup(this);')
print('Roxanne memory hooks applied.')
