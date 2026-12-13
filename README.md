# Time-Travel Web

A local-first Chrome extension (Manifest V3) that turns your browsing into a map you can travel. Every page you visit becomes a node with a small screenshot, a short text snippet and a best-guess link to the page that led to it. You can scroll through the nodes on a twisting strip, see them as a tree or a list, compare two of them side by side, and search your history in plain words.

Everything is stored on your own computer (IndexedDB and `chrome.storage.local`). There are no dependencies and no build step.

This project was built with AI coding assistance under the author's direction.

## Load it in Chrome (unpacked)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this folder.
4. Click the extension's toolbar icon to open the dashboard.

After changing any file, press the reload icon on the extension's card.

## Features

Each line says how it is checked. **Tested** means an automated Node test covers its logic (`./check.sh`). **Needs your check** means it touches the browser (canvas, DOM, Chrome APIs) and has not been verified by the author in a real browser; the steps are in [QA_CHECKLIST.md](QA_CHECKLIST.md).

- **Recording** (tested logic, needs your check in Chrome): every normal http(s) page becomes a node with a title, a text snippet (about 600 characters, scripts, styles and form fields never read) and a small screenshot (visible tab only, at most 480 px wide JPEG, at most one per 2 s per tab; a failed screenshot never blocks the node). Single-page-app navigations are handled; the same URL in the same tab within 30 s updates the node instead of adding one, and a changed title updates it. Parent links survive a service-worker restart (kept in `chrome.storage.session`). Browser pages (`chrome://`, extension pages, `about:`, devtools, extension stores, `file:`) and incognito are never recorded; turning recording OFF takes effect immediately.
- **Exclude list** (tested): built-in banking, email, health and login rules plus your own entries: `example.com` (and subdomains), `*.example.com`, `example.com/private` (path prefix), `/admin` (any site), or a plain keyword.
- **Strip view** (default, needs your check): a ribbon on one 2D canvas with a focus card and a row of at most five cards. Layouts: Flow (a time line that branches into arcs where one page led to several; with no branches it looks like a plain line, and a saved "Line" choice becomes Flow), Arc (a bowl), Loop (a figure-eight). Scroll, swipe, drag, arrow keys; a timeline bar, a month rail, a hover preview, an Effects toggle. It shows the newest 60 pages and says so when there are more. The layout maths and 0, 1, 2 and 5000 node handling are tested; the drawing itself has only been run against a mock canvas.
- **Header views:** an infinity icon (Strip view) and a tree icon (Tree view) with instant tooltips; the plain **List view** opens from Settings > Views, shows a "List view" chip with an X in the header while open, and the X returns to the Strip.
- **Tree** (newest 300) and **List** (needs your check; data paths tested for 0, 1, 2 and 5000 nodes, with a visible "Showing the latest 300 of N" message).
- **Search** (tested): hybrid ranking; a time phrase ("two months ago", "last week", "in March") narrows the range. A chip shows **AI** (meaning plus keywords), **Keyword** (AI unavailable) or **Time** (only a time phrase). The score is labelled "relevance (relative)": a ranking aid, not accuracy. The headline demo query "the book I looked at two months ago" is covered by a test that runs on every day of a simulated year.
- **Compare** (tested logic, needs your check): pick two pages from the Strip, Tree or List; title, URL, time, screenshot (placeholder if none), the snippet with changed words highlighted, time gap, shared domain, keywords, branch path, and "Open both in new tabs".
- **AI indexing** (tested with a fake network, needs your check against real Ollama): a background queue embeds new pages one at a time, retries with growing waits, pauses while the provider is down and resumes when it is back, shows "Indexing x/y", aborts any request after 15 s, and re-indexes when the provider or model changes. Vectors from different models are never compared.
- **Storage and backup** (tested logic, needs your check): the Settings drawer shows page count and screenshot storage; screenshots are capped at about 300 MB (oldest removed first; pages are never deleted automatically); a warning appears at 4000 pages. **Export backup** (JSON; screenshots optional; never the API key) and **Import backup** (schema-validated, merged by id, bad files rejected with a message; AI provider settings are never imported).
- **Settings, errors, first run** (needs your check): recording, theme, effects, layout, exclude list and provider persist. A global error handler shows a toast and writes a line to **Diagnostics** (last 50 events, no URLs or keys, with a Copy button). A 3-step welcome appears when there are no pages.
- **Delete**: one page (its screenshot and vector go too; followers move up to its parent), or everything after typing DELETE.
- **Demo data**: invented sample pages (always labelled SAMPLE, dates computed from today) and optional import of titles and URLs from the last 30 days of Chrome history (asks for the history permission only when you press Import).

- **Source filter, demo mode, Hide my data, health check** (logic tested, UI needs your check): a header **Source** control (All, Mine, Sample) filters every view, the rail, counts, search and Compare; **Prepare demo** loads fresh sample pages, sets Source to Sample and Layout to Flow, and **Exit demo** restores your previous choices (your own pages are never deleted); **Hide my data** masks titles, addresses, snippets and screenshots of your own pages on screen; Settings > **Health check** runs PASS/FAIL/SKIP checks and can copy a plain-text report with no URLs or keys.

- **Delete pages recorded before...** (logic tested, UI needs your check): in Settings, choose a local date and time, see a preview (pages, screenshots, vectors, oldest, newest, how many remain), optionally export a backup first, type DELETE and confirm. Pages exactly at the time are kept; sample data is kept unless you tick the box; children are re-attached to the nearest remaining ancestor. Nothing is automatic or scheduled.

## AI search setup

AI search is optional. Without it, search still works by keywords and time phrases.

### Local Ollama (default, nothing leaves your computer)

1. Install Ollama and pull the embedding model: `ollama pull nomic-embed-text`.
2. Ollama blocks browser extensions by default. Set the `OLLAMA_ORIGINS` environment variable for the Ollama server (for example `chrome-extension://*`) and restart Ollama. This is your own step; this project never sets it. See the Ollama documentation for your system.
3. In the dashboard open Settings (gear) > **AI search settings**, keep "Local Ollama", press **Test connection**. The test tells you whether Ollama is unreachable, blocks the origin, or lacks the model.

### Your own API key (OpenAI-compatible)

In **AI search settings** choose "Own API key", enter a base URL (ending in `/v1`), an embedding model name and your key, then **Test connection**. A "bad key" message means the provider rejected it.

**Privacy warning:** with this option, page titles and text snippets are sent to the provider you configure. The key is kept only in this browser's extension storage (`chrome.storage.local`, not encrypted), shown masked, never logged and never exported.

## Privacy statement

- All data (pages, screenshots, vectors, settings) is stored in your browser on your computer. There is no server, account, analytics or telemetry.
- The only network requests the extension makes are to the embedding provider you configure: local Ollama at `127.0.0.1:11434` by default, or the base URL you type. Page titles and snippets (not screenshots) are sent there to be embedded. This is enforced by an automated check that scans the source for any other network call.
- Skipped on purpose: incognito, browser-internal pages, local files, banking, email, health and login pages, anything on your exclude list, and pages containing a password field. Form fields are never read.
- Backups never contain the API key. The diagnostics log contains no URLs, page text or keys.
- Not encrypted at rest: anyone with access to your browser profile can read the data. Use the delete tools if you share the computer.

## Permissions and why

| Permission | Why |
|---|---|
| `storage` | settings, the provider config and the diagnostics log (`chrome.storage.local`); per-tab bookkeeping (`chrome.storage.session`) |
| `tabs` | read a tab's URL and title, capture the visible tab, open and focus the dashboard. Possibly removable; not verified (see Risks in the report) |
| `webNavigation` | learn when a page finished loading, when a single-page app changed URL, and which tab opened which |
| host `http://*/*`, `https://*/*` | the content script that reads the snippet runs on web pages, and screenshots of the visible tab need page access. Not `file:` or browser pages |
| host `127.0.0.1:11434` is covered by the pattern above | the local embedding server |
| optional `history` | only for "Import from Chrome history"; Chrome asks when you press the button |

`scripting` and `<all_urls>` were removed. Extension pages use a strict content security policy: scripts only from the extension itself, no inline scripts, no remote scripts or fonts, connections only to `https:`, localhost and local data.

## Folder layout

```
manifest.json         extension manifest
background.js         service worker: records page visits, screenshots, starts indexing
content.js            reads a short text snippet from the page (never form fields)
dashboard.html/.css   dashboard page and styles
dashboard.js          dashboard wiring: views, detail panel, data tools
dashboard-*.js        strip, scrubber, compare, search, backup, diagnostics, errors, cursor
lib/                  pure logic and storage (db, tree, layout, flow, search, embed, indexq, indexer, backup, storage, diag, exclude, parent, ...)
tests/                Node tests
tools/bench.js        Node benchmark with 5000 synthetic nodes
tools/make_icons.py   regenerates the icons
check.sh              syntax checks plus all tests
PROGRESS.md           one line per build phase
QA_CHECKLIST.md       manual steps to run in Chrome
DEMO_SCRIPT.md        the 3-minute demo
```

## Run the checks

```
./check.sh
node tools/bench.js     # optional: Node timings with 5000 synthetic nodes
```

`./check.sh` syntax-checks every `.js` file, validates `manifest.json` and runs the Node tests. It prints `check rc=0` when everything passes. Node.js and Python 3 are needed; nothing needs installing.

Measured in Node 22 (not in the browser) with 5000 synthetic nodes: keyword search about 13 ms, hybrid search with 768-dim vectors about 44 ms, Tree layout of 300 nodes about 2 ms, Strip flow data for 60 nodes under 1 ms, backup build about 41 ms and parse about 26 ms (3.3 MB without screenshots). Browser numbers will differ.

## Honest limits

- Only pages visited **after** installing are remembered. Imported history has titles and URLs only.
- It **reopens** pages. It cannot restore server-side state, logins, carts or form data.
- **Parent links are a best guess** and can be wrong or missing (typed URLs, bookmarks and reloads often have none).
- A service worker sleeps; background indexing retries happen when the extension wakes (a new page, browser start, or the dashboard opening), not on a precise timer.
- The Strip shows the newest 60 pages, the Tree and List the newest 300. Older pages are stored and searchable.
- Screenshots exist only when the tab was visible and not throttled; some pages have none. The cap is about 300 MB.
- Backup import keeps what you already have; it does not overwrite pages with the same id.
- Nothing here has been verified by the author in a real browser yet: run [QA_CHECKLIST.md](QA_CHECKLIST.md).
- Sync, sharing and automatic clean-up are **planned, not built**.
