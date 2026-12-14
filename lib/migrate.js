// One-time settings migration. Runs when the dashboard opens.
//  - The dashboard is dark only: a stored "theme" value is ignored and deleted.
//  - Effects start ON and "Hide my data" starts OFF: the first time this version runs, both are set once (even if an old
//    value says otherwise) and a flag is stored. After that, whatever the user chooses is kept.
// Stored pages are never touched here.
export const MIGRATION_FLAG = "effectsDefaultV2";

// Pure: what to write and what to delete, given the stored values of ["theme", MIGRATION_FLAG].
export function planMigration(stored = {}) {
  const patch = {}, remove = [];
  if (stored && Object.prototype.hasOwnProperty.call(stored, "theme")) remove.push("theme");
  if (!stored || stored[MIGRATION_FLAG] !== true) { patch.effects = true; patch.hideMine = false; patch[MIGRATION_FLAG] = true; }
  return { patch, remove };
}

// area: chrome.storage.local (or a test double with get/set/remove).
export async function runMigration(area) {
  const stored = await area.get(["theme", MIGRATION_FLAG]);
  const plan = planMigration(stored);
  if (Object.keys(plan.patch).length) await area.set(plan.patch);
  if (plan.remove.length) await area.remove(plan.remove);
  return plan;
}
