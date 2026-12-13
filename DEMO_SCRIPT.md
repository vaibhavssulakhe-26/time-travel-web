# Demo script (about 3 minutes)

Before you start: the extension is loaded, the dashboard is open, and the page is set to the Strip view. If you want the AI mode, Ollama is running with `nomic-embed-text` and your own `OLLAMA_ORIGINS` step is done. A fresh profile with no data shows the welcome panel, which is a good start.

## Click path

**0:00 – Intro (20 s).** "Your browser history is a flat list. This keeps each page as a node with a screenshot, a snippet and the page that led to it, all on this computer." Point at the welcome panel if it is showing.

**0:20 – Load data (15 s).**
1. Click **Load sample data** (in the welcome panel, or in the Settings drawer (gear, top right) under "Demo data: import and sample"). Say: "These pages are invented and labelled SAMPLE."

**0:35 – Travel the strip (35 s).**
2. Scroll, or swipe two fingers sideways, over the strip: the focus card in the middle changes and the dots move.
3. Change **Layout** to Line, Arc and back to Loop; in Loop or Arc drag to orbit, in Line drag to travel.
4. Drag the timeline bar under the strip, or press Oldest and Newest.
5. Press the left and right arrow keys, then Enter on the focus card to show its details on the right (screenshot if any, URL, time, parent, snippet).

**1:10 – Search in words (50 s).**
6. Click the search box at the bottom and type `the book I looked at two months ago`, then press Enter.
7. Say: "'Two months ago' narrows the date range, then the words rank what is left." Point at the match % and say it is a relative score.
8. Click the top result: the strip rotates to that node and the details open.

**2:00 – Compare (35 s).**
9. With a node selected, click **Compare** in the detail panel (the pinned chip appears).
10. Click a second card. The compare sheet opens: time gap, shared domain, shared and different words, and the branch path.
11. Click **Swap**, then press **Esc** to close.

**2:35 – Themes and close (25 s).**
12. Click the sun/moon button to switch between dark and light.
13. Optionally click **List view** and **Tree** to show the other views, then close with the limits: "It only remembers what you visit after installing, and it reopens pages rather than restoring their state."

## Fallback plan

- **Ollama is not running, or the Wi-Fi is down.** Nothing in the demo needs the internet. Search still works: it switches to keyword search and says so. Use a query with a distinctive word, such as `glass orchard` or `book`, and say: "AI mode adds ranking by meaning; this is the plain keyword mode."
- **Using an API key and Wi-Fi fails.** Switch to the Ollama option or keep keyword search; do not paste a key on stage.
- **The Strip does not draw.** The dashboard falls back to the Tree on its own; the same click path works there (click cards instead of scrolling).
- **Sample data looks wrong.** Click **Remove sample data**, then **Load sample data** again.
- **Last resort.** Use the compare and detail panels in List view; they do not need the canvas.

## Likely questions, honest answers

- **Is it private?** Yes by default. Data is stored in your browser on your computer. Banking, email, health and login pages are skipped by default, you can add your own exclusions, and incognito is never recorded. The only way text leaves the computer is if you choose the own-API-key option, which sends titles and snippets to that provider; the dashboard warns about this.
- **What is stored?** For each page: URL, title, time, a best-guess parent, a short text snippet and, for some pages, a small screenshot. Plus search vectors if AI search is on. No passwords, no form contents.
- **Why not just use Chrome history?** History is a flat list of titles. This adds screenshots, snippets, the path you took between pages, comparison, and searching by meaning and time phrases. It can also import your history for a head start.
- **What happens without Ollama?** Search falls back to keyword matching with the same date filtering. Everything else works as normal.
- **What are the limits?** It only remembers pages visited after install; it reopens pages and cannot restore server-side state or form data; parent links are a best guess; match % is a relative ranking score, not accuracy; screenshots exist only for visible tabs; sync, sharing and clean-up are planned, not built.
