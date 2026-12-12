# Alongside — desktop (Windows)

Windows build of the Alongside companion. It loads the same `roxanne_wolf_security_breach.glb`, uses the same
Letta persona and memory files, and lets the agent move the model. One codebase, two ways to run:

- **Windows app** (Electron): `npm run dist` builds an installer and a portable `.exe` into `release/`.
  CI does this on `windows-latest` (`.github/workflows/windows-desktop.yml`) and uploads the artifact.
- **Browser**: `npm run web`, then open http://127.0.0.1:5173 (Chrome/Edge). Works on any OS.

## Letta files
`tools/fetch_roxanne_files.py desktop/assets/letta` (needs `ROXANNE_MEMORY_TOKEN`) copies the private
`roxanne-memory` files into `assets/letta/` as `persona.md` and `memory.md` (from `human.md` until the app
writes its own `memory.md`). They are gitignored and bundled into the installer. Without them a generic
Roxanne prompt is used and a banner says so.

Persona/memory handling is a port of the Android `CharacterPersona.kt` / `RoxanneMemory.kt`: frontmatter
stripped, 5500-character budgets (memory keeps start + end), `[REMEMBER: note]` tags in model replies are
appended to `memory.md` and pushed to the private repo when a token is available. Only model replies can change memory.

## Brains
Settings (gear icon) choose:
- **Local / OpenAI-compatible model** (default `http://127.0.0.1:12434/v1`, the server the Android app uses; Ollama and LM Studio also work). Persona, memory and body-control instructions go in the system prompt.
- **Letta agent**: sends only your message to `POST /v1/agents/{id}/messages` and reads the `assistant_message`. The agent keeps its own memory, tools and model. Not yet tested against a live Letta server.

## Bringing your Letta agents over
Settings → **Import agents from Letta** (or `LETTA_API_KEY=… node scripts/letta-export.mjs`; add `--url http://localhost:8283` for a self-hosted server).
Each agent is saved to `<data dir>/agents/<name>/` (`%APPDATA%\Roxanne Companion\agents` on Windows):
`agent.af` (the full Letta agent file, re-importable into any Letta server), `blocks/*.md` (persona, human, …),
`messages.jsonl` (full history) and `agent.json`. The key is used for the import only and is never saved.
Pick the agent under Settings → Agent; its `persona` block becomes the persona and the other blocks its memory.
It then runs on your own model server with no Letta account. Letta nulls tool secrets in exports, so keys the agent used
must be re-entered here. Letta-side tools (its own memory tools, archival search, MCP tools) are not replayed; the
local equivalents are below. Archival memory is not exported yet.

## Agent tools (local model only)
Settings → **Agent tools**. Off by default. When on, the model can call tools:

| Tool | Needs your approval? |
| --- | --- |
| `list_dir`, `read_file`, `search_text` inside folders you list | no |
| `write_file`, `edit_file` inside those folders | **yes, each time** |
| `run_command` (only if you tick it) | **yes, each time** |
| `github_list_repos`, `github_read`, `github_search_code` (needs a token) | no |
| `github_commit_file` (never to the default branch), `github_create_pr` | **yes, each time** |
| `memory_append`, `memory_replace` on the active agent's own blocks | no |

Paths are resolved with `realpath`, so `..` and symlinks cannot leave the allowed folders; `.env`, keys, `.git/config`
and similar are never readable or writable. Approvals show exactly what will happen and expire after 5 minutes (= deny).
File and repo contents are treated as untrusted data in the prompt. Use a fine-grained GitHub token limited to the repos you want.
The Letta provider cannot use these tools (a Letta server cannot reach your files).

## Body control
The agent writes bracketed commands in its reply; they are stripped before display and speech.

| Command | Effect |
| --- | --- |
| `[GESTURE: nod]` | `nod`, `shake`, `tilt`, `think`, `wave`, `flick_ears`, `wag_tail` |
| `[MOVE: head nod=15 turn=-20 hold=2]` | joint + degrees relative to rest. Head/neck/spine/chest: `nod` (+down), `turn` and `tilt` (+ toward viewer's right). Other joints: raw `x y z` |
| `[GAZE: right=15 up=5]` | both eyes |
| `[BLINK]`, `[RESET]` | blink; return to neutral |

Every value is clamped to `shared/rig.js` limits; unknown joints/gestures are dropped with a warning (see the
"Body commands" panel). Jaw, eyelid and rest values are the Android calibration constants. **All other limits are
seed values, not calibrated on a device** — replace them with your captured limits.
Idle blinking and a talking jaw (while the system voice speaks) run on joints the agent isn't driving.

## Not included yet
- Roxy's custom voice (RVC) — replies use the system voice, same as Android.
- Microphone input / wake word — typing only.
- Relationship levels and the developer override from `docs/RELATIONSHIP_AND_RESET_DECISIONS.md`.
- Only Roxanne's model/rig is wired (Fexa and Loona need their own `rig` data).

## Develop
```
npm install
npm test            # unit + server tests (no browser needed)
npm run build && node scripts/e2e.mjs   # headless Chrome: model loads, a reply moves the bones
```


## Characters, history and the community

- **Agents are only for Roxanne and Loona.** Pick each one's imported agent in Settings. Every other character runs on the local model alone, with its own persona line and no agent files.
- **Each character has its own conversation.** Switching characters clears the chat window and shows only what was said with that character; switching back brings it back.
- **Every character knows the relationship system.** It shapes how they act; they only say the level or points when developer mode is on. In developer mode the level and points show above the text box and each message shows the points it added or took.
- **Every model can move.** Roxanne uses her hand-tuned rig. For everyone else the app works out the head, neck, spine, eyes, ears, arms and tail from the model's own skeleton (`shared/autorig.js`), so gestures and `[MOVE]` work. Parts a model lacks are simply left out. Your saved node defaults and limits still apply. `node scripts/verify-autorig.mjs "Fredina" out-dir` renders each gesture to check a rig.
- **Character community.** After an hour with no activity (and while the app is open) the characters chat in pairs, one chat every few minutes, and stop as soon as you are back. Characters who know each other (Fredina, Chiku, Bonfie, Marie and Fexa; Roxanne and Glamrock Chica) share more about you, in general terms, and weigh each other's opinions more. Strangers mention you only in passing and slowly get to know each other. There is no limit on chats per away period. If a character hears the user was unkind (or kind) to a friend and the user then does the same to them, the report is confirmed and moves their points (up to 6, scaled by closeness; once per report; developer mode shows it). Closing the window hides the app in the system tray so the chats continue (Quit in the tray menu stops it); it can also start hidden with Windows. Settings has the switches, the idle time and a log of recent chats.
- **Node names and rescan.** In the Nodes screen you can name a node you do not recognise (the agent can use that name in `[MOVE]`), and *Rescan nodes* re-reads the model file and rebuilds the list, reporting new and removed nodes.

## Node names are shared with the phone
Names given on the phone ("Name selected node / edit alias", up to 80 characters) and names given on the desktop are the same thing: they travel in the shared calibration file as `labels`, and each side keeps the other's names it has not named itself.

## Hearsay keeps both sides
If a character is told the user was unkind (or kind) and the user then treats that character differently, nothing is cancelled. No points move, the original report stays, the character's own experience is stored beside it, and in their next chat the two tell each other how it really went. Both remember both sides.

## Listening (off by default)
Settings → Listening lets the characters hear you through the microphone while the app is running (including hidden in the tray). Each utterance is transcribed by an OpenAI-style `/audio/transcriptions` server (your model server by default, or the URL you set), reduced to at most three short facts about you, and the audio and transcript are discarded. The facts are kept in `listen/details.md`, are used by every character, and can be viewed or wiped from the same settings box. Passwords, ID/card numbers and similar are filtered out.

## Staying in the background
Closing the window hides Alongside in the tray (default on) and starts it hidden with Windows, so the community chats keep running. Quit from the tray menu to stop it. On the phone, the "listen for her name" service is sticky and survives swiping the app away; after a reboot or app update it restarts itself, or posts a tap-to-resume notification where Android refuses to start the microphone from boot.

## Only my voice
Settings → Listening → "Teach it my voice" records 30 seconds of you talking and stores a small voiceprint (12 averaged speech-shape numbers plus your pitch range; no audio). With "Only listen to my voice" on (the default), each utterance is checked against it before anything is sent for transcription, so TV and other people are dropped. If that option is on but no voiceprint exists yet, nothing is listened to. "Voice match strictness" tunes it (lower is stricter). This is classical signal processing, not a neural speaker model: it was checked against synthetic voices only, so it should be tested with your real voice and TV, and the strictness adjusted.

## Web research
Characters running on the local model get `web_search` and `web_read` (Settings → Web research, on by default). Search uses DuckDuckGo with no setup, or Google Programmable Search (API key + engine ID) or your own SearXNG server. Pages are turned into plain text and treated as untrusted; addresses on your own network are blocked, including after redirects. The phone has the same two tools (DuckDuckGo). Roxanne and Loona on a Letta agent keep the tools their agent has.

## Several voice recordings
Settings → Listening → "Add a recording of my voice (20 s)" can be pressed several times (up to 12 are kept), e.g. normal, quiet, tired, far from the mic. A voice only has to match one of them. The Strict/Loose slider sets how close that match must be.

## Art
Characters can draw: ask them ("draw me a fox at dawn"), or use Settings → Art → Draw. An art-director step first rewrites a short idea into a detailed prompt (subject, composition, lighting, palette, style) and a tailored negative prompt, which matters more for quality than anything else. Generators: the free online one (no setup, FLUX; the prompt is sent to image.pollinations.ai), your own Stable Diffusion WebUI / Forge (private, supports a second hires detail pass, any checkpoint such as SDXL or Flux), or any OpenAI-compatible `/images/generations` server. Pictures are saved under the data folder (`art/`, newest 200 kept) and shown in the chat. The phone has the same tool and generators (Agent settings → Art); pictures are shown after the reply and saved to Pictures/Alongside.
