# lilith

A chat app for your local Ollama models, with an animated pixel-art mascot, live system stats, web search, and study tools. It comes as a **terminal app**, a **desktop app** built for studying, and an **Android app** that runs the desktop app on your phone.

![lilith in the terminal](docs/terminal.png)

| Desktop app | Your sources |
|---|---|
| ![The desktop app answering a maths question with the study tools open](docs/desktop-chat.png) | ![Pasting links into your sources library](docs/desktop-sources.png) |

## Features

- **Local models through Ollama** (and llama.cpp), streamed, with thinking support and live speed, context and VRAM readouts.
- **Web search and page reading** the model can call on its own. It cleans pages of ads and clutter and keeps only the passages relevant to your question.
- **Your sources:** paste links to sites and pages, and lilith reads them into a local library she can answer from, even offline.
- **Study tools** (desktop): tutor modes, spaced-repetition flashcards, quizzes, notes, AI mind maps, and a study pack PDF at the end of a session.
- **Images:** paste or snip a screenshot, and the model can point at parts of it, cut them out, or pull in diagrams from the web.
- **A mascot with an attitude.** She animates, comments on what you asked and on what the model is doing (searching, thinking for a while, done), greets you by time of day, and can make the model answer in her voice (`/sass`).
- **Chat folders** (desktop and phone): file chats into folders and drag them into any order.
- **Optional Claude models** (`claude:opus`, `claude:sonnet`, `claude:haiku`) through an installed, logged-in Claude Code CLI.

## Requirements

- **Windows 10/11** (the launchers and some system stats are Windows-specific; the core runs anywhere Node does)
- **[Node.js](https://nodejs.org) 18+**
- **[Ollama](https://ollama.com)** with at least one model (`ollama pull qwen3.5:9b`). lilith starts Ollama if it isn't running.
- **Windows Terminal** for the terminal app (the old console can't draw the mascot properly)
- Optional: **nvidia-smi** for GPU stats, **Docker** for SearXNG (better search), an embedding model (`ollama pull nomic-embed-text`) for smarter ranking of your sources

## Getting started

```powershell
git clone <repo-url> lilith
cd lilith
```

**Terminal app:** double-click `lilith.cmd`, or run `node app.mjs`. It has no npm dependencies.

**Desktop app:**

```powershell
npm install
npm run app          # run it straight from the repo
npm run build:app    # or package a standalone Lilith.exe into dist\
```

`npm run web` runs the desktop UI in your browser instead (Edge app mode), with no Electron.

Optional no-console launchers: `launcher\Lilith.cs` (terminal app) and `launcher\LilithApp.cs` (desktop app). Build them with the `csc` command at the top of each file.

## Terminal app

Type a message and press **Enter**. **Alt+Enter** adds a new line, **Esc** stops a reply. **Tab** completes commands and `@file` paths. Type `/help` for everything.

| Command | What it does |
|---|---|
| `/models`, `/model <name>` | List models, switch model (other loaded models are unloaded to free VRAM) |
| `/new`, `/chats`, `/prev`, `/next` | New chat, chat manager (Ctrl+O), move between chats |
| `/settings` | Settings panel (Ctrl+S) |
| `/system <text>` | Standing instructions for the model |
| `/web on` / `always` / `off` | Model decides when to search / search every message / no internet |
| `?question`, `/search <q>` | Search first, then answer |
| `/think on` / `off` / `auto` | Thinking for models that support it (Ctrl+T shows it) |
| `/ctx <tokens>`, `/temp <0-2>` | Context window, temperature |
| `/retry`, `/edit`, `/undo` | Redo or rewrite the last exchange |
| `/copy`, `/copy code`, `/save` | Copy the last reply or its code, save the chat as Markdown |
| `/study <topic>`, `/teach`, `/quiz`, `/flashcards`, `/notes` | Study mode and study helpers |
| `/continue`, `/shorter`, `/simpler`, `/tldr`, `/translate <lang>` | Quick follow-ups on the last reply |
| `/sass on` / `off` | The model answers in her voice |
| `/mascot her` / `classic`, `/glass on` / `off` | Pick the mascot, see-through background |
| `!command` | Run a shell command and send its output along with your next message |
| `/quit` | Close |

**Tabs:** **Alt+N** opens a new tab, **Alt+1…9** switches, **Alt+W** closes. Each tab has its own chat and model, and replies keep running in the background. If Claude Code is installed, tab 1 runs Claude models, with usage meters and Claude Code's own slash commands.

**Mascot keys:** **Ctrl+P** pats her, **Ctrl+G** toggles her glasses.

## Desktop app

The same lilith in her own window, built for studying.

![The desktop app's start screen](docs/desktop-home.png)

| Socratic tutor mode: she answers with questions | A quiz made from that conversation |
|---|---|
| ![A three-turn socratic tutoring session on SN1 reactions](docs/desktop-tutor.png) | ![A quiz generated from the tutoring chat, with the explanation for a wrong answer](docs/desktop-quiz.png) |

| Flashcards from the same chat, mid-review | A 144-node mind map, one branch open |
|---|---|
| ![Spaced-repetition review of a generated deck](docs/desktop-flashcards.png) | ![A mind map of cellular respiration with a node's details, maths and AI actions](docs/desktop-mindmap.png) |

![Chats filed into folders, and an answer with LaTeX maths](docs/desktop-folders.png)

- **Chat** with any model, with images (paste, drop, or snip with **Ctrl+Shift+S**), PDFs, LaTeX math and highlighted code.
- **Folders:** the folder button next to *search chats* makes one. Drag chats onto a folder to file them, or between chats to reorder; drag folders to reorder them. **⋯** renames or deletes a folder (its chats stay).
- **Search** (**Ctrl+K**): web, images, and your own chats, notes, cards and maps. Read a page in-app, ask about it, or turn it into a mind map.
- **Your sources** (the *sources* button): paste links.
  - A bare domain (`docs.python.org`) is a **site**. Searches can rank it first or stick to it, and **crawl** reads its pages into your library.
  - A link to one page is a **page**. It's read and saved, so answers can draw on it.
- **Web settings:** search depth, how recent results must be, preferred or only-these sites, blocked sites.
- **Study tools** (**Ctrl+B**):
  - **tutor**, in five styles: tutor, socratic, eli5, exam cram, feynman
  - **flashcards** with spaced repetition
  - **quizzes**
  - **notes**
  - **mind maps** with AI expand, cross-links, and PNG/SVG/Markdown export
- **✓ done** (**Ctrl+Shift+E**) wraps up a session into a study pack PDF: a recap, the mind map, notes, a glossary, cut-out flashcards, and your quiz mistakes.
- Also a pomodoro timer, read aloud, a mic, focus mode (**Ctrl+.**), and a daily streak. **Ctrl+/** lists every shortcut.

Desktop data (chats, images, decks, notes, your sources library) lives in `desktop\data\`. It's gitignored.

### Code mode

The **code** button in the top bar points lilith at a project folder. She then builds and changes software and websites by working on the real files: she reads, writes and edits them, searches the code, and (if you tick *let it run commands*) runs installs, builds, tests and git in that folder.

- **Each project has its own memory** in `<folder>\.lilith\` (it gitignores itself):
  - `history.jsonl`: every task, with what was asked, which files changed and what was done
  - `notes.md`: lasting facts like the stack, decisions and how to run it. You can edit them, and lilith adds to them.
  - a **map** of the files, what each defines, and what imports or links what, rebuilt before every task
- **The chat doesn't get in the way.** Each request carries that memory and only the last two exchanges, not the whole chat, and a long task drops old tool output once it gets big. A new chat on the same folder picks up where the last one left off.
- Local models need tool support (the *web* badge, e.g. `qwen3`). Claude models run through Claude Code inside the folder, with a fresh session per task.
- **preview site** opens the project's `index.html` in your browser.
- She can't reach outside the folder or touch `.git` directly. The phone app never gets code mode.

## Phone app (Android)

| Connect | Chats and folders | Tutor mode | Quiz | Mind map |
|---|---|---|---|---|
| ![Pairing with the PC](docs/phone-connect.png) | ![Chats in folders](docs/phone-chats.png) | ![A socratic tutoring session](docs/phone-tutor.png) | ![A quiz made from the chat](docs/phone-quiz.png) | ![The mind map on a phone](docs/phone-mindmap.png) |

`android/` is an Android app that opens the desktop app on your phone, served by your PC: chats, study mode, flashcards, quizzes, notes, mind maps, the study pack PDF, your sources and search. Your models and Claude run on the PC; everything is saved there, so it all shows up in the desktop app too. The phone's camera and gallery stand in for snipping, its keyboard's voice typing for the mic, and read aloud and downloads (PDFs, notes, maps) use the phone. Code mode, snipping the PC's screen and the PC's microphone stay on the PC.

On the phone: the menu button opens your chats and folders (long-press a chat to drag it), the top bar scrolls sideways to the rest of the tools, and back closes whatever is open. Updates to the desktop app reach the phone without reinstalling.

1. Install `Lilith.apk` from [Releases](../../releases) on the phone (or build it, below).
2. On the PC: click **connect phone** at the bottom of lilith's left panel (or open **settings → your phone**), switch it on, and scan the QR code from the phone app. To use it away from home, install [Tailscale](https://tailscale.com) on the PC and the phone first; the code includes the Tailscale address.
3. If the phone can't connect at home, Windows' firewall is blocking the port: the settings section has a button that copies the one-line fix for an admin PowerShell.

**Share to lilith:** share a screenshot, a photo, a PDF or a link from any app and pick *Ask lilith*. It opens in a new chat, ready for your question.

The remote port only passes through what the phone needs (never snipping, the microphone, code mode, project files or the phone settings themselves), and only with the token. *new token* in settings replaces it; `npm run remote` and `node desktop/remote.mjs on | off | new` do the same from a terminal. It's plain http, so use it over Tailscale or your own Wi-Fi and don't forward it to the internet. Build the app with `android\gradlew.bat assembleRelease` (needs JDK 17 and the Android SDK); the APK lands in `android\app\build\outputs\apk\release\`.

## Web search

lilith picks the best engine available and rechecks every 30 seconds:

| Engine | Needs |
|---|---|
| **SearXNG** (best) | Docker, running locally on port 8888 |
| Brave Search API | `BRAVE_API_KEY` environment variable |
| Ollama web search | `OLLAMA_API_KEY` environment variable |
| Bing | Nothing (the fallback) |

**SearXNG setup.** Create `searxng\settings.yml`:

```yaml
use_default_settings: true
server:
  secret_key: "change-me-to-something-random"
  limiter: false
search:
  formats: [html, json]
```

Then run:

```powershell
docker run -d --name searxng --restart unless-stopped -p 127.0.0.1:8888:8080 -v "${PWD}\searxng:/etc/searxng" -e SEARXNG_BASE_URL=http://127.0.0.1:8888/ searxng/searxng:latest
```

**How pages are picked:**
- Results are re-ranked for your question, and ads, tracking domains and duplicates are dropped.
- The top pages are read and cleaned of menus, banners and other clutter.
- Their passages are ranked together (BM25 with stemming, or by meaning if you have an embedding model), so only the relevant parts reach the model.

Local and private network addresses are always blocked.

## Tests

`npm test` checks her lines (topics, kinds of question, greetings, the thinking timer) and what the phone port lets through.

## Configuration

The terminal app saves settings to `config.json` (created on first run). The desktop app saves its own to `desktop\data\settings.json`.

| Environment variable | Effect |
|---|---|
| `OLLAMA_HOST` | Where Ollama runs (default `127.0.0.1:11434`) |
| `BRAVE_API_KEY`, `OLLAMA_API_KEY` | Search APIs, used when SearXNG isn't running |
| `LILITH_PORT`, `LILITH_DATA` | Desktop server port (default 7477) and data folder |
| `LILITH_REMOTE_PORT` | The phone app's port (default 7478) |

llama.cpp models can be added in `llama.json` (`server`, `port`, `models: [{ name, path }]`).

## Troubleshooting

| Problem | Fix |
|---|---|
| "can't reach ollama" | Start Ollama (`ollama serve`). lilith reconnects by itself. |
| Replies are slow | The model is partly on the CPU. Use a smaller model, a smaller `/ctx`, or `/think off`. |
| The mascot looks garbled | Use Windows Terminal. |
| Search results are poor or ask for a captcha | Set up SearXNG. |
| It forgets the start of a long chat | The chat is past the context window. Use `/new`, or raise `/ctx`. |
| `node` isn't recognized | Install Node.js. The launcher also checks `%ProgramFiles%\nodejs`. |

## Privacy

Chats, settings and your sources library stay on your machine. Web searches and the pages the model opens go out from your PC like normal browser requests. `/web off` (or *internet: off* in the desktop app) stops that.

## License

[MIT](LICENSE). The bundled libraries in `desktop/public/vendor/` (KaTeX, highlight.js, marked, pdf.js, DOMPurify, qrcode-generator, Cormorant font) and the Android app's QR scanner (zxing-android-embedded) keep their own licenses.

## Where the code is

| Path | What |
|---|---|
| `app.mjs`, `tui/` | The terminal app: `app.mjs` starts it, `tui/` has one file per part (tabs, commands, panels, drawing…) |
| `desktop/server.mjs`, `desktop/server/` | The desktop app's local server, one file per part |
| `desktop/public/app.js`, `desktop/public/js/` | The desktop window's page, one file per part |
| `webcore.mjs` | Web helpers and the private-address check, shared by both apps |
| `test/` | Tests: `npm run check` runs them and the linter |

In each of those folders, `index` loads the parts in order and `vars` holds the values that several parts change.
