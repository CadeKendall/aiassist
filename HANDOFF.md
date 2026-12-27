# Handoff: AI Assist overlay

## What this is
A quick-answer panel for Windows. Alt+Space opens a small bar over whatever you are doing; the answer appears in it in one to three sentences, with a picture only when one helps. A button turns it into the narrated lesson the app was first built around. It studies how HeyClicky behaves but is original code. AI comes through the user's existing Claude Code login (Codex CLI is still available with `OVERLAY_PROVIDER=codex`, but the user does not plan to use it).

The owner's words for the goal: "I am working on something and I want to know an answer", concise, not in the way, looking like Apple's UI.

The older windowed "workbench" Codex built was deleted on 2026-12-02. It is only in the first ("Baseline") commit.

## Where things stand
Local branch `overlay-prototype` tracks GitHub `main`; push after every commit. Working: all three ways to ask, screen awareness, streamed 3D and 2D lessons, mute, tray menu, Start Menu entry and start with Windows. The user runs it during lectures.

Timing on this machine with Claude Sonnet: a quick answer starts 0.7 to 3 s after Enter and is complete in 1.2 to 3.5 s. A full lesson's first line comes 1 to 4 s after asking.

## How it fits together
- `electron/overlay-main.ts`: main process, windows, hotkeys, capture, tray.
- `electron/claude-assistant.ts`: the default connection. One long-lived `claude --print` process speaking stream-json, so follow-ups remember the session until it has been idle for 30 minutes or has had 40 questions, when a fresh one replaces it. An answer that times out also ends the session, because replies are matched to questions by counting. Started with `--tools ""`, `--strict-mcp-config`, `--setting-sources ""`, `--safe-mode`, `--permission-mode dontAsk` and `--no-session-persistence`; the instructions go in through `--system-prompt-file`. Stopping sends an `interrupt` control request, and replies are numbered so a stopped answer's late result is ignored. Model is `sonnet` (first line in 1 to 4 s); `OVERLAY_MODEL` overrides it.
- `electron/lesson-assistant.ts`: the `Assistant` interface, the instructions every model gets, and the older Codex app-server connection. One conversation serves both modes: a message with `QUICK_NOTE` gets a quick answer, and one without gets a lesson.
- `overlay/ask.ts`, `ask.css`, `theme.css`: the panel. It is an ordinary window with Windows acrylic, not a transparent one, because only that gets real glass, rounded corners and a shadow. Windows makes acrylic solid when the window loses focus, so the page switches to a solid color then. The page reports its height and the main process sizes the window.
- `overlay/picture.ts`: a quick answer's picture, drawn by the same `Stage` and `Board` as a lesson. `LessonStream` reveals all of it at once, since there are no spoken lines to follow.
- `electron/speaker.ts`, `speaker-worker.ts`: the Kokoro voice, in a process of its own that ends after 3 idle minutes because it holds about half a gigabyte. Only Listen downloads it; lessons use it if it is there and the Windows voice if not.
- `shared/lesson.ts`, `shared/lesson-stream.ts`: the lesson format, checked one piece at a time as it is written. Lessons are data; nothing in them is executed.
- `overlay/geometry.ts`: turns parts into surfaces, including the library of ready-made components. `shared/blob.ts` builds organic shapes. `shared/layout.ts` positions diagrams. `shared/model-repair.ts` fixes common mistakes as each piece arrives.
- `overlay/stage.ts` (Three.js), `overlay/board.ts` and `shared/diagram.ts` (2D SVG), `overlay/narrator.ts` (speech), `overlay/main.ts` (plays the lesson).
- `shared/about.ts`: what goes with a question about a clicked part: its name, the lesson's title and the last lines spoken, because a replayed lesson may be from a conversation Claude no longer has. `Stage.pick` clicks through see-through shells and cut-away halves; `Board.pick` answers with a ready-made picture's named group, and never its backdrop.
- `electron/history.ts`: the last 50 finished lessons, saved as JSON and checked again when loaded.
- `electron/whisper.ts`: local speech recognition, downloaded on first use into `%APPDATA%\aiassist-overlay\whisper`.

## Rules that must survive
- Study HeyClicky, then write original code. Do not copy its code, prompts, shaders or assets, bypass its login or billing, use its servers, or read its `auth.bin` or history. Research stays outside this repo, in `C:/Users/Temp/heyclicky-research`.
- The AI runs with no tools. Never execute anything a lesson contains.
- The microphone is on only while the talk keys are held.
- A picture of the screen is sent only with a question, and Ctrl+Alt+S turns that off. The thumbnail must always be exactly what will be sent: it is taken when the panel opens, and again when you come back to it from another app.
- The app is visible in other people's screenshots and screen sharing unless the user turns that off. It hides only from the pictures it takes itself (`photographDisplay`). An AI helper that hides itself looks like a cheating tool, so do not make hiding the default.
- Clicking elsewhere never throws away an answer or a draft. Only an empty bar closes by itself.

## Model and diagram quality
The model writes short descriptions, and code does the drawing. A new library part goes in `COMPONENTS` in `overlay/geometry.ts`, `COMPONENT_TYPES` in `shared/lesson.ts`, and the part list in the instructions. Materials are plain shaded finishes on purpose: the user ruled out realistic lighting, shadows and reflections as too much computation.

## Note and pointer
A lesson plays inside a solid card that can be dragged by its title bar. Closing it does the same as Ctrl+Alt+X. The overlay window still ignores the mouse everywhere except over the note: `updateNoteClicks` in `electron/overlay-main.ts` polls the cursor, because Windows can only switch click-through for a whole window. The pointer is a ring in `overlay/pointer.ts` that pulses once on what is being talked about, and never moves the real mouse. `shared/pointer-plan.ts` decides where it goes from each line's steps and words, so Codex does not have to write it. The overlay cannot take focus, and Chromium discards real clicks on such a window (`WM_MOUSEACTIVATE` answers no-activate-and-discard). That keeps a click on the note from reaching the app underneath or taking its focus, so presses are read from the global hook and handed to the page with `sendInputEvent`. Events sent straight to the window skip this step, so they cannot prove real clicks work. `OVERLAY_NOTE_TEST=drag`, `close` or `click:x,y` (fractions of the note) runs the press handling with a stand-in pointer.

## Subject packs
`shared/packs/` holds 89 ready-made pictures: finance (`finance.ts`, plus `investing.ts`, `derivatives.ts`, `corporate.ts` and `economics.ts`, 53 forms in all), coding, LLM use and mechanical engineering (`coding.ts`, `llm.ts`, `mechanical.ts`). Each finance pack has its own math tests (`tests/<pack>.test.ts`) and stress cases (`tests/stress-<pack>.ts`). The AI writes one short `{"diagram":{"type":"option_payoff",...}}` line; the form checks its fields with zod, works out the numbers and lays out ordinary figures, so nothing new is sent to the overlay and the math cannot be wrong. They are data shipped with the app, not training, and every form is always available.

To add a form, add one `form(name, doc, schema, sample, draw)` to a pack. Its instructions for Codex are built from `doc`, and `tests/packs.test.ts` picks it up from the registry. Add its largest allowed input to `tests/pack-stress.ts`. Tests cannot see overlapping text, so look at the form rendered too.

Roles decide when things appear: scenery goes into one `backdrop` group that the pointer ignores, which also keeps big pictures under the 40-reveals-a-line limit. A section with the `step` role appears one per line unless the lesson shows it itself.

## Ready-made 3D models
`shared/assemblies/` holds tested models: `four_stroke_engine`, `heart`, `gear_train`, `dc_motor`, and the mechanisms `four_bar_linkage`, `planetary_gear`, `cam_follower` and `hydraulic_press`. Codex writes `{"model":{"type":"heart"}}` and then ordinary sentences. Everything is computed in code: linkages come from one crank angle, gear spacing and mesh from tooth counts, and each pose is sampled into an `animate` step, so linked parts cannot come apart.

Each model has named stages, each made of ordinary steps, so the overlay and saved lessons know nothing about models. `LessonStream` picks the stage for a line from an explicit `phase` step, or else from the words in the sentence; a line about no stage, and always the opening line, goes to the `idle` stage so that the model keeps moving. Leaving a stage undoes what it switched on (`undo` in `common.ts`). Motion that should never restart goes in `always`, which runs once. Once a model is in use, steps written by Codex are ignored apart from `phase`, because one stray `unlabel` or `stop` broke a stage.

To add a model, add one `form(...)` returning an `Assembly` and register it in `index.ts`; `tests/assemblies.test.ts` checks it from the registry. Tests only prove the numbers, so render every stage and look at it too. Labels sit above a part by its radius, so a big moving part's label can cover what is above it.

## Testing
`npm run build:overlay`, then `npm test`. `scripts/check-overlay.ps1 -OutDir <existing folder>` checks click-through, focus and capture exclusion.

The user is often using this computer, sometimes in a lecture. So tests should not take over the keyboard or mouse, and should run muted:
- Setting any `OVERLAY_` variable except `OVERLAY_PROVIDER`, `OVERLAY_MODEL` and `OVERLAY_EFFORT` makes a separate copy with its own data and no single-instance lock, so a test cannot disturb a running overlay. Stop only the process you started.
- `OVERLAY_MUTED=1` silences speech. `OVERLAY_LOG=1` logs to stdout. `OVERLAY_EXIT_AFTER_MS` ends the run.
- `OVERLAY_VOICE_FILE` runs a WAV through Whisper as if spoken. `OVERLAY_QUESTION` asks a typed question at startup, as a full lesson with `OVERLAY_LESSON=1`. `OVERLAY_OPEN=1` opens the panel. `OVERLAY_THEME=light` or `dark` overrides Windows.
- `OVERLAY_SCREEN_FILE` replaces the screen with a made-up image. **Use it for every live run**, or a test sends the real desktop to the AI.
- `OVERLAY_LESSON_FILE` plays a saved lesson without any AI. `OVERLAY_SHOW_IN_CAPTURE=1` makes the overlay visible to screenshots.

## Not done or not verified
- Alt+Space with a real key press, and with another launcher competing for it. A test copy never registers it.
- The Kokoro voice by ear: it has produced sound data and played muted, but nobody has listened to it.
- `sharp` and `tar` are pinned in `overrides` for security fixes. The voice library asks for older ones, but uses neither.
- Multiple monitors: the overlay appears on the screen under the mouse, but this machine has one screen, so that has never been seen working.
- Fullscreen apps: lessons are lifted back on top every 1.5 s. Tested against a small always-on-top window, not a real fullscreen app. Exclusive-mode games will still cover it.
- Not tested with real key presses or sound: Ctrl+Alt+M, Ctrl+Alt+S, real speech timing, and interrupting a lesson while it is being written.
- Keyboard hook recovery: reinstalling is tested, but the case where the hook cannot see the talk keys being released (going by key repeat instead) has not been exercised.
- The pointer's timing against real speech is also untested, since test runs are muted.
- Long sessions beyond 16 questions. Over 16 questions with a screen picture each, the first line stayed at 3 to 5 s with no upward trend.
- It runs from this folder, so moving the folder breaks the shortcut. Run `scripts/install-windows.ps1` again afterward. There is no packaged installer.
