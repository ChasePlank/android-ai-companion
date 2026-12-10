"""Adds selectable 2D backgrounds behind the character (PhoneBackground.kt), web context for the on-device chat, and keeps Fexa behind developer mode.
Runs after apply_relationship_rules.py; every anchor must match exactly once."""
import pathlib
ROOT = pathlib.Path(__file__).resolve().parents[1] / 'app/src/main/java/com/chase/companion'

def edit(name, old, new):
    p = ROOT / name; s = p.read_text()
    if s.count(old) != 1: raise RuntimeError('Background anchor changed in %s: %s' % (name, old[:90]))
    p.write_text(s.replace(old, new, 1))

A = 'AlongsideActivity.kt'
# Backdrop behind the 3D surface.
edit(A, 'SurfaceView(this).also { root.addView(it, LinearLayout.LayoutParams(-1, 0, 1f)) }',
        'SurfaceView(this).also { root.addView(PhoneBackground.container(this, it, bg), LinearLayout.LayoutParams(-1, 0, 1f)) }')
# Translucent renderer so the backdrop shows through.
edit(A, 'ModelViewer(surfaceView = surface, manipulator = m)',
        'ModelViewer(surfaceView = surface, uiHelper = PhoneBackground.helper(), manipulator = m)')
edit(A, 'clearColor = doubleArrayOf(Color.red(bg) / 255.0, Color.green(bg) / 255.0, Color.blue(bg) / 255.0, 1.0) };',
        'clearColor = doubleArrayOf(0.0, 0.0, 0.0, 0.0) }; v.view.blendMode = com.google.android.filament.View.BlendMode.TRANSLUCENT;')
# Settings chooser and image import.
edit(A, '        button(panel,"Default home model")',
        '        button(panel, "Background: ${PhoneBackground.label(this)}") { PhoneBackground.choose(this) { recreate() } }\n        button(panel,"Default home model")')
edit(A, 'override fun onResume() { super.onResume(); PersistentListening.resume(this);',
        'override fun onActivityResult(requestCode: Int, resultCode: Int, data: android.content.Intent?) {\n        super.onActivityResult(requestCode, resultCode, data)\n        if (PhoneBackground.handle(this, requestCode, resultCode, data)) recreate()\n    }\n    override fun onResume() { super.onResume(); PersistentListening.resume(this);')
# Fexa without developer mode: fall back to the first character instead of looping.
edit(A, 'val base = names.indexOf(names[character].removePrefix("naked "));',
        'val base = if (names[character] == "Fexa") 0 else names.indexOf(names[character].removePrefix("naked "));')

# Web context for the on-device chat: only when the message asks her to look something up or do a dance or pose.
edit('OfflineAi.kt', 'append(content(CharacterPersona.prompt(a,name))).append("<|im_end|>\\n")',
        'append(content(CharacterPersona.prompt(a,name))).append(content(PhoneAgentTools.webContext(a, text))).append("<|im_end|>\\n")')
