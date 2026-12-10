"""Wires the relationship rules into the generated app: scoring on every chat message, Lover-only variants with swap-back,
password-locked developer mode with a five-strike lockout, full reset, and calibration export.
Relationship.kt and CalibrationExport.kt are ordinary source files; this script only edits generated code."""
import pathlib, re
ROOT = pathlib.Path(__file__).resolve().parents[1] / 'app/src/main/java/com/chase/companion'

def edit(name, old, new):
    p = ROOT / name; s = p.read_text()
    if s.count(old) != 1: raise RuntimeError('Relationship anchor changed in %s: %s' % (name, old[:90]))
    p.write_text(s.replace(old, new, 1))

# 1. Unlock rule: Lover only. Developer mode no longer bypasses it; only a developer test level (an override score) can.
edit('CharacterCatalog.kt',
     'return eligible(name,p.getBoolean("dev_enabled",false),p.getBoolean("dev_access_blocked",false),p.getInt("relationship_real:${name.removePrefix("naked ")}",100))',
     'if (name == "Fexa") return DevMode.enabled(c)\n        return eligible(name,false,false,Relationship.effective(c,name.removePrefix("naked ")).toInt())')

# 2. Developer mode: password, five wrong tries lock it until a full reset, test level, reset, export.
p = ROOT / 'TestingFeatures.kt'; s = p.read_text()
s, n = re.subn(r'    fun enabled\(\): Boolean \{.*\n', '    fun enabled(): Boolean = DevMode.enabled(a)\n', s, count=1)
if n != 1: raise RuntimeError('Relationship anchor changed: enabled()')
start = s.index('        p.addView(Switch(a).apply { text = "Developer mode"')
end = s.index('    fun columns(p: LinearLayout, chat: Boolean) {')
block = '''        p.addView(Switch(a).apply { text = "Developer mode"; isChecked = enabled(); setOnCheckedChangeListener { _, on ->
            if (!on) { DevMode.off(a); changed() } else {
                isChecked = false
                if (DevMode.locked(a)) Toast.makeText(a, "Developer mode is locked until the app is fully reset.", Toast.LENGTH_LONG).show() else {
                    val input = EditText(a).apply { inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD }
                    AlertDialog.Builder(a).setTitle("Developer password · case sensitive").setView(input).setNegativeButton("Cancel", null).setPositiveButton("Unlock") { _, _ ->
                        val problem = DevMode.unlock(a, input.text.toString()); Toast.makeText(a, problem ?: "Developer mode on.", Toast.LENGTH_LONG).show(); changed()
                    }.show()
                }
            }
        } })
        if (enabled()) button(p, "Test relationship · ${base()}") {
            val levels = Relationship.levels.map { it.first } + "Use real level"
            AlertDialog.Builder(a).setTitle("Developer test level").setItems(levels.toTypedArray()) { _, i ->
                if (i < Relationship.levels.size) DevMode.setOverride(a, base(), Relationship.levels[i].second.toDouble()) else DevMode.overrideOff(a); changed()
            }.show()
        }
        button(p, "Export node calibration to Downloads") { Toast.makeText(a, try { CalibrationExport.save(a) } catch (e: Exception) { "Export failed: ${e.message}" }, Toast.LENGTH_LONG).show() }
        button(p, "Full reset…") {
            AlertDialog.Builder(a).setTitle("Full reset").setMessage("This wipes every chat history, relationship level, node calibration and developer mode, and disconnects the GitHub sign-in and Letta agents. Letta agents and Roxanne's memory are not deleted. This cannot be undone.")
                .setNegativeButton("Cancel", null).setPositiveButton("Reset everything") { _, _ -> AppReset.run(a); a.recreate() }.show()
        }
    }
'''
s = s[:start] + block + s[end:]; p.write_text(s)

# 3. Score every chat message; leave the variant if the level fell below Lover.
edit('AlongsideActivity.kt', 'writeHistory(); renderPage()\n        OfflineAi.chat(this, names[character], prompt,',
     'writeHistory(); renderPage()\n        Relationship.score(this, names[character].removePrefix("naked "), prompt).messages.forEach { Toast.makeText(this, it, Toast.LENGTH_LONG).show() }\n        OfflineAi.chat(this, names[character], prompt,')
edit('AlongsideActivity.kt', 'if (page == "Chat") { renderPage(); if (answer != null) speak(answer) }',
     'if (!testing.allowed(names[character])) { Toast.makeText(this, "${names[character].removePrefix("naked ")} is back to her usual look.", Toast.LENGTH_LONG).show(); enforceVariant() } else if (page == "Chat") { renderPage(); if (answer != null) speak(answer) }')

# 4. Full reset disconnects the sign-in but keeps her memory files.
edit('OwnerAuth.kt', '    /** Signs out and removes Roxanne\'s private files from this phone. */',
     '    /** Forgets the sign-in but leaves her memory files in place (used by the full reset). */\n    fun disconnect(c: Context) { prefs(c).edit().clear().apply() }\n    /** Signs out and removes Roxanne\'s private files from this phone. */')
print('Relationship rules applied.')
