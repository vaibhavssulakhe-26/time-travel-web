// Settings panels: "Cloud sync" and "Data retention". Loaded lazily by dashboard.js (a failure here shows only in the panel).
import { getAllNodes, shotStats } from "./lib/db.js";
import { getSettings } from "./lib/settings.js";
import { syncCounts, CloudError } from "./lib/cloud.js";
import { cloud, cloudAvailable, chromeStore, acceptConsent, disconnect, deleteMyCloudData, setPaused, kickSync, enableEncryption, unlockEncryption, disableEncryption, encryptionState } from "./lib/cloudsync.js";
import { formatBytes } from "./lib/storage.js";

const $ = (id) => document.getElementById(id);
const fmt = (t) => (t ? new Date(t).toLocaleString() : "never");
// Messages are fixed texts: a server reason (unknown email, wrong password, token, project id) is never shown.
const reason = (e) => (e instanceof CloudError ? ({ offline: "No internet connection.", auth: e.message, signin: "Please sign in.", consent: "Enable cloud sync first.", config: "Cloud sync is not set up.", input: e.message, ratelimit: "Too many attempts. Try again later." }[e.kind] || "Something went wrong. Try again later.") : "Something went wrong.");

export function initCloud({ getHide = () => false } = {}) {
  const msg = (t) => { $("cloudMsg").textContent = t || ""; };
  const guard = (fn) => async () => { msg(""); try { await fn(); } catch (e) { msg(reason(e)); } finally { render().catch(() => {}); } };

  async function render() {
    const st = await chromeStore.get();
    const on = !!(st.consent && st.consent.syncEnabled);
    const available = cloudAvailable();
    $("cloudUnavail").hidden = available;
    $("cloudConsent").hidden = on || !available;
    $("cloudAuth").hidden = !(on && !st.auth);
    $("cloudIn").hidden = !(on && st.auth);
    $("cloudWho").textContent = st.auth ? st.auth.email : "";
    $("cloudPause").textContent = st.paused ? "Resume" : "Pause";
    $("cloudVerify").hidden = !(on && st.auth);
    if (on && st.auth) cloud().verificationStatus().then((v) => { $("cloudVerifyText").textContent = v === true ? "Email verified: yes" : v === false ? "Email verified: no" : "Email verified: unknown"; $("cloudVerifySend").hidden = v === true; }).catch(() => { $("cloudVerifyText").textContent = "Email verified: unknown"; });
    if (on && st.auth) {
      const es = await encryptionState();
      $("cloudEncOn").hidden = es.on; $("cloudEncUnlock").hidden = !(es.on && !es.unlocked); $("cloudEncOff").hidden = !es.on;
      $("cloudPassphrase").hidden = es.on && es.unlocked;
      $("cloudEncState").textContent = !es.on ? "Encryption is off." : es.unlocked ? "Encryption is on and unlocked for this session." : "Encryption is on but locked: enter the passphrase to sync.";
    }
    $("cloudHideNote").style.fontWeight = getHide() ? "700" : "";
    const { cloudStatus } = await chrome.storage.local.get("cloudStatus");
    let line = !available ? "Off (not configured)" : !on ? "Off" : !st.auth ? "Signed out" : st.paused ? "Paused" : (cloudStatus && cloudStatus.text) || "Starting";
    const lines = ["Status: " + line];
    if (on && st.auth) {
      const settings = await getSettings();
      const c = syncCounts(await getAllNodes(), settings.excludeUser, st.auth.uid);
      lines.push(`Synced: ${c.synced} · Pending: ${c.pending}`, "Last sync: " + fmt(cloudStatus && cloudStatus.lastSyncAt));
    }
    $("cloudStatus").textContent = lines.join("\n");
  }

  $("cloudTick").addEventListener("change", () => { $("cloudEnable").disabled = !$("cloudTick").checked; });
  $("cloudEnable").addEventListener("click", guard(async () => { if (!$("cloudTick").checked) return; await acceptConsent(); $("cloudTick").checked = false; $("cloudEnable").disabled = true; }));
  const creds = () => [$("cloudEmail").value.trim(), $("cloudPass").value];
  const after = async () => { $("cloudPass").value = ""; kickSync().catch(() => {}); };
  $("cloudSignUp").addEventListener("click", guard(async () => { await cloud().signUp(...creds()); await after(); }));
  $("cloudSignIn").addEventListener("click", guard(async () => { await cloud().signIn(...creds()); await after(); }));
  $("cloudReset").addEventListener("click", guard(async () => { await cloud().sendPasswordReset($("cloudEmail").value.trim()); msg("If that email has an account, a reset link was sent."); }));
  $("cloudVerifySend").addEventListener("click", guard(async () => { await cloud().sendVerifyEmail(); msg("If your email can receive it, a verification link was sent."); }));
  const pass = () => { const v = $("cloudPassphrase").value; return v; };
  $("cloudEncOn").addEventListener("click", guard(async () => { try { await enableEncryption(pass()); $("cloudPassphrase").value = ""; msg("Encryption is on. Remember the passphrase: it cannot be recovered."); } catch (e) { msg(e && e.kind === "weak" ? e.message : "Could not turn on encryption."); } }));
  $("cloudEncUnlock").addEventListener("click", guard(async () => { const ok = await unlockEncryption(pass()); $("cloudPassphrase").value = ""; msg(ok ? "Unlocked." : "That passphrase does not match."); }));
  $("cloudEncOff").addEventListener("click", guard(async () => { await disableEncryption(); msg("Encryption is off. Pages will upload again without encryption."); }));
  setInterval(() => { encryptionState().then((es) => { if (es.on && es.unlocked) kickSync().catch(() => {}); }).catch(() => {}); }, 60000); // new pages while the dashboard stays open
  $("cloudSignOut").addEventListener("click", guard(async () => { await cloud().signOut(); }));
  $("cloudDisconnect").addEventListener("click", guard(async () => { await disconnect(); msg("Disconnected. Your local pages are untouched."); }));
  $("cloudPause").addEventListener("click", guard(async () => { await setPaused(!(await chromeStore.get()).paused); }));
  $("cloudDelInput").addEventListener("input", () => { $("cloudDelete").disabled = $("cloudDelInput").value !== "DELETE"; });
  $("cloudDelete").addEventListener("click", guard(async () => {
    if ($("cloudDelInput").value !== "DELETE") return;
    const n = await deleteMyCloudData();
    $("cloudDelInput").value = ""; $("cloudDelete").disabled = true;
    msg(`Deleted ${n} cloud page${n === 1 ? "" : "s"}. Sync is paused; press Resume to upload again.`);
  }));
  $("cloudBox").addEventListener("toggle", () => { if ($("cloudBox").open) render().catch(() => {}); });
  chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && (ch.cloudStatus || ch.cloudAuth || ch.cloudConsent || ch.cloudPaused) && $("cloudBox").open) render().catch(() => {}); });

  // Read-only data retention stats. Nothing is deleted from here.
  $("retentionBox").addEventListener("toggle", async () => {
    if (!$("retentionBox").open) return;
    try {
      const nodes = await getAllNodes();
      const shots = await shotStats();
      const bytes = shots.reduce((a, s) => a + (s.size || 0), 0);
      const times = nodes.map((n) => n.time);
      $("retentionText").textContent = [
        `Total pages: ${nodes.length}`,
        `Oldest record: ${nodes.length ? fmt(Math.min(...times)) : "none"}`,
        `Newest record: ${nodes.length ? fmt(Math.max(...times)) : "none"}`,
        `Screenshot storage: ${formatBytes(bytes)} (${shots.length} screenshots)`,
      ].join("\n");
    } catch (e) { $("retentionText").textContent = "Could not read the stats."; }
  });
  render().catch(() => {});
  return { render };
}
