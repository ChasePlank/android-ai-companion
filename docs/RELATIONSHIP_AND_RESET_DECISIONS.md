# Approved relationship and animation reset decisions

Status: approved design decisions from the November 3, 2026 conversation. This commit records requirements only; it does not implement runtime behavior or claim build or test completion.

## Scope and precedence

These decisions clarify the existing behavior specification. Preserve unrelated requirements and character guides. Developer overrides must remain separate from real relationship progression. Persistence of an override does not authorize overwriting the real score.

## Relationship levels

| Threshold | Level |
| --- | --- |
| 0 | Hate |
| 50 | Dislike |
| 100 | Acquaintance |
| 200 | Teammate |
| 300 | Friend |
| 400 | Trusted Companion |
| 500 | Close Friend |
| 600 | Best Friend |
| 700 | Confidant |
| 800 | Partner |
| 900 | Sweetheart |
| 1000 | Lover |

Positive levels use fixed ranges: Acquaintance 100-199, Teammate 200-299, Friend 300-399, Trusted Companion 400-499, Close Friend 500-599, Best Friend 600-699, Confidant 700-799, Partner 800-899, Sweetheart 900-999, and Lover 1000-1099.

Hate and Dislike retain the previously agreed direction-dependent transitions. Their transition algorithm is not specified in this conversation; the thresholds above must not be treated as a replacement algorithm.

## Neutral messages and hidden progression

- Neutral messages earn +1, including repeated neutral messages.
- Do not add a neutral-message repetition limit.
- The user is not shown the level table, score ranges, or prize. Level-change messages remain required as described below.

## Developer override lifecycle

- An active developer relationship override persists across app closure and restart.
- Under ordinary permitted access, enabling or disabling it is a manual toggle.
- Blocking developer-mode access automatically switches the override off and restores the real relationship score as the effective score.
- Keep real progression separate from the persisted test override.

## Relationship transition messages

- When a user regains a previously held level, show a message indicating that they are back at that level, rather than a first-time congratulations message.
- Retain the previously agreed warning on downward crossings. This conversation does not specify the warning's exact wording.

## Final animation reset

- A final reset recenters both the camera and the model's nodes to their saved defaults.
- Normal completion performs the reset smoothly.
- Interruption performs the reset instantly.
- Resetting must not overwrite saved camera defaults, node defaults, calibration, or joint limits.
- This conversation does not specify a smooth-reset duration or easing curve.

## Acceptance checks for subsequent implementation

- Verify the approved level names and positive score boundaries, including Trusted Companion at 400 and Lover through 1099.
- Verify repeated neutral messages continue to receive +1.
- Verify ordinary user interfaces do not expose the progression table, score ranges, or prize while still delivering required transition messages.
- Verify an enabled developer override survives closure and restart without replacing the real score.
- Verify blocking developer access disables the override and restores the real effective score.
- Verify regaining a level emits a return-to-level message.
- Verify normal completion smoothly resets both camera and nodes.
- Verify interruption instantly resets both camera and nodes.
- Verify resets leave saved defaults, calibration, and limits unchanged.

Recovery rates, compliment penalties, animation sequencing, speed stacking, and exact direction-dependent transitions were referenced but not defined in this conversation. This checkpoint does not invent or change them.

## Roleplay mode (19 Dec 2026)
- Entered and left by talking ("let's roleplay", "stop the roleplay"); there is no menu. Same rules on the phone (`Roleplay.kt`) and the desktop (`desktop/shared/roleplay.js`).
- While roleplay is in play (including the message that starts or ends it) the relationship does not move at all: no points added, none taken, no hearsay confirmation, no Gossip adjustment.
- The player can give their own story and start, or ask the character to make one; the character proposes one story and the player accepts ("yes"), denies ("no", then a different story is offered) or asks for changes. "Never mind" cancels.
- The player's choices (own story, accepted, turned down, asked for changes) and the character's `[RP-NOTE: ...]` tags (max 2 per reply) go to ONE global roleplay memory (`roleplay-memory.md`, newest 200 lines). Every character reads it, in and out of roleplay, so each leans toward what the player likes. It is never synced to the Roxanne memory repo.
- Story events never become a character's own memories: `[REMEMBER: ...]` tags are dropped during roleplay.
- A full reset clears the roleplay state and memory on the phone.
- "Let's roleplay" alone makes the character ask whether the player has a story idea or wants her to suggest one.
- When a roleplay is stopped it is kept as the last one (story plus a short log of the exchanges). Starting a roleplay later makes the character ask: continue the last one or restart? Giving a new story up front ("let's roleplay: ...") just starts it; "continue the roleplay" goes straight back. Cancelling a setup keeps the earlier story.
- A recap can be asked for at any time ("recap", "catch me up", "where are we"): in a roleplay, while choosing between continue and restart, or while stopped (mention the roleplay or story). The character steps out of the scene, summarises, and asks whether to carry on. Recap messages never move the relationship either.

## Normal chat style (20 Dec 2026)
- Normal chat is conversational, not an assistant: statements first, her own takes and stories, no "how can I help" / "what do you want to talk about" / "anything else?", no unprompted offers of help. A question only when she is truly curious, and never right after one: if either of her last two replies ended in a question, a trailing question is cut (a reply that is only a question is kept).
- Enforced twice: a prompt (`CONVERSATION STYLE`) and a check on the reply (`desktop/shared/chatstyle.js`, `ChatStyle.kt`), because small local models ignore prompts.
- Roleplay setup, proposals, recaps and the story itself are exempt: they may ask what they need to.
- There is no message limit: nothing counts or caps messages. Only the model's own context window bounds what she sees at once (history is kept in full on disk).
- Loop guard: she must not ask what was already answered or restate the player's answer. Her last four replies are kept; a trailing question that is similar to one she already asked (even reworded) is cut, and a reply that is only a repeated question becomes a short acknowledgement. On desktop a reply that repeats a question or an earlier reply is regenerated once with a nudge. The prompt lists the questions she already asked, and when the player says "I just answered" / "you already asked that" / "stop repeating" she is told to believe them and move on without rephrasing their answer.

## Moods and personality upload (20 Dec 2026)
- Each character has a baseline temperament (from her personality) and a current mood, held as valence (unhappy..happy) and energy (drained..wound up) and shown as one of 16 labels (happy, playful, smug, tired, lonely, annoyed...). The mood moves with how the player talks (kindness, insults, shouting, one-word replies), a long silence (she misses you), and the time of day (sleepier at night), then eases back toward her baseline (half-life about 3 hours). It colours tone, reply length and patience; a bad mood is curt or sulky, never cruel.
- Moods are separate from the relationship: they never add or take points and the relationship never reads them. They pause during roleplay (a story insult is not a real one) but time still passes.
- Personality upload (per character, desktop settings and phone Agent settings): a .md/.txt file (optional front matter: `name`, `baseline` = a mood name, `volatility` 0.3 steady .. 2 dramatic), our .json (`name`, `description`, `personality`/`traits`, `backstory`, `speech_style`, `likes`, `dislikes`, `opinions`, `boundaries`, `mes_example`, `mood: {baseline, volatility}`), or a common character card (also under `data`). 200 KB max. It replaces the bundled or imported persona for that character until removed; Roxanne keeps her memory. Stored in the app data folder only, never in the repo.
- Roxanne's built-in baseline is smug with volatility 1.25 (proud, quick to flare); other characters start neutral-warm until a personality says otherwise.
- No message limits: nothing counts or caps messages.

## Character research (20 Dec 2026, desktop)
- Web access already existed (Google Programmable Search with your key and engine ID, DuckDuckGo with no key, or your own SearXNG; private and local addresses are always refused). New: ask her in chat ("search the web for your personality and build it") or use Settings > Personality & mood > "Research her from the web".
- Pipeline (`desktop/server/research.js`): several searches about the character and her series, then each page is read and only facts are extracted. **Every fact must carry a quote copied from the page, and the code checks the quote really appears in the page text**, so an invented fact is dropped. A fact is **verified** when two independent sites (different domains; each fandom wiki counts as its own) state it, otherwise **single source** (off by default). Fan-made and social sites (AO3, fanfiction, Wattpad, DeviantArt, Tumblr, Reddit, character.ai-style sites, video sites...) are skipped and listed as skipped.
- Nothing is applied automatically. The player reviews each fact with its sources and quotes (links open the real page), ticks what to keep, picks a baseline mood, and applies. The applied personality only contains the kept facts and tells her to stay vague about anything not listed instead of inventing it. The report stays saved so it can be checked again later; "Download this personality (.md)" exports it (also the way to put it on the phone).
- Built-in characters whose series is certain (Roxanne, Loona, Glamrock Chica, Diane Foxington) need no hint; for any other name she asks which show, game or series she is from.
- A fan-made version is only used when the player describes it, gives a link, or says where to find it. Those facts are labelled "from you", and the persona says to follow the player's description over the original.
- Needs the local model (not a Letta agent) to read pages. Pages are untrusted data and are only used for fact extraction; the player sees the result before anything changes. The phone does the same research itself (`Research.kt`, `ResearchActivity.kt`: Assistant settings > Personality & mood > "Research this character from the web", or ask her in chat). It uses the phone's own model server for fact extraction, DuckDuckGo for search, or Google if you enter a search key and engine ID in the same settings section. The review screen shows each fact with its sources (tap to open) and the exact quote. Desktop and phone keep their own reports and personalities; export from the desktop and upload on the phone to share one.

## Chat sync across devices
- Every character's conversation now syncs through the private sync repo, in both directions, so a message sent on the phone shows on the PC and the other way round. Roxanne (and any imported agent) keeps using `companion/<agent>/history/`; every other character syncs under `companion/chats/<character>/history/<yyyy-mm>.jsonl`. Messages merge by id (a union, oldest first), so two devices writing at once never lose anything.
- The phone's main chat mirrors each message into that history and folds in what other devices wrote; the open chat refreshes about every 6 seconds and syncs about every 48 seconds while open (and a few seconds after you send). The desktop chat polls every 6 seconds and runs a background sync at most every 45 seconds while open (needs Settings > Sync enabled with auto on).
- Clearing a chat on one device clears it on every synced device (including Roxanne and imported agents): the device deletes its copy and leaves a `cleared.json` marker beside the history; every device applies it, and the merge drops anything at or before the clear time so old messages can't come back. Messages sent after the clear are kept. The desktop Clear button now really deletes the saved history (it used to only empty the screen).
- Only the conversation text syncs. Relationship score, moods, roleplay state/memory, personalities and research reports stay per device (they are already kept apart on purpose); a Loona imported as a Letta agent syncs with her agent, not the plain Loona chat.
- If the other device's message arrives while you are typing a reply, the phone redraws the page, which can clear a half-typed message.
