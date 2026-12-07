# Companion for Windows

Electron + three.js desktop version of the Android companion. Roxy keeps the same persona and memory, and you can chat with any model installed on this PC.

## Run it

- Download the portable `.exe` from the **Windows app** workflow run (Actions tab, artifact `Roxy-Companion-windows`), or build locally:
  ```
  cd windows
  npm install
  npm run dist      # copies the GLB models, vendors three.js, builds dist/*.exe
  npm start         # run without packaging
  ```
- Install [Ollama](https://ollama.com) (or LM Studio / llama.cpp server) and pull a model, for example a Qwen model.

## Models and context

Settings lists every model installed on the server you point it at. Context window goes up to 262,144 tokens (or a custom value). Persona and memory scale with the window, and the oldest chat turns are dropped first when it fills.

## Sync

Roxy's persona and memory are not bundled in this public repo. Enter a fine-grained GitHub token (Contents read/write on the private memory repo only) in Settings. It is stored with Windows DPAPI and never reaches the UI. Memory merges by union of `- ` lines, so notes added on the phone or the PC are both kept.

## Characters and body control

- Roxy can move her own model by writing `[ACT: nod]` style tags: blink, wink_left, wink_right, nod, shake, look_left/right/up/down/center, squint, sleepy. The tags are removed before display and speech.
- Other characters start fresh: no persona, no memory, local history only. Loona has no mapped joints yet, so she stays still. Add your own via `%APPDATA%/<app>/characters.json` and `models/`.
- Use the Facing slider if a model loads turned away.
