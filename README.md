# AI Assist

A local Windows explainer with no app window: ask out loud, by typing or by circling part of your screen, and the answer appears over your desktop as narration, captions and a live model or diagram. This is an original implementation. It does not bundle HeyClicky binaries or drawing scripts.

## Getting started

Set it up once, in this folder:

```
npm install
npm run build:overlay
npm run install:windows
```

That adds **AI Assist** to the Start Menu and starts it with Windows, so you never need a terminal again. Untick **Start with Windows** in the tray menu if you'd rather start it yourself, or run `scripts/install-windows.ps1 -Remove` to undo both. Double-clicking `Launch.cmd` also starts it. Opening it while it is already running opens the question box. It runs from this folder, so if you move the folder, run `npm run install:windows` again.

## Using it

It runs in the background with no window. Press **Ctrl+Alt+A**, type a question and press Enter. Claude writes a lesson, which plays as speech, captions and either a 3D model or a 2D diagram or graph, then hides itself. Clicks pass through the overlay, and it stays out of screenshots.

- **Hold left Ctrl+Alt and drag** to circle part of the screen, then type your request in the box that opens. Only the circled area is sent to Claude, and Enter on its own asks for an explanation
- **Hold Ctrl+Alt+V** and speak, then let go to send (press X while holding to discard). With the circle prompt box open, your speech becomes the request about that area. The first use downloads whisper.cpp and its 148 MB speech model, and speech is transcribed on this computer
- **Ctrl+Alt+A** asks a question (Esc closes the box)
- **Ctrl+Alt+R** replays the last lesson, or a built-in demo
- **Ctrl+Alt+X** stops the current answer
- **Ctrl+Alt+M** turns speech off or on, for captions and the model only. It is remembered between runs
- **Ctrl+Alt+S** turns screen sharing off or on. While on, spoken and typed questions include a picture of the screen under your mouse, so you can ask "what does this slide mean?". It is on by default and remembered between runs
- **Ctrl+Alt+Q** quits
- The dot in the system tray has the same options

It uses your existing Claude Code login: install Claude Code and run `claude` once to sign in, with a Claude Pro, Max, Team or Enterprise plan or an API key. Claude runs with no tools, no MCP servers, no settings, hooks or plugins, and nothing is saved to its history, so all it can do is write a lesson. To use the Codex CLI instead, start it with `OVERLAY_PROVIDER=codex`. Lessons are built from checked data: a library of ready-made parts, expressive shapes such as lathes, pipes and organic blobs, materials, motion, and diagrams the app lays out by itself. Lessons play while they are being written: each piece is checked as it arrives (`shared/lesson-stream.ts`), bad pieces are skipped, and nothing in a lesson is executed. Only the text of what you say is sent to Claude, never the audio. A picture is sent only with a question: the circled area if you circled one, otherwise the whole screen unless Ctrl+Alt+S has turned that off. The overlay's own windows are not in the picture.

To check how Windows sees the overlay, run `scripts/check-overlay.ps1 -OutDir <folder>`. It takes a screenshot of your screen and saves it in that folder.

## The older windowed workbench

Everything below describes the earlier windowed app, which is still in this repo but is no longer being developed. Install Node.js and the Codex CLI, sign in with `codex login`, then run:

```
npm install
npm run build
npm start
```

The **Connect** control uses your installed Codex CLI and its existing login. Model requests use your account and need an internet connection. The app starts its own conversation; it does not control or read this Codex chat. Examples, animation, diagrams, charts and saved lessons work locally. `CODEX_EXECUTABLE` can specify an absolute native Codex executable when it is not found automatically.

## Try it

- Open the piston example, orbit the model, select the piston and ask, “Highlight this part and explain what it does.”
- Ask, “Plot these measurements: (0, 2), (1, 4), (2, 3). X is time in seconds; Y is position in meters.” Then ask to recolor the series without changing the numbers.
- Ask for a diagram of how a water cycle works. Select a stage and ask for more detail.
- Save a lesson, close the app and reopen it. Loading restores the visual and conversation; your next request resumes the saved Codex thread.

Use the pin control for an always-on-top window. Ctrl+Shift+Space brings it forward. Screenshot attachment is explicit: choose a screen/window, inspect the preview, then send your request. An attachment is sent to Codex with that request, not continuously. Saved lesson JSON contains the scene and discussion, not screenshot pixels. Narration uses the operating system's speech voices. If in-app dictation is unavailable, focus the prompt and use Windows **Win+H**.

## Architecture

Electron main process owns the Codex child process, local persistence and narrowly scoped desktop operations. A sandboxed renderer owns React, Three.js and SVG; it has no Node access. Codex uses local app-server JSON-RPC over stdio, with streamed text and experimental dynamic drawing tools. `replace_scene` and `update_scene` accept bounded, validated JSON. No model-generated JavaScript is executed. Named parts and full current scene state carry selection context into follow-ups.

The tutor uses a read-only Codex sandbox, disables shell/app tools in its configuration, declines system approval requests, and asks the model to use only drawing tools. It inherits the installed CLI's authentication and applicable managed configuration. Its isolated working directory is inside app data. It does not change your global Codex settings.

Lesson files live in the app's user-data `lessons` directory (normally `%APPDATA%/aiassist/lessons`). Export/import JSON is portable; imported conversation IDs can resume only when that Codex thread is available under the current login. If a thread is unavailable, start a new lesson with the imported visual as context.

## Limits of this first version

The geometry vocabulary is boxes, spheres, cylinders, cones, tori and arrows composed into models; it does not generate downloadable production meshes or import arbitrary CAD assets. Animations are local rotations/translations, not physically simulated mechanisms. Charts display explicit numerical samples and provenance; the app cannot independently guarantee scientific claims from a model. Scene changes appear when each complete drawing tool call arrives, rather than partially executing streamed code. Narration reads completed explanations; word-level synchronization is not implemented. Built-in speech recognition depends on runtime support; Windows dictation remains the fallback.

The app-server dynamic-tool protocol is experimental. The integration was implemented against local Codex CLI 0.166.0. A CLI upgrade may require an adapter update. This is a runnable local development build, not a signed installer or an auto-updating distribution.

## Checks

```
npm test          # validation and persistence tests
npm run build    # TypeScript and production bundles
npm run test:ui  # Electron interaction tests
npm run test:live # small real model calls using existing Codex account
```

Live checks incur ordinary account usage. Evidence and test screenshots are written under `.smoke-data/` (ignored by version control). Test fixtures are separate from live model proof.

Official integration reference: [Codex app-server](https://learn.chatgpt.com/docs/app-server).
