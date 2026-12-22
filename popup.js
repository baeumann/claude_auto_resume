const statusEl = document.getElementById("status");
const srcEl = document.getElementById("src");
const inputEl = document.getElementById("continuation");
const msgEl = document.getElementById("msg");

let currentSchedule = null;

function formatRemaining(ms) {
  const secs = Math.floor(ms / 1000);
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  if (m >= 1440) return Math.floor(m / 1440) + "d " + Math.floor((m % 1440) / 60) + "h";
  if (m >= 60) return Math.floor(m / 60) + "h " + (m % 60) + "m";
  if (m > 0) return m + "m " + s + "s";
  return s + "s";
}

function render() {
  if (!currentSchedule) {
    statusEl.className = "box";
    statusEl.textContent = "Kein Zeitplan aktiv.";
    srcEl.textContent = "";
    return;
  }
  const diff = currentSchedule.resetTimeMs - Date.now();
  if (diff <= 0) {
    statusEl.className = "box done";
    statusEl.textContent = "Wird gesendet…";
    return;
  }
  const d = new Date(currentSchedule.resetTimeMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  statusEl.className = "box active";
  statusEl.innerHTML = "Geplant für <b>" + hh + ":" + mm + "</b><br>in " + formatRemaining(diff);
  srcEl.textContent = currentSchedule.sourceText ? ("Banner: " + currentSchedule.sourceText) : "";
}

async function refresh() {
  const state = await chrome.runtime.sendMessage({ type: "GET_STATE" });
  currentSchedule = state.schedule || null;
  if (document.activeElement !== inputEl) {
    const lang = (navigator.language || "en").toLowerCase();
    inputEl.value = state.config.continuationText || (lang.startsWith("de") ? "weiter" : "continue");
  }
  render();
}

document.getElementById("save").onclick = async () => {
  const val = inputEl.value.trim();
  await chrome.storage.local.set({ continuationText: val });
  msgEl.textContent = "Gespeichert.";
  setTimeout(() => { msgEl.textContent = ""; }, 1200);
};

document.getElementById("cancel").onclick = async () => {
  await chrome.runtime.sendMessage({ type: "CANCEL_SCHEDULE" });
  await refresh();
  msgEl.textContent = "Abgebrochen.";
  setTimeout(() => { msgEl.textContent = ""; }, 1200);
};

document.getElementById("trigger").onclick = async () => {
  msgEl.textContent = "Sende jetzt…";
  await chrome.runtime.sendMessage({ type: "TRIGGER_NOW" });
  msgEl.textContent = "Ausgelöst.";
  setTimeout(() => { msgEl.textContent = ""; }, 1500);
};

chrome.storage.onChanged.addListener(() => refresh());
refresh();
setInterval(render, 500);
