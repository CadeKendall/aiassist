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
- **Click any part** of a model or diagram to ask about just that piece. The lesson waits while the question box is open, and Enter on its own asks for more detail. Your screen is not sent with these questions
- **Ctrl+Alt+R** replays the last lesson, or a built-in demo
- **Saved lessons** in the tray menu replays earlier ones, even after a restart. The last 50 are kept on this computer in `%APPDATA%\aiassist-overlay\lessons`, without the pictures of your screen, and the same menu deletes them
- **Ctrl+Alt+X** stops the current answer
- **Ctrl+Alt+M** turns speech off or on, for captions and the model only. It is remembered between runs
- **Ctrl+Alt+S** turns screen sharing off or on. While on, spoken and typed questions include a picture of the screen under your mouse, so you can ask "what does this slide mean?". It is on by default and remembered between runs
- **Ctrl+Alt+Q** quits
- The dot in the system tray has the same options

It uses your existing Claude Code login: install Claude Code and run `claude` once to sign in, with a Claude Pro, Max, Team or Enterprise plan or an API key. Claude runs with no tools, no MCP servers, no settings, hooks or plugins, and nothing is saved to its history, so all it can do is write a lesson. To use the Codex CLI instead, start it with `OVERLAY_PROVIDER=codex`. Lessons are built from checked data: a library of ready-made parts, expressive shapes such as lathes, pipes and organic blobs, materials, motion, and diagrams the app lays out by itself. Lessons play while they are being written: each piece is checked as it arrives (`shared/lesson-stream.ts`), bad pieces are skipped, and nothing in a lesson is executed. Only the text of what you say is sent to Claude, never the audio. A picture is sent only with a question: the circled area if you circled one, otherwise the whole screen unless Ctrl+Alt+S has turned that off. The overlay's own windows are not in the picture.

To check how Windows sees the overlay, run `scripts/check-overlay.ps1 -OutDir <folder>`. It takes a screenshot of your screen and saves it in that folder.

## Checks

```
npm test          # lesson format, forms, models, voice and connection tests
npm run build     # type check and build
```

The tests use stand-ins for Claude and Codex, so they need no account and cost nothing.

## Limits

There is no signed installer: it runs from this folder after the setup above. Lessons are made of checked data, so a model can only use the shapes, forms and ready-made models the app knows. A subject with no ready-made form or model is built from simple shapes, which works less well. Every number in a ready-made form is computed by the app, but what the AI says aloud is its own and can still be wrong.
