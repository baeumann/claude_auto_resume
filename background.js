const SCHEDULE_KEY = "claude_schedule_v2";
const ALARM_NAME = "claude_resume_alarm";
const BADGE_ALARM = "claude_badge_alarm";

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "SCHEDULE_RESUME") {
    const chatUrl = (sender.tab && sender.tab.url) || msg.chatUrl || "https://claude.ai/";
    scheduleResume(msg.resetTimeMs, chatUrl, msg.sourceText || "")
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === "CANCEL_SCHEDULE") {
    cancelSchedule().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === "GET_STATE") {
    getState().then((s) => sendResponse(s));
    return true;
  }
  if (msg.type === "TRIGGER_NOW") {
    triggerNow().then(() => sendResponse({ ok: true }));
    return true;
  }
});

async function getSchedule() {
  const data = await chrome.storage.local.get(SCHEDULE_KEY);
  return data[SCHEDULE_KEY] || null;
}

async function getState() {
  const schedule = await getSchedule();
  const cfg = await chrome.storage.local.get({ continuationText: "", lastSentAt: null });
  return { schedule, config: cfg };
}

async function scheduleResume(resetTimeMs, chatUrl, sourceText) {
  if (!resetTimeMs || resetTimeMs <= Date.now()) return;
  const existing = await getSchedule();
  if (existing && Math.abs(existing.resetTimeMs - resetTimeMs) < 60000) {
    // Same reset time — just refresh title/badge, avoid resetting alarm.
    await updateBadgeAndTitle();
    return;
  }
  const entry = {
    resetTimeMs,
    chatUrl,
    sourceText: String(sourceText).slice(0, 200),
    scheduledAt: Date.now()
  };
  await chrome.storage.local.set({ [SCHEDULE_KEY]: entry });
  await chrome.alarms.clear(ALARM_NAME);
  chrome.alarms.create(ALARM_NAME, { when: resetTimeMs });
  if (!(await chrome.alarms.get(BADGE_ALARM))) {
    chrome.alarms.create(BADGE_ALARM, { periodInMinutes: 1 });
  }
  await updateBadgeAndTitle();
  console.log("[Claude Auto-Resume] Scheduled for", new Date(resetTimeMs).toLocaleString());
}

async function cancelSchedule() {
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.clear(BADGE_ALARM);
  await chrome.storage.local.remove(SCHEDULE_KEY);
  await updateBadgeAndTitle();
}

function formatBadge(ms) {
  const mins = Math.ceil(ms / 60000);
  if (mins <= 0) return "!";
  if (mins < 60) return mins + "m";
  if (mins < 1440) return Math.ceil(mins / 60) + "h";
  return Math.ceil(mins / 1440) + "d";
}

function formatRemaining(ms) {
  const secs = Math.floor(ms / 1000);
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  if (m >= 1440) return Math.floor(m / 1440) + "d " + Math.floor((m % 1440) / 60) + "h";
  if (m >= 60) return Math.floor(m / 60) + "h " + (m % 60) + "m";
  if (m > 0) return m + "m " + s + "s";
  return s + "s";
}

async function updateBadgeAndTitle() {
  const sched = await getSchedule();
  if (!sched) {
    await chrome.action.setBadgeText({ text: "" });
    await chrome.action.setTitle({ title: "Claude Auto-Resume — kein Zeitplan aktiv" });
    return;
  }
  const diff = sched.resetTimeMs - Date.now();
  if (diff <= 0) {
    await chrome.action.setBadgeText({ text: "!" });
    await chrome.action.setTitle({ title: "Claude Auto-Resume — wird gesendet…" });
    return;
  }
  const target = new Date(sched.resetTimeMs);
  const hh = String(target.getHours()).padStart(2, "0");
  const mm = String(target.getMinutes()).padStart(2, "0");
  const badge = formatBadge(diff);
  await chrome.action.setBadgeText({ text: badge });
  await chrome.action.setBadgeBackgroundColor({ color: diff > 24 * 3600 * 1000 ? "#e67e22" : "#4a90e2" });
  await chrome.action.setTitle({
    title: "Claude Auto-Resume — Reset " + hh + ":" + mm + " (in " + formatRemaining(diff) + ")"
  });
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === BADGE_ALARM) {
    await updateBadgeAndTitle();
    return;
  }
  if (alarm.name !== ALARM_NAME) return;
  const sched = await getSchedule();
  if (!sched) return;
  await cancelSchedule();
  await deliver(sched);
});

chrome.runtime.onStartup.addListener(async () => {
  const sched = await getSchedule();
  if (sched && sched.resetTimeMs <= Date.now()) {
    await cancelSchedule();
    await deliver(sched);
  } else {
    await updateBadgeAndTitle();
  }
});

chrome.runtime.onInstalled.addListener(() => updateBadgeAndTitle());

async function triggerNow() {
  const sched = await getSchedule();
  await deliver({
    chatUrl: (sched && sched.chatUrl) || "https://claude.ai/",
    sourceText: "manual trigger"
  });
}

async function sendToTab(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "RESUME_NOW" });
    return true;
  } catch (e) {
    console.warn("[Claude Auto-Resume] sendToTab failed", tabId, e.message);
    return false;
  }
}

async function deliver(sched) {
  const url = sched.chatUrl || "https://claude.ai/";
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: "https://claude.ai/*" });
  } catch (e) {}

  // Prefer exact chat URL tab
  tabs.sort((a, b) => (a.url === url ? -1 : 0) - (b.url === url ? -1 : 0));

  for (const tab of tabs) {
    if (await sendToTab(tab.id)) {
      await chrome.storage.local.set({ lastSentAt: Date.now() });
      return;
    }
    try {
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true });
      await new Promise((r) => setTimeout(r, 800));
      if (await sendToTab(tab.id)) {
        await chrome.storage.local.set({ lastSentAt: Date.now() });
        return;
      }
    } catch (e) {}
  }

  // No usable tab -> open the chat URL and retry until content script responds
  console.log("[Claude Auto-Resume] Opening tab:", url);
  const newTab = await chrome.tabs.create({ url, active: true });
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    chrome.tabs.onUpdated.addListener(function listener(tid, info) {
      if (tid === newTab.id && info.status === "complete") {
        chrome.tabs.onUpdated.removeListener(listener);
        finish();
      }
    });
    setTimeout(finish, 15000);
  });
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await sendToTab(newTab.id)) {
      await chrome.storage.local.set({ lastSentAt: Date.now() });
      return;
    }
  }
}
