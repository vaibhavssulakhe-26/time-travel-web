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

## AI Assistant (Build 5, optional)

Open it with the sparkle button in the header (tooltip "AI Assistant: ask about your browsing"); Esc closes it. It never loads until you use it, so a failure there shows a message inside the panel and cannot break the dashboard.

| Feature | Status |
| --- | --- |
| **Ask** (chat over your saved pages: top 6 pages, numbered, cited as [n], source cards that jump to the page) | Implemented. Pure parts tested in Node with a mocked client; the real model and the panel are **Unverified** in a browser |
| **Local Ollama chat** (`/api/chat`, default `llama3.2:3b`, otherwise the first installed non-embedding model) | Implemented; **Unverified** against a real Ollama |
| **Cloud chat** (OpenAI-compatible, OFF by default; Groq and OpenRouter are only suggested base URLs) | Implemented; **Unverified** against a real provider |
| **Continue research** (where you stopped, last 5 pages, open last page; facts need no model; 3 next steps are labelled AI suggestion) | Implemented; facts tested in Node |
| **Gaps** (single source, stale over 7 days, shallow under 5 pages, never compared; 3 optional "angles", labelled AI suggestion) | Implemented; flags tested in Node |
| **Summarize** (detail panel and hover card) and **AI compare** (Compare panel) | Implemented; they use only the saved title and snippet, not the full page. **Unverified** in a browser |
| **Context toggle** (small boost for the focused research thread, with an "in context" chip) | Implemented; boost function tested |
| **Saved chats and cached summaries** (new IndexedDB stores, database version 3, existing data untouched) | Implemented; migration and cleanup tested with fakes; the real IndexedDB upgrade is **Unverified** |

Set up the chat model once: install Ollama, run `ollama pull llama3.2:3b`, and if the extension is blocked start Ollama with `OLLAMA_ORIGINS=chrome-extension://* ollama serve`. Without a chat model the assistant says so and shows these steps; search, Continue facts and Gaps flags keep working.

**What the assistant can and cannot do.** Answers come only from the retrieved titles and snippets (not the full pages), can be wrong, and are never verified by the extension: always check the sources. The model has no tools and takes no actions. Page text is passed as data inside fenced blocks, and model output is shown as plain text (line breaks and [n] links only, never HTML). Each question is answered on its own (earlier chat turns are saved for you but are not sent back to the model). Research threads are built by greedy similarity clustering of the saved vectors (or of words and domains when there are none), so topics can be split or merged. Context-aware search, Continue and Gaps use only the pages shown by the Source filter.

**Cloud privacy note.** Cloud chat is off by default. When you switch it on, the titles and snippets of the pages retrieved for each question (and of the pages you summarize or compare) are sent to the provider you configured. With **Hide my data** ON your own pages are never sent to a cloud provider, and with Source = Sample only invented pages exist. The key is stored only in `chrome.storage.local`, shown masked, never logged and never exported. The manifest already grants http(s) site access and the content security policy already allows local and https connections, so no new permission was needed; the extension still asks `chrome.permissions` for the custom host when you save a cloud URL (this is a no-op when already granted).

While an answer is being generated the background indexing queue waits and then resumes.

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

## Optional cloud sync (Firebase REST, off by default)
Nothing is sent anywhere unless you set it up yourself.
1. Copy `firebase-config.example.js` values into `firebase-config.js` (apiKey, projectId from your Firebase console). Empty values keep sync unavailable.
2. In Firebase: enable Email/Password sign-in and create a Firestore database. Use rules that only let a signed-in user touch their own data, for example `match /users/{uid}/{document=**} { allow read, write: if request.auth != null && request.auth.uid == uid; }`.
3. In Settings > Cloud sync, read the consent card, tick the box and press Enable, then sign up or sign in.

Uploaded per page (metadata only): id, url, title, domain, visit time, parent id, parent confidence, navigation type, tab id, at `users/{uid}/pages/{nodeId}` (the node id is the document id, so repeats never duplicate). Never uploaded: snippets, screenshots, search vectors, chats, API keys, Sample pages, excluded sites. URLs and titles can contain private data. "Hide my data" does not change what is synced. Pause stops uploads; "Delete my cloud data" removes `users/{uid}/pages` only; Disconnect clears tokens and consent and keeps local data. Retries back off from 15 s to 10 min and resume after a service-worker restart or when the browser comes back online. Not verified against a real Firebase project.

## All years, precise search, privacy (Prompt 6)
- **All time:** nothing is dropped by age. The Strip draws a window of 60 pages and the Tree 300 (a drawing cap, not a data cap). The year/month overview above the search bar shows every year; click a year or month to move the window there, "All time" returns to the newest pages. Demo data now spans about three years (all SAMPLE, fake `.example` hosts). Import from Chrome history takes everything Chrome still has (up to 5000 pages).
- **Search:** `lib/rank.js` is a keyword ranker (BM25 over title > website > URL path > text, exact beats prefix, phrase boost, all words first then partial matches). Local AI vectors only re-order the top 20 keyword hits; without Ollama search is keyword-only. Matched words are highlighted. The golden fixture result is printed by `tests/rank.test.js` (fixture only, not a general accuracy claim).
- **Privacy:** tracking parameters, URL credentials and token fragments are removed (`lib/urlclean.js`); emails, phone/card-like numbers and token-like strings are masked in stored text and before anything goes to an AI provider (`lib/redact.js`). Settings > "What leaves your device" lists exactly what is stored, uploaded and sent. `firestore.rules` is for you to publish in the Firebase console. Optional passphrase encryption of url and title (AES-256-GCM, PBKDF2-SHA-256 600,000 iterations) runs only while the dashboard is open and unlocked; a forgotten passphrase cannot be recovered. The build has no "restore from cloud" feature yet.
- Not verified in a real browser: all UI; real Firebase; real PBKDF2 timing in Chrome.

## Dark only, defaults, Tree clusters, Strip zoom (Prompts 7 and 8)
- **Dark only.** The theme toggle and light palette are gone; a stored `theme` value is deleted on load. **Effects start ON and Hide my data starts OFF**: a one-time flag (`effectsDefaultV2`, `lib/migrate.js`) resets both once, then your choices are kept. Slow drawing now lowers the cost (fewer particles and segments); it never switches Effects off.
- **Strip zoom.** Ctrl+wheel, pinch or the +/- buttons zoom the Strip/Flow: zooming out shows more of the ribbon (up to 300 pages drawn). Fit shows as much as can be drawn.
- **Tree.** Pages are grouped into sessions (30-minute gap; parent-linked pages always together; `lib/treesessions.js`). Each session is a circle (`lib/bubbles.js`): radius grows with the page count but is capped at 4x the smallest, colour comes from the main website, circles are packed without overlap. A label sits inside the circle when it fits, below it when there is room, otherwise only in the hover text. Click a bubble (or zoom in on it) to open it: its pages appear as a left-to-right tree of cards; Back or Esc returns to the map. Solid edge = confirmed parent, dashed = inferred. Only what is in view is drawn.
- **Ribbon light.** With Effects on, a cyan light follows the timeline position, the ribbon has a thin dark underside, and it leans slightly towards the pointer. The cursor is a dot, a ring and a faint trail.
- Not verified in a real browser: all of the above drawing.

- Camera: while you travel fast the Strip backs off by up to 3.5% and eases back when you stop (off with Effects off or reduced motion).

## Layout and theme (final)
There is no Layout selector, Arc or Loop (a saved arc/loop/line becomes Flow) and no theme button: the dashboard is dark only, and a stored `theme` key is deleted on load. Camera orbit, touch parallax, floating dots and link lights from the Strip are still there.

## The Strip is a 3D Moebius ribbon (real WebGL)
The infinity (Strip) view opens a real 3D ribbon drawn with raw WebGL (no library, no build step); a small **Flat view / 3D view** toggle switches to the flat Flow strip and back (remembered). If WebGL, a shader or the graphics context fails, the dashboard shows a one-line note and uses the flat Strip automatically, so it is never blank.
- `lib/mobius3d.js` builds a thin glass ribbon (a rectangle swept once around a ring with a half twist; the mesh closes on itself with the sides swapped), places your pages on it in time order, links connected pages, and holds the camera, picking and zoom maths. `lib/mobius3dshaders.js` draws it translucent with a glowing rim, a faint grid and a light at the focused page's place. `dashboard-mobius3d.js` runs it and draws readable **page cards that always face the camera** (thumbnail, title, site, date) for the focused page and its neighbours.
- It shows exactly the pages the flat Strip would, so Source, Hide my data, the All-time year overview, Oldest/Newest, the timeline and the month rail all still work. Scroll travels through time (same inertia/snapping), drag orbits, Ctrl+scroll / pinch / + - zoom (close-up by default), arrow keys move, Enter selects, click or a card selects, double-click opens the page.
- **Search to node:** when you search, the best match is focused automatically (or the one you click): the view flies there in 0.8-1.4 s with ease-in-out, then the page pulses and its details open; other matches keep a softer highlight. Strip: travel through time; 3D: the camera flies along the ribbon and ends facing the page; Tree: zoom out, pan, zoom into the bubble and the card. If the page is outside the loaded range, that range loads first. Reduced motion or Effects OFF jump instantly (`lib/flyto.js`).
- Not verified in a real browser or on a GPU: geometry, camera, picking, fly-to maths and shader inputs are unit-tested; the shaders and the look have never been rendered here.

## Search quality and security checks (Prompts 10 and 11)
- **Search:** filler and intent words (about, this, searched, ...) are never matched or highlighted (`lib/stopwords.js`); date phrases (today, yesterday, this/last week/month/year, "N days/weeks/months ago", number words one to twelve) become a removable date chip and are taken out of the words (`lib/query.js`); a page can never match only on removed words; weak matches are dropped and results say "Strong match" or "Possible match", never a percent. If nothing good matches you see "No good match for ..." with "Search all domains" / "Search all time". Context only boosts ranking, is shown in the results header with a one-click clear, and is switched off after the search that used it.
- **Security:** `tests/security.test.js` checks addresses are cleaned and text redacted on capture, history import, backup import and upload; no innerHTML anywhere; the passphrase, login, rules and key-storage items; minimum permissions, strict CSP, incognito and internal pages never recorded; no Firebase call before opt-in.

## Zoom on the Strip
Floating controls on the Strip (top right): **- / percent / + / Reset**. In the 3D ribbon, Ctrl+wheel and trackpad pinch (and two-finger pinch on touch) zoom **towards the cursor**: the point under the cursor stays under the cursor (`anchorPan` in `lib/mobius3d.js` solves the camera offset), eased by the camera damping. Double-click on empty space zooms in there (at the limit it resets); double-click on a card or dot still opens the page. Limits are 28% to 220% (100% = the original close-up); zoomed far out the ring is centred and shown without cards, mid zoom shows cards, zoomed in shows larger cards with a preview line. A click right after a zoom never selects a card. The plain wheel still travels through time; dragging still orbits. The flat Strip keeps its own zoom (more or fewer pages along the ribbon) with the same percentage, +/- and Reset.

## Light tracking by default, research and study sessions
- **Tracking mode** (Settings > Tracking and storage): **Light** (default) stores only the cleaned address, title, site, time, parent link and navigation type: no text snippet, no screenshot, no search vector. **Research** is the full capture. **Off** is the same as Pause. A page with a password field is never captured in any mode. Pages stored earlier are untouched.
- **Sessions:** "Start research" in the header asks for a name and Research or Study; while it runs a pill shows the name with a Stop button and the mode is research, then it returns to light. Only one session can be active; its pages carry its id (older pages have none). The "Looks like research. Start a session?" banner appears when 3 or more pages in 10 minutes share a title or site term; it only suggests (Yes opens the start form prefilled, No / Not today dismiss it) and never starts anything. A Session filter sits next to Source (All / No session / each session), search follows it, the List view lists the sessions (name, type, dates, page count), and the Tree groups a session's pages by its id. Backups include sessions (older backups still import); cloud sync stays the same nine metadata fields and never includes session names.
- **Storage:** the Settings panel shows light pages, session pages, other research pages, screenshots (480 px wide JPEG, quality 0.6) and the search index with approximate sizes. IndexedDB is now version 4 (adds the `sessions` store; nothing existing is changed).
- Not verified in a real browser.
