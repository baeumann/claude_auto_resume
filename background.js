const ALARM_PREFIX = "claude-resume-";
const BADGE_ALARM = "claude-badge-update";
const CLAUDE_URL = "https://claude.ai/";

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "SCHEDULE_RESUME") {
    const tabId = sender.tab?.id;
    if (tabId == null) return;
    scheduleResume(
      tabId,
      msg.resetTimeMs,
      msg.sourceText || "",
      sender.tab?.url || CLAUDE_URL
    );
    sendResponse({ ok: true });
    return;
  }
  if (msg.type === "CANCEL_SCHEDULE") {
    cancelResume(msg.tabId);
    sendResponse({ ok: true });
    return;
  }
  if (msg.type === "RECONCILE") {
    reconcile().then(() => sendResponse({ ok: true }));
    return true;
  }
});

async function scheduleResume(tabId, resetTimeMs, sourceText, tabUrl) {
  const name = ALARM_PREFIX + tabId;
  const existing = await chrome.storage.local.get(name);

  // Guard against a mis-parsed overlay overwriting a nearby schedule.
  if (existing[name] && existing[name].resetTimeMs) {
    const oldDelta = existing[name].resetTimeMs - Date.now();
    const newDelta = resetTimeMs - Date.now();
    if (oldDelta > 0 && oldDelta < 24 * 3600 * 1000 && newDelta > 48 * 3600 * 1000) {
      console.log("[Claude Auto-Resume] Ignoring far-future re-schedule.");
      return;
    }
  }

  const delay = Math.max(1000, resetTimeMs - Date.now());
  await chrome.alarms.clear(name);
  chrome.alarms.create(name, { when: Date.now() + delay });
  await chrome.storage.local.set({
    [name]: {
      tabId,
      tabUrl,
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
  if (!(await chrome.alarms.get(BADGE_ALARM))) {
    chrome.alarms.create(BADGE_ALARM, { periodInMinutes: 1 });
  }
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
    if (k.startsWith(ALARM_PREFIX) && v && v.resetTimeMs > now) {
      future.push(v);
    }
  }
  if (!future.length) {
    await chrome.action.setBadgeText({ text: "" });
    await chrome.alarms.clear(BADGE_ALARM);
    return;
  }
  future.sort((a, b) => a.resetTimeMs - b.resetTimeMs);
  const next = future[0];
  await chrome.action.setBadgeText({ text: formatBadge(next.resetTimeMs - now) });
  await chrome.action.setBadgeBackgroundColor({
    color: next.resetTimeMs - now > 48 * 3600 * 1000 ? "#e67e22" : "#4a90e2",
  });
}

// --- delivery: try original tab, then any claude tab, then open one -------

async function deliverToTab(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "RESUME_NOW" });
    return true;
  } catch (err) {
    console.warn(`[Claude Auto-Resume] tab ${tabId} unreachable:`, err.message);
    return false;
  }
}

async function findClaudeTab(excludeId) {
  const tabs = await chrome.tabs.query({ url: "https://claude.ai/*" });
  return tabs.find((t) => t.id !== excludeId) || tabs[0] || null;
}

async function wakeTab(tab) {
  // Activating and focusing helps discarded tabs resume their content script.
  try {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } catch (e) {
    // ignore
  }
  // Give the content script a moment to (re)attach.
  await new Promise((r) => setTimeout(r, 800));
}

async function openAndDeliver(tabUrl) {
  const tab = await chrome.tabs.create({ url: tabUrl || CLAUDE_URL, active: true });
  // Wait for the page to load enough that the input exists.
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    chrome.tabs.onUpdated.addListener(function listener(tid, info) {
      if (tid === tab.id && info.status === "complete") {
        chrome.tabs.onUpdated.removeListener(listener);
        finish();
      }
    });
    setTimeout(finish, 15000);
  });
  // Content script may still need a tick to attach.
  await new Promise((r) => setTimeout(r, 1500));
  await deliverToTab(tab.id);
}

async function fireSchedule(alarmName, entry) {
  const tabId = entry.tabId;

  // 1. Original tab still alive?
  let tabExists = false;
  try {
    await chrome.tabs.get(tabId);
    tabExists = true;
  } catch (e) { /* tab gone */ }

  if (tabExists) {
    if (await deliverToTab(tabId)) {
      await cancelResume(tabId);
      return;
    }
    // Tab exists but content script didn't answer - try waking it.
    const tab = await chrome.tabs.get(tabId);
    await wakeTab(tab);
    if (await deliverToTab(tabId)) {
      await cancelResume(tabId);
      return;
    }
  }

  // 2. Any other claude.ai tab we can reuse?
  const other = await findClaudeTab(tabId);
  if (other) {
    await wakeTab(other);
    if (await deliverToTab(other.id)) {
      await cancelResume(tabId);
      return;
    }
  }

  // 3. Open a fresh tab and deliver there.
  console.log("[Claude Auto-Resume] No claude tab available; opening one.");
  await openAndDeliver(entry.tabUrl || CLAUDE_URL);
  await cancelResume(tabId);
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === BADGE_ALARM) { await updateBadge(); return; }
  if (!alarm.name.startsWith(ALARM_PREFIX)) return;

  const tabId = parseInt(alarm.name.slice(ALARM_PREFIX.length), 10);
  const data = await chrome.storage.local.get(alarm.name);
  const entry = data[alarm.name];
  if (!entry) return;

  await fireSchedule(alarm.name, entry);
});

chrome.tabs.onRemoved.addListener((tabId) => cancelResume(tabId));

// --- reconcile stale schedules on popup open ------------------------------

async function reconcile() {
  const data = await chrome.storage.local.get(null);
  const now = Date.now();
  let changed = false;
  for (const [k, v] of Object.entries(data)) {
    if (!k.startsWith(ALARM_PREFIX) || !v) continue;
    if (v.resetTimeMs <= now) {
      // Already in the past; the alarm either fired or was cleared.
      await chrome.storage.local.remove(k);
      await chrome.alarms.clear(k);
      changed = true;
      continue;
    }
    // Check the target tab still exists.
    let alive = false;
    try { await chrome.tabs.get(v.tabId); alive = true; } catch (e) {}
    if (!alive) {
      // Re-target to a live claude.ai tab if there is one.
      const other = await findClaudeTab(v.tabId);
      if (other) {
        await chrome.storage.local.remove(k);
        await chrome.alarms.clear(k);
        await scheduleResume(other.id, v.resetTimeMs, v.sourceText, other.url);
        changed = true;
      }
      // If nothing to re-target to, leave the schedule in place - fireSchedule
      // will open a fresh tab at alarm time.
    }
  }
  if (changed) await updateBadge();
}
