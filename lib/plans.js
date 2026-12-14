// Plans and integrations: an honest roadmap, not a paywall. Nothing here gates a real feature, takes payment or
// checks a licence. Planned items are labelled "Planned" everywhere they are shown. No prices.
export const PROTOTYPE_NOTE = "Hackathon prototype: no payment, no licence enforcement. All features are open.";
export const PRICE_TEXT = "Pricing to be decided";

export const STATUS = {
  available: { label: "Available", tip: "Works in this version" },
  optional: { label: "Optional", tip: "Works in this version when you turn it on" },
  planned: { label: "Planned", tip: "Not built yet" },
};
export const STATUS_IDS = Object.keys(STATUS);

export const TIERS = [
  { id: "free", name: "Free", status: "available", price: PRICE_TEXT, features: ["Basic history", "Basic timeline and branches", "Limited search"] },
  { id: "premium", name: "Premium", status: "planned", price: PRICE_TEXT, features: ["Advanced AI search", "Long-term cloud backup", "Cross-device sync", "Advanced research organization"] },
  { id: "institution", name: "Institution / Enterprise", status: "planned", price: PRICE_TEXT, features: ["Bulk licences", "Central administration", "Team research workspaces", "Institutional data-management controls", "Dedicated support"] },
];

export const INTEGRATIONS = [
  { id: "chrome", name: "Google Chrome", status: "available" },
  { id: "ollama", name: "Ollama local AI", status: "optional" },
  { id: "firebase", name: "Firebase auth and cloud sync", status: "optional" },
  { id: "perplexity", name: "Perplexity", status: "planned" },
  { id: "edge", name: "Microsoft Edge", status: "planned" },
  { id: "workspace", name: "Google Workspace", status: "planned" },
  { id: "notion", name: "Notion", status: "planned" },
  { id: "connector", name: "ChatGPT / Claude connector", status: "planned" },
];

// The badge text for a status. An unknown status is shown as Planned, never as Available.
export const badgeText = (status) => (STATUS[status] ? STATUS[status].label : STATUS.planned.label);

// Renders both lists with text nodes only. doc must offer createElement / createTextNode.
export function renderPlans(container, doc) {
  const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.append(doc.createTextNode(text)); return e; };
  const badge = (status) => { const b = el("span", "badge " + (STATUS[status] ? status : "planned"), badgeText(status)); b.title = (STATUS[status] || STATUS.planned).tip; return b; };
  container.replaceChildren();
  container.append(el("p", "hint", PROTOTYPE_NOTE));
  container.append(el("h3", "plansHead", "Plans"));
  for (const t of TIERS) {
    const box = el("div", "planTier");
    const head = el("div", "planHead");
    head.append(el("strong", "", t.name), doc.createTextNode(" "), badge(t.status));
    box.append(head);
    const ul = el("ul", "planList");
    for (const f of t.features) ul.append(el("li", "", f));
    box.append(ul, el("p", "hint", t.price));
    container.append(box);
  }
  container.append(el("h3", "plansHead", "Integrations"));
  const list = el("ul", "planList integ");
  for (const i of INTEGRATIONS) {
    const li = el("li", "");
    li.append(doc.createTextNode(i.name + " "), badge(i.status));
    list.append(li);
  }
  container.append(list);
}
