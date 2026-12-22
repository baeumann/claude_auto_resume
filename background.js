const ALARM_PREFIX = "claude-resume-";
const BADGE_ALARM = "claude-badge-update";

// --- message handlers -------------------------------------------------------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "SCHEDULE_RESUME") {
    const tabId = sender.tab?.id;
    if (tabId == null) return;
    scheduleResume(tabId, msg.resetTimeMs, msg.sourceText || "");
    sendResponse({ ok: true });
    return;
  }
  if (msg.type === "CANCEL_SCHEDULE") {
    cancelResume(msg.tabId);
    sendResponse({ ok: true });
    return;
  }
});

// --- schedule management ----------------------------------------------------

async function scheduleResume(tabId, resetTimeMs, sourceText) {
  const name = ALARM_PREFIX + tabId;
  const delay = Math.max(1000, resetTimeMs - Date.now());
  await chrome.alarms.clear(name);
  chrome.alarms.create(name, { when: Date.now() + delay });
  await chrome.storage.local.set({
    [name]: {
      tabId,
      resetTimeMs,
      sourceText: String(sourceText).slice(0, 200),
      scheduledAt: Date.now(),
    },
  });
  await ensureBadgeAlarm();
  await updateBadge();
  console.log(
    `[Claude Auto-Resume] Scheduled tab ${tabId} for ${new Date(resetTimeMs).toLocaleString()}`
  );
}

async function cancelResume(tabId) {
  const key = ALARM_PREFIX + tabId;
  await chrome.alarms.clear(key);
  await chrome.storage.local.remove(key);
  await updateBadge();
}

// --- badge + periodic refresh ----------------------------------------------

async function ensureBadgeAlarm() {
  const existing = await chrome.alarms.get(BADGE_ALARM);
  if (!existing) {
    chrome.alarms.create(BADGE_ALARM, { periodInMinutes: 1 });
  }
}

async function updateBadge() {
  const data = await chrome.storage.local.get(null);
  const upcoming = [];
  for (const [k, v] of Object.entries(data)) {
    if (
      k.startsWith(ALARM_PREFIX) &&
      v &&
      typeof v === "object" &&
      typeof v.resetTimeMs === "number"
    ) {
      upcoming.push(v);
    }
  }

  const now = Date.now();
  const future = upcoming.filter((s) => s.resetTimeMs > now);

  if (future.length === 0) {
    await chrome.action.setBadgeText({ text: "" });
    await chrome.alarms.clear(BADGE_ALARM);
    return;
  }

  future.sort((a, b) => a.resetTimeMs - b.resetTimeMs);
  const next = future[0];
  const mins = Math.ceil((next.resetTimeMs - now) / 60000);
  const text = mins > 99 ? "99+" : String(mins);
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color: "#4a90e2" });
}

// --- alarm dispatch ---------------------------------------------------------

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === BADGE_ALARM) {
    await updateBadge();
    return;
  }
  if (!alarm.name.startsWith(ALARM_PREFIX)) return;

  const tabId = parseInt(alarm.name.slice(ALARM_PREFIX.length), 10);
  const data = await chrome.storage.local.get(alarm.name);
  if (!data[alarm.name]) return;

  try {
    await chrome.tabs.sendMessage(tabId, { type: "RESUME_NOW" });
  } catch (err) {
    console.warn(`[Claude Auto-Resume] Tab ${tabId} unreachable:`, err.message);
  }
  await cancelResume(tabId);
});

chrome.tabs.onRemoved.addListener((tabId) => cancelResume(tabId));
