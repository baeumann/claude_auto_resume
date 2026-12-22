const ALARM_PREFIX = "claude-resume-";

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type !== "SCHEDULE_RESUME") return;
  const tabId = sender.tab?.id;
  if (tabId == null) return;
  scheduleResume(tabId, msg.resetTimeMs);
  sendResponse({ ok: true });
});

async function scheduleResume(tabId, resetTimeMs) {
  const name = ALARM_PREFIX + tabId;
  const delay = Math.max(1000, resetTimeMs - Date.now());
  await chrome.alarms.clear(name);
  chrome.alarms.create(name, { when: Date.now() + delay });
  await chrome.storage.local.set({ [name]: { tabId, resetTimeMs } });
  console.log(`[Claude Auto-Resume] Scheduled tab ${tabId} for ${new Date(resetTimeMs).toLocaleString()}`);
}

async function cancelResume(tabId) {
  const key = ALARM_PREFIX + tabId;
  await chrome.alarms.clear(key);
  await chrome.storage.local.remove(key);
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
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
