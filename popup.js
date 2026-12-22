const i18n = {
  en: {
    title: "Claude Auto-Resume",
    statusLabel: "Active tab",
    label: "Continuation message",
    save: "Save",
    defaultText: "continue",
    saved: (t) => `Saved: "${t}"`,
    noSchedule: "No resume scheduled for this tab.",
    scheduled: (date, time, remaining) =>
      `Scheduled for <b>${date}, ${time}</b><br>in ${remaining}`,
    farWarning: "⚠ More than 48h away — check the date.",
    firing: "Firing now…",
    cancel: "Cancel schedule",
    cancelled: "Schedule cancelled.",
    noActiveTab: "No active tab.",
  },
  de: {
    title: "Claude Auto-Resume",
    statusLabel: "Aktiver Tab",
    label: "Fortsetzungsnachricht",
    save: "Speichern",
    defaultText: "weiter",
    saved: (t) => `Gespeichert: "${t}"`,
    noSchedule: "Kein automatischer Versand geplant.",
    scheduled: (date, time, remaining) =>
      `Geplant für <b>${date}, ${time}</b><br>in ${remaining}`,
    farWarning: "⚠ Mehr als 48h entfernt — Datum prüfen.",
    firing: "Wird gesendet…",
    cancel: "Abbrechen",
    cancelled: "Abgebrochen.",
    noActiveTab: "Kein aktiver Tab.",
  },
};

const lang = (navigator.language || "en").toLowerCase().startsWith("de") ? "de" : "en";
const t = i18n[lang];

document.getElementById("title").textContent = t.title;
document.getElementById("status-label").textContent = t.statusLabel;
document.getElementById("label-continuation").textContent = t.label;
document.getElementById("save-btn").textContent = t.save;
document.getElementById("cancel-btn").textContent = t.cancel;

const input = document.getElementById("continuation");
const saveStatus = document.getElementById("save-status");
const activeStatus = document.getElementById("active-status");
const cancelBtn = document.getElementById("cancel-btn");

let currentTabId = null;

async function init() {
  chrome.storage.local.get({ continuationText: t.defaultText }, (data) => {
    input.value = data.continuationText;
  });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) { activeStatus.textContent = t.noActiveTab; return; }
  currentTabId = tab.id;
  refreshSchedule();
  setInterval(refreshSchedule, 1000);
}

function refreshSchedule() {
  if (currentTabId == null) return;
  const key = "claude-resume-" + currentTabId;
  chrome.storage.local.get(key, (data) => renderSchedule(data[key] || null));
}

function renderSchedule(schedule) {
  if (!schedule) {
    activeStatus.className = "";
    activeStatus.textContent = t.noSchedule;
    cancelBtn.style.display = "none";
    return;
  }

  const diff = schedule.resetTimeMs - Date.now();
  if (diff <= 0) {
    activeStatus.className = "sent";
    activeStatus.textContent = t.firing;
    cancelBtn.style.display = "none";
    return;
  }

  const target = new Date(schedule.resetTimeMs);
  const hh = String(target.getHours()).padStart(2, "0");
  const mm = String(target.getMinutes()).padStart(2, "0");
  const dateStr = target.toLocaleDateString(lang === "de" ? "de-DE" : "en-US", {
    month: "short", day: "numeric",
  });
  const timeStr = `${hh}:${mm}`;

  const secs = Math.floor(diff / 1000);
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  let remaining;
  if (m >= 60 * 24) remaining = `${Math.floor(m / (60 * 24))}d ${Math.floor((m % (60 * 24)) / 60)}h`;
  else if (m >= 60) remaining = `${Math.floor(m / 60)}h ${m % 60}m`;
  else if (m > 0) remaining = `${m}m ${s}s`;
  else remaining = `${s}s`;

  activeStatus.className = diff > 48 * 3600 * 1000 ? "scheduled far" : "scheduled";
  activeStatus.innerHTML = t.scheduled(dateStr, timeStr, remaining) +
    (diff > 48 * 3600 * 1000 ? `<div class="warn">${t.farWarning}</div>` : "");
  cancelBtn.style.display = "inline-block";
}

cancelBtn.addEventListener("click", async () => {
  if (currentTabId == null) return;
  await chrome.runtime.sendMessage({ type: "CANCEL_SCHEDULE", tabId: currentTabId });
  activeStatus.className = "";
  activeStatus.textContent = t.cancelled;
  cancelBtn.style.display = "none";
  setTimeout(refreshSchedule, 1500);
});

document.getElementById("save-btn").addEventListener("click", async () => {
  const text = input.value.trim() || t.defaultText;
  await chrome.storage.local.set({ continuationText: text });
  saveStatus.textContent = t.saved(text);
  setTimeout(() => { saveStatus.textContent = ""; }, 1500);
});

init();
