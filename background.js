const ALARM_PREFIX = "claude-resume-";
const BADGE_ALARM = "claude-badge-update";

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
  }
});

async function scheduleResume(tabId, resetTimeMs, sourceText) {
  const name = ALARM_PREFIX + tabId;
  const existing = await chrome.storage.local.get(name);

  // Don't let a mis-parsed overlay overwrite a valid nearby schedule with
  // a schedule that is suddenly days away.
  if (existing[name] && existing[name].resetTimeMs) {
    const oldMs = existing[name].resetTimeMs;
    const now = Date.now();
    const oldDelta = oldMs - now;
    const newDelta = resetTimeMs - now;
    if (oldDelta > 0 && oldDelta < 24 * 3600 * 1000 &&
        newDelta > 48 * 3600 * 1000) {
      console.log("[Claude Auto-Resume] Ignoring far-future re-schedule; keeping existing.");
      return;
    }
  }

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
  console.log(`[Claude Auto-Resume] Scheduled tab ${tabId} for ${new Date(resetTimeMs).toLocaleString()}`);
}

async function cancelResume(tabId) {
  const key = ALARM_PREFIX + tabId;
  await chrome.alarms.clear(key);
  await chrome.storage.local.remove(key);
  await updateBadge();
}

async function ensureBadgeAlarm() {
  const existing = await chrome.alarms.get(BADGE_ALARM);
  if (!existing) chrome.alarms.create(BADGE_ALARM, { periodInMinutes: 1 });
}

function formatBadge(msLeft) {
  const mins = Math.ceil(msLeft / 60000);
  if (mins <= 0) return "!";
  if (mins < 60) return String(mins);
  if (mins < 60 * 24) return Math.ceil(mins / 60) + "h";
  return Math.ceil(mins / 1440) + "d";
}

async function updateBadge() {
  const data = await chrome.storage.local.get(null);
  const now = Date.now();
  const future = [];
  for (const [k, v] of Object.entries(data)) {
    if (k.startsWith(ALARM_PREFIX) && v && typeof v.resetTimeMs === "number" && v.resetTimeMs > now) {
      future.push(v);
    }
  }
  if (future.length === 0) {
    await chrome.action.setBadgeText({ text: "" });
    await chrome.alarms.clear(BADGE_ALARM);
    return;
  }
  future.sort((a, b) => a.resetTimeMs - b.resetTimeMs);
  const next = future[0];
  const text = formatBadge(next.resetTimeMs - now);
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({
    color: next.resetTimeMs - now > 48 * 3600 * 1000 ? "#e67e22" : "#4a90e2",
  });
}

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
