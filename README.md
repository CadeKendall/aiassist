# AI Assist

AI at your fingertips on Windows, without leaving what you are doing. Press Alt+Space, ask, and a short answer appears in a small panel at the edge of your screen, with a chart, diagram or 3D model when a picture explains it faster. One more click turns the answer into a narrated visual lesson. This is an original implementation. It does not bundle HeyClicky binaries or drawing scripts.

It is a study and work aid, not for exams or quizzes. Your course's rules on AI apply to it like any other AI tool.

## Getting started

Set it up once, in this folder:

```
npm install
npm run build:overlay
npm run install:windows
```

That adds **AI Assist** to the Start Menu and starts it with Windows, so you never need a terminal again. Untick **Start with Windows** in the tray menu if you'd rather start it yourself, or run `scripts/install-windows.ps1 -Remove` to undo both. Double-clicking `Launch.cmd` also starts it. Opening it while it is already running opens the question box. It runs from this folder, so if you move the folder, run `npm run install:windows` again.

## Using it

It runs in the background. Press **Alt+Space** (or **Ctrl+Alt+A**), type a question and press Enter. The first sentence is the answer. Esc closes the panel and puts you back where you were typing; clicking elsewhere leaves an answer on screen while you work.

- **Your screen is the context.** Opening the panel takes a picture of the screen under your mouse and shows it as a thumbnail. That exact picture goes with your question, so "why is this negative?" works. Click the thumbnail to check it, or × to leave it out
- **Follow up** by typing in the same panel. **+** starts over, and so does coming back after 10 minutes
- **Copy** and **Listen** are under each answer. Nothing is spoken unless you press Listen, which downloads a natural voice (92 MB) the first time and then runs on this computer
- **Full lesson** turns the answer into a narrated lesson with a large model or diagram
- **Click a picture** to enlarge it, and drag the panel by its top bar. It remembers where you put it
- **Hold left Ctrl+Alt and drag** to circle part of the screen, then type your question. Only the circled area is sent, and Enter on its own asks for an explanation
- **Hold Ctrl+Alt+V** and speak, then let go to send (press X while holding to discard). The answer appears without taking the keyboard from your app. The first use downloads whisper.cpp and its 148 MB speech model, and speech is transcribed on this computer
- **Click any part** of a lesson to ask about just that piece. The lesson waits while the panel is open. Your screen is not sent with these questions
- **Ctrl+Alt+R** replays the last lesson, or a built-in demo
- **Saved lessons** in the tray menu replays earlier ones, even after a restart. The last 50 are kept on this computer in `%APPDATA%\aiassist-overlay\lessons`, without the pictures of your screen, and the same menu deletes them
- **Ctrl+Alt+X** stops the current answer
- **Ctrl+Alt+M** turns the narration of lessons off or on, leaving captions and pictures. It is remembered between runs
- **Ctrl+Alt+S** turns pictures of your screen off or on for every question. They are on by default, and the choice is remembered
- **Ctrl+Alt+Q** quits
- The dot in the system tray has the same options, and can turn off Alt+Space, which Windows otherwise uses for a window's system menu. It can also hide the app from screenshots and screen sharing, which is off by default

It uses your existing Claude Code login: install Claude Code and run `claude` once to sign in, with a Claude Pro, Max, Team or Enterprise plan or an API key. Claude runs with no tools, no MCP servers, no settings, hooks or plugins, and nothing is saved to its history, so all it can do is write an answer. Questions and pictures go to Claude through your own account. To use the Codex CLI instead, start it with `OVERLAY_PROVIDER=codex`. Lessons are built from checked data: a library of ready-made parts, expressive shapes such as lathes, pipes and organic blobs, materials, motion, and diagrams the app lays out by itself. Lessons play while they are being written: each piece is checked as it arrives (`shared/lesson-stream.ts`), bad pieces are skipped, and nothing in a lesson is executed. Only the text of what you say is sent to Claude, never the audio. A picture is sent only with a question: the circled area if you circled one, otherwise the whole screen unless Ctrl+Alt+S has turned that off. The app's own windows are not in the picture. Quick answers are not saved; finished lessons are, as described above.

To check how Windows sees the overlay, run `scripts/check-overlay.ps1 -OutDir <folder>`. It takes a screenshot of your screen and saves it in that folder.

## Checks

```
npm test          # answer and lesson format, forms, models, voice and connection tests
npm run build     # type check and build
```

The tests use stand-ins for Claude and Codex, so they need no account and cost nothing.

## Credits

Icons are from [Lucide](https://lucide.dev) (ISC). The voice is [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0), run with kokoro-js, and speech recognition is [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT).

## Limits

There is no signed installer: it runs from this folder after the setup above. Lessons are made of checked data, so a model can only use the shapes, forms and ready-made models the app knows. A subject with no ready-made form or model is built from simple shapes, which works less well. Every number in a ready-made form is computed by the app, but what the AI says aloud is its own and can still be wrong.
