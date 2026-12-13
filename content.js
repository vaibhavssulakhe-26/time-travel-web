// Content script: answers "collect" requests from the service worker with a
// short text snippet. Reads nothing unless asked; makes no network calls.
// Never reads form fields (input, textarea, select, editable regions).
(() => {
  const MAX = 600;
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "INPUT", "TEXTAREA", "SELECT", "OPTION", "IFRAME", "SVG", "CANVAS", "OBJECT", "EMBED", "VIDEO", "AUDIO", "NAV", "FOOTER", "HEADER", "ASIDE", "FORM"]);

  function skipEl(el) {
    if (SKIP.has(String(el.nodeName).toUpperCase())) return true;
    const attr = (n) => (el.getAttribute ? el.getAttribute(n) : null);
    if (attr("hidden") !== null || attr("aria-hidden") === "true") return true;
    const ce = attr("contenteditable");
    if (ce !== null && ce !== "false") return true;
    return false;
  }

  // Iterative walk over text nodes; stops once enough text is collected.
  function extractText(root, limit) {
    const out = [];
    let len = 0;
    const stack = [root];
    while (stack.length && len < limit) {
      const n = stack.pop();
      if (n.nodeType === 3) {
        const t = String(n.nodeValue || "").replace(/\s+/g, " ").trim();
        if (t) { out.push(t); len += t.length + 1; }
      } else if (n.nodeType === 1 && (n === root || !skipEl(n))) {
        const kids = n.childNodes || [];
        for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
      }
    }
    return out.join(" ");
  }

  function clean(text) {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    if (t.length <= MAX) return t;
    const cut = t.slice(0, MAX);
    const sp = cut.lastIndexOf(" ");
    return (sp > MAX * 0.7 ? cut.slice(0, sp) : cut).trim();
  }

  function snippet() {
    const meta = document.querySelector('meta[name="description"], meta[property="og:description"]');
    const desc = meta && meta.content ? meta.content.trim() : "";
    const root = document.querySelector("article, main, [role=main]") || document.body;
    const text = root ? extractText(root, MAX * 3) : "";
    return clean((desc ? desc + " — " : "") + text);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "ttw-ping") { sendResponse({ ok: true }); return; } // health check: reads nothing
    if (!msg || msg.type !== "ttw-collect") return;
    sendResponse({
      url: location.href,
      title: document.title || "",
      snippet: snippet(),
      hasPassword: !!document.querySelector('input[type="password"]'),
    });
  });
})();
