import { getAllNodes, getShot } from "./lib/db.js";
import { getSettings, setSettings } from "./lib/settings.js";
import { normalizeUserEntries } from "./lib/exclude.js";

const $ = (id) => document.getElementById(id);

async function initPrivacy() {
  const s = await getSettings();
  const pause = $("pause");
  const show = (paused) => {
    pause.setAttribute("aria-pressed", String(!paused));
    pause.textContent = paused ? "Recording: OFF" : "Recording: ON";
  };
  show(s.paused);
  pause.addEventListener("click", async () => {
    const paused = pause.getAttribute("aria-pressed") === "true"; // currently ON -> turn OFF
    await setSettings({ paused });
    show((await getSettings()).paused);
  });

  $("exclude").value = s.excludeUser.join("\n");
  $("saveExclude").addEventListener("click", async () => {
    const list = normalizeUserEntries($("exclude").value);
    await setSettings({ excludeUser: list });
    $("saved").textContent = `Saved (${list.length} entries)`;
  });
}

async function renderNodes() {
  const nodes = (await getAllNodes()).reverse();
  $("count").textContent = `(${nodes.length})`;
  $("empty").hidden = nodes.length > 0;
  const ul = $("nodes");
  ul.textContent = "";
  for (const n of nodes) {
    const li = document.createElement("li");
    const img = document.createElement("img");
    img.alt = "";
    let diag = n.shotStatus || "no status (recorded before diagnostics)";
    if (n.hasShot) {
      const blob = await getShot(n.id);
      if (blob) {
        img.src = URL.createObjectURL(blob);
        img.onerror = () => { st.textContent = `shot: blob ${blob.size} B, ${blob.type}, but image failed to display`; };
      } else {
        diag += " | node says hasShot but NO blob in shots store";
      }
    }
    const st = document.createElement("div");
    st.className = "sub shot";
    st.textContent = "shot: " + diag;
    const meta = document.createElement("div");
    meta.className = "meta";
    const a = document.createElement("a");
    a.href = n.url;
    a.textContent = n.title;
    a.target = "_blank";
    a.rel = "noopener";
    const sub = document.createElement("div");
    sub.className = "sub";
    sub.textContent = `${new Date(n.time).toLocaleString()} · parent: ${n.parentId ? n.parentId.slice(0, 8) : "none"} · ${n.url}`;
    const sn = document.createElement("div");
    sn.className = "sub";
    sn.textContent = (n.snippet || "").slice(0, 160);
    meta.append(a, sub, sn, st);
    li.append(img, meta);
    ul.append(li);
  }
}

initPrivacy();
renderNodes();
