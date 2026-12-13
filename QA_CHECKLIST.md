# QA checklist (run in Chrome)

Run this in a **separate Chrome profile** (or after exporting a backup) so test pages do not mix with your everyday history. Load the folder via `chrome://extensions` > Developer mode > Load unpacked. Tick each box; "Expected" says what you should see. Anything different: copy Settings > Diagnostics > **Copy diagnostics** and note the step.

Setup: open `chrome://extensions`, load unpacked, reload the extension after each code change.

## A. Recording
1. [ ] Visit 3 ordinary pages (for example an encyclopedia article, then follow a link, then follow another), waiting 3 s on each. Open the dashboard (toolbar icon). **Expected:** 3 nodes appear, each linked to the previous one; screenshots on most.
2. [ ] Reload the same page twice within 30 s. **Expected:** still one node for it (no duplicates).
3. [ ] Visit `chrome://settings`, `chrome://extensions`, a `file:///` page and the Chrome Web Store. **Expected:** none of them appear.
4. [ ] Open an incognito window (the extension must not be allowed there) and browse. **Expected:** nothing recorded; `chrome://extensions` shows incognito not allowed.
5. [ ] Open a single-page app (for example a documentation site that changes the URL without reloading the page) and click through 3 sections. **Expected:** a node per URL change.
6. [ ] Switch **Pause tracking** on, visit a page, switch it off. **Expected:** the paused visit is not recorded; the toolbar badge shows OFF while paused.
7. [ ] Add `example.com/private` to the exclude list (Settings > Privacy), save, visit `https://example.com/private/x` and `https://example.com/`. **Expected:** the first is skipped, the second is recorded.
8. [ ] Visit a page with a password field. **Expected:** not recorded.
9. [ ] Open Chrome's task manager or `chrome://serviceworker-internals`, stop the extension's service worker, then follow a link on a recorded page. **Expected:** the new node still links to the previous one (parent kept).

## B. Views and search (use Load sample data)
10. [ ] Settings > Demo data > **Load sample data**. **Expected:** pages labelled SAMPLE appear in the Strip.
11. [ ] Scroll the Strip, drag the timeline bar, press Oldest/Newest, switch Layout through Flow, Line, Arc, Loop. **Expected:** no errors; Arc looks like a bowl; the focus card changes.
12. [ ] In Flow, move to a branch (Up/Down at a fork). **Expected:** a "Branch from ..." chip and a Back to trunk button.
13. [ ] Search `the book I looked at two months ago`. **Expected:** a chip (AI or Keyword), "relevance (relative)" on results, and The Glass Orchard (SAMPLE) in the top 3. Click it: the view jumps to it.
14. [ ] Switch to Tree, then List, then back to Strip. **Expected:** the selected page stays selected in each; Tree and List say "Showing the latest 300 of N" only when there are more than 300.
15. [ ] Select a page, press **Compare**, click a second page (try from Strip, then Tree, then List). **Expected:** side-by-side title, URL, time, screenshot or "No screenshot", snippet with changed words highlighted; **Open both** opens two tabs.
16. [ ] Delete one sample page from the detail panel (confirm). **Expected:** it disappears in all three views and from search; its followers attach to its parent.
17. [ ] Settings > **Remove sample data**; with no data the welcome panel (3 steps) shows. **Expected:** clear empty state; no errors in the console.

## C. AI search (needs Ollama)
18. [ ] With Ollama stopped: Settings > AI search > **Test connection (local Ollama)**. **Expected:** "Ollama is not reachable ...". Search shows the **Keyword** chip.
19. [ ] Start Ollama without the model, test again. **Expected:** "Model missing: run ollama pull nomic-embed-text". Without `OLLAMA_ORIGINS` set: "origins not allowed".
20. [ ] Pull the model, set `OLLAMA_ORIGINS`, restart Ollama, test again. **Expected:** "Connected ... vector size ...". The footer shows "Indexing x/y" then "AI index ready"; search shows the **AI** chip.
21. [ ] Stop Ollama while indexing, then restart it. **Expected:** "provider unavailable, retrying in ..."; indexing resumes by itself (open the dashboard if the browser slept the worker).
22. [ ] (Optional, own key) choose Own API key with a wrong key and test. **Expected:** "Bad key". The key box shows it masked after saving, and Diagnostics does not contain the key.

## D. Backup, storage, settings, diagnostics
23. [ ] Settings > Storage and backup. **Expected:** page count, screenshot count and size, and the 300 MB cap text. **Export backup** (with and without screenshots) downloads a JSON file; open it in a text editor and confirm no API key.
24. [ ] **Import backup** with that file after deleting a page; then with a random non-backup file. **Expected:** the first merges the page back and reports counts; the second is rejected with a clear message.
25. [ ] Change theme, layout, Effects and the exclude list, close and reopen the dashboard and restart Chrome. **Expected:** all persist.
26. [ ] Settings > Diagnostics > **Copy diagnostics**, paste into a text editor. **Expected:** up to 50 lines, no URLs, no page text, no keys.
27. [ ] Open the browser console on the dashboard and run `Promise.reject(new Error("test"))`. **Expected:** a toast appears and a line appears in Diagnostics.
28. [ ] Settings > Demo data > **Import from Chrome history**. **Expected:** Chrome asks for the history permission only now; refusing shows "Import cancelled" and reads nothing.
