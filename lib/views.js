// Header view buttons and the List view chip (pure config and rules).
export const VIEW_BUTTONS = [
  { id: "viewStrip", view: "strip", label: "Strip view", tip: "Strip view: your browsing as a time ribbon" },
  { id: "viewTree", view: "tree", label: "Tree view", tip: "Tree view: your pages as a branching tree" },
];
// List view is not in the header; it opens from Settings > Views.
export const VIEWS = ["strip", "tree", "list"];
export const normalizeView = (v) => (VIEWS.includes(v) ? v : "strip");
// Icon buttons: exactly one is highlighted, none while the List view is active.
export const pressedFor = (view) => Object.fromEntries(VIEW_BUTTONS.map((b) => [b.id, b.view === view]));
// The "List view" chip (with a close X) is visible only while the List view is active.
export const listChipVisible = (view) => view === "list";
