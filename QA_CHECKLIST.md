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
11. [ ] Scroll the Strip, drag the timeline bar, press Oldest/Newest, switch Layout through Flow, Arc, Loop (there is no Line any more; Flow with no branches looks like a line). **Expected:** no errors; Arc looks like a bowl; the focus card changes.
12. [ ] In Flow, move to a branch (Up/Down at a fork). **Expected:** a "Branch from ..." chip and a Back to trunk button.
13. [ ] Search `the book I looked at two months ago`. **Expected:** a chip (AI or Keyword), "relevance (relative)" on results, and The Glass Orchard (SAMPLE) in the top 3. Click it: the view jumps to it.
14. [ ] Switch to Tree (tree icon), then open List from Settings > Views, then back to Strip (infinity icon or the List view chip). **Expected:** the selected page stays selected in each; Tree and List say "Showing the latest 300 of N" only when there are more than 300.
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

## E. Build 2: health check, source filter, demo mode, hide my data
29. [ ] Settings > **Health check** > Run health check. **Expected:** rows for permissions, service worker, IndexedDB, chrome.storage, content script, AI provider, screenshot permission, saved pages, search vectors, storage estimate and versions, each PASS, FAIL or SKIP with a "Fix:" line for non-PASS rows. "Live screenshot" is always SKIP.
30. [ ] With another ordinary web tab open and recently used, run it again. **Expected:** Content script PASS. Open a tab that was loaded before you reloaded the extension and make it the most recent: **Expected:** FAIL with "Reload that tab".
31. [ ] Stop Ollama and run it. **Expected:** AI provider FAIL with the same message as Test connection; everything else unaffected. Check no leftover record: running it twice gives the same page counts.
32. [ ] Press **Copy health report** and paste into a text editor. **Expected:** plain text, no addresses, no keys.
33. [ ] Header **Source**: pick Sample, then Mine, then All with both real and sample pages present. **Expected:** Strip, Tree, List, month rail, timeline, counts and the "Showing the latest ..." notes follow the choice; a chip says "Showing only SAMPLE pages (n)" or "... my pages (n)" when not All; the choice survives reloading the dashboard.
34. [ ] With Source = Sample search for `glass orchard`, then with Source = Mine. **Expected:** only pages from that source appear in results (AI and Keyword modes). Pin two pages in Compare, change Source so one disappears: the pin clears without errors.
35. [ ] **Prepare demo** from the welcome panel and from the drawer. **Expected:** fresh SAMPLE pages (no duplicates if you press it twice), Source = Sample, Layout = Flow, the newest sample page focused, the drawer closes, an **Exit demo** button appears in the header. Your own pages still exist (switch Source to Mine to see them).
36. [ ] Set Source = Mine and Layout = Arc first, then Prepare demo, then **Exit demo**. **Expected:** Source = Mine and Layout = Arc again; sample data stays until you press Remove sample data.
37. [ ] Toggle **Hide my data** ON with real pages present. **Expected:** the button reads "Hide my data: ON" in red; in Strip (canvas text and cards), hover card, Tree, List, detail panel, Compare and search results, your pages show "Hidden page", no address, no snippet, no screenshot; SAMPLE pages look normal. Opening a page (Enter / double-click / Open) still opens the real address. It stays ON after a reload.

## F. Build 2b: delete pages recorded before a chosen time
38. [ ] Settings > **Data: delete pages recorded before...**. **Expected:** the time box shows today at 12:00 (your local time), "Include sample data" is off, and the box shows how many pages, screenshots and vectors would go, the oldest and newest time, and how many pages remain. The delete button is disabled.
39. [ ] Change the time and tick/untick "Include sample data". **Expected:** the preview updates each time; sample pages are counted only when ticked. Set the time to exactly the time of a known page (copy it from the detail panel, to the minute): **Expected:** a page at that minute is kept when its seconds are not before the cutoff.
40. [ ] Press **Export backup first**. **Expected:** a JSON file downloads (the same export as in Storage and backup).
41. [ ] Type `delete` (lower case), then `DELETE`. **Expected:** the button stays disabled until exactly DELETE is typed, and stays disabled when the preview says nothing to delete.
42. [ ] Confirm on a small test range (use sample data or an export-backed-up profile). **Expected:** a toast with the counts; Strip, Tree, List, month rail, timeline and counts update; the deleted pages no longer appear in search; pages that followed a deleted page are attached to the nearest remaining ancestor; settings, exclude list and API key are unchanged; no page at or after the cutoff is lost. Restore with Import backup to confirm the backup works.

## G. Build 4: header and view navigation
43. [ ] Look at the header. **Expected:** two icon buttons (infinity, tree) instead of words; no "List view" button; the Layout list shows only Flow, Arc, Loop. Hover Flow in the list or on the select: "Flow: a time line that branches into arcs".
44. [ ] Hover each icon, then Tab to it with the keyboard. **Expected:** the full name appears instantly in a small tooltip ("Strip view: your browsing as a time ribbon", "Tree view: your pages as a branching tree"); Enter activates; the active icon is highlighted.
45. [ ] Settings > Views > **Open List view**. **Expected:** the List view opens, the drawer closes, no icon is highlighted, and a "List view x" chip shows in the header. Click the chip: back to the Strip and the chip disappears completely (no leftover bar).
46. [ ] In the browser console run `chrome.storage.local.set({stripLayout:"line"})`, reload the dashboard. **Expected:** Layout shows Flow.

## H. Build 5: AI Assistant (all of these are Unverified until you run them; use a throw-away profile or sample data)
47. [ ] Header: a sparkle button before the gear. Hover it. **Expected:** the tooltip "AI Assistant: ask about your browsing". Click it: a panel opens on the right; Esc closes it. The rest of the dashboard works while it is open.
48. [ ] With Ollama stopped, open the panel. **Expected:** the status line says no chat model is available and shows the exact fix (`ollama pull llama3.2:3b`, `OLLAMA_ORIGINS`). Nothing else in the dashboard changes.
49. [ ] Load sample data, set Source = Sample, ask "what was I researching about sourdough?". **Expected:** the answer streams in, cites [n], and source cards appear; clicking a card selects that page on the strip. Footer: "AI can be wrong. Check the sources."
50. [ ] Ask something that is not in the pages ("tax rules in Japan"). **Expected:** "I don't see that in your browsing", no sources.
51. [ ] Press **Stop** during an answer. **Expected:** it stops at once; Ask works again. Watch the index status in the footer: indexing waits during an answer and resumes after.
52. [ ] Ask a question, close and reopen the dashboard, open the chat list. **Expected:** the chat is there and its source cards still work. **Clear chat** removes it.
53. [ ] Continue mode. **Expected:** where you stopped, time, sessions and days, last 5 pages, **Open last page** opens it. **Suggest next steps (AI)** shows 3 lines labelled "AI suggestion". **Focus this thread in search** turns on the Context button and shows "in context: ...".
54. [ ] Context: type a query with Context ON and OFF. **Expected:** with it on, pages of the focused thread move up slightly; the chip's x turns it off.
55. [ ] Gaps mode. **Expected:** one block per thread with facts and flags. After comparing two pages of a thread, its "never compared" flag is gone. **Suggest angles (AI)** shows 3 lines labelled "AI suggestion".
56. [ ] Select a page > **Summarize** (also on the hover card). **Expected:** at most 3 bullets, labelled AI, with "Based on the saved text, not the full page." A second press is instant (cached).
57. [ ] Compare two pages > **AI compare**. **Expected:** under 120 words, labelled AI; the word diff is unchanged.
58. [ ] Hide my data ON, then open an old answer about your own pages. **Expected:** it is replaced by "Answer hidden". Summarize, AI compare and next steps refuse for your own pages. With cloud chat on, none of your own pages are ever sent.
59. [ ] Cloud chat: Chat settings > Cloud. **Expected:** a clear warning about sending titles and snippets; the key is masked after saving; Test reports the result; no key appears in the console or in a backup file.
60. [ ] Delete one page that an answer used, then run Delete before..., then Clear ALL. **Expected:** chats and cached summaries built from those pages disappear each time (Clear ALL empties both).
61. [ ] Health check. **Expected:** "Chat model" PASS/FAIL, "Cloud chat key" SKIP while cloud is off.
62. [ ] Make the assistant fail (rename `dashboard-assistant.js` in a copy of the extension). **Expected:** only a message inside the panel; the Strip, Tree and search work.

## I. Cloud sync (needs your own Firebase project; not verified by automated tests)
63. With firebase-config.js empty: the panel says it is not set up; DevTools Network shows no Firebase requests.
64. Fill the config, reload the extension. Panel shows the consent card; Sign up is not available until the box is ticked and Enable pressed.
65. Sign up, then see `users/<uid>/pages/<id>` documents in the Firebase console with only the nine fields.
66. Pause: new pages stay Pending; Resume: they upload.
67. Delete my cloud data (type DELETE): pages collection empty, `meta/consent` still there, sync paused.
68. Sign out / Disconnect: tokens gone from the panel; local pages remain.

## J. All years, search, privacy (Prompt 6; needs a real browser)
69. Prepare demo: the year overview shows about three years; click a year and a month: the Strip and Tree move there; "All time" returns to the newest pages.
70. Search 1 to 3 words from a page title: that page is first, matched words are highlighted, and "matched in ..." appears.
71. Settings > What leaves your device: the table matches what you see in Cloud sync.
72. Visit a page with ?utm_source=x and a #access_token=y fragment: the stored address has neither.
73. Cloud sync: password under 10 characters is refused on sign-up; a wrong sign-in shows only a generic message; the verification status shows.
74. Publish firestore.rules in the Firebase console, then upload a page: it works; encryption on: url/title in the console start with "v1.".

## K. Dark only, Tree clusters, zoom, lighting (needs a real browser)
75. No theme button; Effects ON and Hide OFF on a fresh profile; turn Effects OFF, reload: it stays OFF.
76. Strip: Ctrl+wheel out shows more pages ("Zoomed out: N of M pages"); the plain wheel still travels.
77. Tree with sample data: bubbles at first view, click one to zoom in; legend visible; Esc and card click still work.
78. Strip with Effects ON: a cyan light sits at the focused page and moves with the wheel; the ribbon leans a little towards the pointer; reduced motion removes the lean.

## L. Cleanup, 3D Strip, search fly-to (needs a real browser with WebGL)
79. No Layout dropdown, no theme button; the page is dark. Effects ON and Hide OFF on a fresh profile.
80. The infinity view shows the thin glass 3D ribbon with readable cards under it; scroll, arrows, drag, Ctrl+scroll, + / - and Fit work.
81. "Flat view" switches to the flat Strip and back; blocking WebGL (or a failing shader) shows a note and the flat Strip.
82. Search a word: the best match is focused with a 0.8-1.4 s animation, then it pulses and the detail panel opens; other results are softly highlighted. Repeat in the Tree and in the flat Strip; with reduced motion or Effects OFF it jumps instantly.
83. Search for a page older than the loaded range: the range loads, then the animation runs.

## N. Light tracking and sessions (needs a real browser)
84. Fresh profile: browse a few pages; the detail panel shows no text snippet or screenshot for them (Light). Settings > Tracking and storage shows them under Light pages.
85. Start research with a name: the pill shows with Stop; new pages have text and screenshots; Stop returns to light; the Session filter and the List view show the session with its page count.
86. Open 3 pages on one topic within 10 minutes: the "Looks like research" banner appears; No / Not today hide it; Yes only opens the prefilled form.
87. Export a backup, clear data, import it: sessions come back; an older backup still imports.
88. Open a login page with a password field in each mode: it is never recorded.
