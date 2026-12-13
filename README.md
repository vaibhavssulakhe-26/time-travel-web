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

- **Strip view** (default): your pages on a twisting ribbon drawn on one 2D canvas. The focus page is a large card in the centre of a row of at most five cards (two older, two newer); every other page is a small dot, with date ticks only where the day changes. The ribbon itself moves: scrolling, swiping or dragging adds speed, it coasts and eases into the nearest page, and the pages flow past a fixed spot while the ribbon slides and turns. Jumping to a far page (a click, a search result or the timeline) draws a short glowing arc with a ticking date, and the very first dashboard open of a browser session plays a short sweep from the oldest to the newest page (any input skips it; reduced motion skips both effects and steps by whole pages). Scroll, swipe or drag to travel; arrow keys travel and Enter shows details. A **Layout** menu switches between Flow (the default: a time line that branches into arcs wherever a page led to several others; the focused branch shows a "Branch from …" chip with a Back to trunk button, and Up/Down at a fork move between branches), Line (a horizontal band, oldest left, newest right), Arc (a half ring) and Loop (a figure-eight); the choice is remembered. With no branches Flow looks like Line. A timeline bar under the strip shows the whole time span with hour (under 2 days), day (under 14 days) or week markers and labels, a draggable handle, and Oldest and Newest buttons. The strip shows the newest 60 pages and says so when more exist, and falls back to the Tree if the canvas cannot be used. An **Effects** toggle controls the drifting particles, sparkles and glow, and turns itself off if drawing is slow.
- **Tree view**: the newest 300 pages with parent links, pan and zoom.
- **List view**: a plain text list.
- **Look and controls**: a warm dark (or pale warm) theme with a blue-violet glass ribbon and amber accents; a month watermark on the ribbon; a left month rail (months that have pages, click to jump); a preview card with a "Jump back here" button when you hover a card or dot (or focus the strip with the keyboard and press Tab); a **Pause tracking** switch and a gear in the header. The gear opens the **Settings drawer** with the privacy exclude list, demo data and cleanup, and the AI search settings.
- **Detail panel**: screenshot, URL, time, parent, snippet, open page.
- **Compare**: pin one page, pick another, and see both side by side with the time gap, shared domain, shared and different keywords, and the branch path from their common ancestor.
- **Search**: results open in a sheet above the search bar (up to about 35% of the window; Esc or Close hides it), and clicking one jumps the strip to that page. Ask in words ("the book I looked at two months ago"). Time phrases narrow the date range; AI mode ranks by meaning, keyword mode matches words.
- **Delete**: remove one page (with its screenshot and search vector; the pages that followed it move up to its parent) from the detail panel, or clear all data from the Demo data panel after typing DELETE.
- **Privacy controls**: a built-in exclude list (banking, email, health, login pages), your own exclude entries, a Pause tracking switch (the toolbar badge shows OFF while paused), and incognito is never recorded.
- **Demo data**: import titles and URLs from the last 30 days of Chrome history, or load invented sample pages. Both are clearly labelled.
- Dark and light themes, keyboard access, and reduced-motion support.

## AI search setup

AI search is optional. Without it, search still works by keywords.

### Local Ollama (default, nothing leaves your computer)

1. Install Ollama and pull the embedding model: `ollama pull nomic-embed-text`.
2. Chrome extensions are blocked by Ollama's default origin check, so you need to allow them yourself by setting the `OLLAMA_ORIGINS` environment variable for the Ollama server (for example to `chrome-extension://*`) and restarting Ollama. This is your own step; this project never sets it for you. Check the Ollama documentation for how to set it on your system.
3. In the dashboard open **AI search settings**, keep "Local Ollama", and save.

### Your own API key (OpenAI-compatible)

In **AI search settings** choose "Own API key", enter a base URL, an embedding model name and your key.

**Privacy warning:** with this option, page titles and text snippets are sent to the provider you configure. The key is kept only in this browser's extension storage, shown masked, and never logged or exported. Do not use it if you are not comfortable sharing that text with the provider.

## Folder layout

```
manifest.json         extension manifest
background.js         service worker: records page visits
content.js            reads a short text snippet from the page
dashboard.html/.css   dashboard page and styles
dashboard.js          dashboard wiring: views, detail panel, data tools
dashboard-strip.js    Strip view (canvas drawing and input wiring)
dashboard-scrubber.js timeline bar under the Strip
dashboard-compare.js  compare panel
dashboard-search.js   search bar and AI settings
dashboard-cursor.js   pointer ring
lib/                  pure logic and storage (db, tree, mobius, layout, flow, slots, input, scrubber, delete, compare, search, embed, ...)
tests/                Node tests for the pure logic
icons/                extension icons (made by tools/make_icons.py)
tools/make_icons.py   regenerates the icons with the Python standard library
check.sh              syntax checks plus all tests
```

## Run the checks

```
./check.sh
```

It syntax-checks every `.js` file, validates `manifest.json` and runs the Node tests (`node --test`). It prints `check rc=0` when everything passes. Node.js and Python 3 are needed; nothing needs installing.

## Honest limits

- Only pages visited **after** installing are remembered. Importing Chrome history adds titles and URLs only, no screenshots or text.
- It **reopens** pages. It cannot restore server-side state, logins, carts or form data.
- **Parent links are a best guess** (based on which tab or navigation led to the page) and can be wrong or missing.
- **Sample and imported data are labelled** SAMPLE and IMPORTED everywhere they appear.
- The **match %** shown in search is a relative score for ranking these results. It is not accuracy or a probability of being right.
- **AI search needs Ollama or an API key.** Without one, or if it fails, search falls back to keyword matching. Pages not yet indexed are matched by keywords only.
- **Screenshots are taken only for visible tabs** and only a limited number are kept; some pages have none.
- The Strip shows the newest 60 pages and the Tree the newest 300. Older pages are still stored and searchable.
- Roadmap ideas such as syncing between devices, sharing and automatic clean-up are **planned, not built**.
