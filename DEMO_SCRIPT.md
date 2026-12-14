# Demo script (3 minutes)

Before you start: the extension is loaded, the dashboard is open, Pause tracking is on (so the demo does not record itself), and the view is Strip. Optional AI mode: Ollama running with `nomic-embed-text` and your own `OLLAMA_ORIGINS` step done. A fresh profile shows the welcome panel, a good start.

## Click path

**0:00 Intro (15 s).** "Browser history is a flat list. This keeps every page as a node with a screenshot, a snippet and the page that led to it, all on this computer."

**0:15 Load data (10 s).** Click **Load sample data** (welcome panel, or gear > Demo data). "These pages are invented and labelled SAMPLE; their dates are relative to today."

**0:25 Travel and Flow branches (50 s).**
1. Scroll or swipe over the strip: the focus card changes. Layout is **Flow**.
2. Scroll to a page where a branch leaves the time line: a "Branch from ..." chip appears. Press **Up** or **Down** to step onto the branch, then **Back to trunk**.
3. Drag the timeline bar; press **Oldest** and **Newest**. Switch Layout to Arc, then back to Flow.

**1:15 The headline query (45 s).**
4. Click the search box, type `the book I looked at two months ago`, press Enter.
5. Say: "Two months ago narrows the date range; the words rank what is left." Point at the chip (**AI** or **Keyword**) and at "relevance (relative)": a ranking aid, not accuracy.
6. Click the top result (The Glass Orchard, SAMPLE): the strip jumps to it and the details open.

**2:00 Compare (40 s).**
7. With that page selected click **Compare**, then click a second card (for example a review page from the same branch).
8. The compare sheet shows title, URL, time, screenshot placeholder, the snippet with changed words highlighted, the time gap and the branch path. Click **Swap**, then **Open both in new tabs** (optional), then Esc.

**2:40 Wrap up (20 s).** Toggle dark/light. Open gear > Storage and backup: "Export backup never includes the API key." Close with the limits: "It only remembers pages visited after installing and it reopens pages rather than restoring their state."

## Assistant segment (90 seconds, needs a local chat model)

Setup: Source = Sample (nothing personal is used), sparkle button in the header.

1. **Ask (30 s).** Open the assistant, type "what was I researching about sourdough?". Say: "It answers only from my saved titles and snippets and cites them." Point at the [1] [2] links and click a source card: the strip jumps to that page. Read the footer: "AI can be wrong. Check the sources."
2. **Continue research (20 s).** Press **Continue**. Show where I stopped, the last 5 pages in order, the number of sessions and days, and **Open last page**. Press **Suggest next steps (AI)** and point at the "AI suggestion" label.
3. **AI compare (20 s).** Select the two laptop reviews (Compare, then pick page B) and press **AI compare**. Point at the "AI" label and at the unchanged word diff above it.
4. **Gaps (20 s).** Press **Gaps**. Show the flags (single source, stale, shallow, never compared) and that **never compared** disappears for the laptop thread after the compare you just did.

Fallback if no chat model is available: the panel shows the exact fix (`ollama pull llama3.2:3b`, `OLLAMA_ORIGINS=chrome-extension://*`). Say "the assistant is optional". Then show **Continue** and **Gaps**: their facts and flags need no model. Skip Ask, Summarize and AI compare.

## Fallback if Ollama is down

- Nothing in the demo needs the internet or Ollama. If AI is unavailable the chip says **Keyword** and the status line says "AI search offline, using keyword search". The headline query still returns the book page, because the keyword plus time-phrase path finds it. Say: "AI mode adds ranking by meaning; this is the plain keyword mode."
- Open gear > AI search settings > **Test connection** to show a clear reason (not reachable, origins not allowed, or `ollama pull nomic-embed-text`). The index status shows "provider unavailable, retrying" and resumes by itself when Ollama is back.
- Using an API key and Wi-Fi fails: stay on keyword search; do not paste a key on stage.
- The Strip does not draw: the dashboard falls back to the Tree; the same click path works there.
- Sample data looks wrong: **Remove sample data**, then **Load sample data**.

## Likely questions, honest answers

- **Is it private?** Data stays in your browser. Banking, email, health and login pages, incognito and browser pages are skipped. The only network calls go to your configured embedding provider (local Ollama by default); with an own API key, titles and snippets are sent there and the dashboard warns about it.
- **What is stored?** URL, title, time, a best-guess parent, a snippet of about 600 characters, a small screenshot for some pages, and search vectors if AI is on. No form contents; pages with a password field are skipped.
- **Why not Chrome history?** It adds screenshots, snippets, the path between pages, comparison, and search by meaning and time phrases.
- **Limits?** Only pages after install; reopens pages, cannot restore state; parent links are a guess; relevance is relative, not accuracy; sync and sharing are not built.
