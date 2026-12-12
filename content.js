// Content script: answers "collect" requests from the service worker with a
// short text snippet. Reads nothing unless asked; makes no network calls.
(() => {
  const MAX = 1200;

  function snippet() {
    const meta = document.querySelector('meta[name="description"], meta[property="og:description"]');
    const desc = meta && meta.content ? meta.content.trim() : "";
    const root = document.querySelector("article, main, [role=main]") || document.body;
    let text = root ? root.innerText || "" : "";
    text = text.replace(/\s+/g, " ").trim();
    return (desc ? desc + " — " : "").concat(text).slice(0, MAX);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== "ttw-collect") return;
    sendResponse({
      url: location.href,
      title: document.title || "",
      snippet: snippet(),
      hasPassword: !!document.querySelector('input[type="password"]'),
    });
  });
})();
