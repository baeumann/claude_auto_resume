(() => {
  "use strict";
  const TAG = "[Claude Auto-Resume]";

  const KEYWORDS = [
    "out of free messages", "out of messages", "reached your limit",
    "limit reached", "message limit", "limit resets", "resets at",
    "kostenlosen nachrichten", "kostenlose nachrichten", "nachrichtenlimit",
    "limit erreicht", "aufgebraucht", "zurückgesetzt", "verbraucht", "erschöpft",
  ];

  // Text that belongs to the "Upgrade to Pro" overlay, not a limit banner.
  const UPGRADE_MARKERS = [
    "upgrade", "claude pro", "pro plan", "subscribe", "premium",
    "jetzt upgraden", "abo", "kaufen", "unbegrenzt", "unlimited",
  ];

  const MONTHS = {
    january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2,
    april: 3, apr: 3, may: 4, june: 5, jun: 5, july: 6, jul: 6,
    august: 7, aug: 7, september: 8, sep: 8, sept: 8, october: 9, oct: 9,
    november: 10, nov: 10, december: 11, dec: 11,
    januar: 0, februar: 1, "märz": 2, mär: 2, mrz: 2, mai: 4,
    juni: 5, juli: 6, oktober: 9, okt: 9, dezember: 11, dez: 11,
  };

  let lastScheduled = null;

  function isUpgradeText(lower) {
    return UPGRADE_MARKERS.some((m) => lower.includes(m));
  }

  function looksLikeBanner(text) {
    if (!text) return false;
    const lower = text.toLowerCase();
    if (isUpgradeText(lower)) return false; // ignore Pro/upgrade overlay
    if (!KEYWORDS.some((k) => lower.includes(k))) return false;
    return /\d{1,2}:\d{2}/.test(text);
  }

  function findBanner() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const own = node.textContent.trim();
      if (own && looksLikeBanner(own)) return own;
      let el = node.parentElement;
      for (let d = 0; d < 3 && el; d++) {
        const combined = el.textContent.trim();
        if (combined.length > 500) break;
        if (combined !== own && looksLikeBanner(combined)) return combined;
        el = el.parentElement;
      }
    }
    return null;
  }

  function parseResetTime(text) {
    const lower = text.toLowerCase();
    const now = new Date();
    const tm = lower.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm|uhr)?/);
    if (!tm) return now.getTime() + 5 * 60 * 1000;

    const hour = parseInt(tm[1], 10);
    const minute = parseInt(tm[2], 10);

    let ampm = null;
    if (tm[3] === "am" || tm[3] === "pm") ampm = tm[3];
    else {
      const s = lower.match(/\b(am|pm)\b/);
      if (s) ampm = s[1];
    }

    let dayOffset = 0;
    if (/\b(tomorrow|morgen)\b/.test(lower) && !/\bübermorgen\b/.test(lower)) dayOffset = 1;
    else if (/\bübermorgen\b/.test(lower)) dayOffset = 2;

    let month = null, day = null;
    const dm = lower.match(/(\d{1,2})\.?\s+([a-zäöüß]+)/);
    if (dm && MONTHS[dm[2]] !== undefined) { day = parseInt(dm[1], 10); month = MONTHS[dm[2]]; }
    if (month === null) {
      const md = lower.match(/([a-zäöüß]+)\s+(\d{1,2})\b/);
      if (md && MONTHS[md[1]] !== undefined) { month = MONTHS[md[1]]; day = parseInt(md[2], 10); }
    }

    let hours;
    if (ampm) {
      let h = hour;
      if (ampm === "pm" && h !== 12) h += 12;
      if (ampm === "am" && h === 12) h = 0;
      hours = [h];
    } else if (hour >= 13 || hour === 0) hours = [hour];
    else if (hour === 12) hours = [0, 12];
    else hours = [hour, hour + 12];

    const candidates = [];

    if (month !== null && day !== null) {
      // Specific date: try this year, and next year only if truly past.
      for (let y = now.getFullYear(); y <= now.getFullYear() + 1; y++) {
        for (const h of hours) {
          const c = new Date(y, month, day, h, minute, 0, 0);
          if (c.getTime() > now.getTime()) candidates.push(c.getTime());
        }
      }
    } else {
      const baseToday = new Date(now);
      baseToday.setDate(baseToday.getDate() + dayOffset);
      const bases = [baseToday];
      if (dayOffset === 0) {
        const n = new Date(baseToday);
        n.setDate(n.getDate() + 1);
        bases.push(n);
      }
      for (const base of bases) {
        for (const h of hours) {
          const c = new Date(base);
          c.setHours(h, minute, 0, 0);
          if (c.getTime() > now.getTime()) candidates.push(c.getTime());
        }
      }
    }

    if (!candidates.length) return now.getTime() + 5 * 60 * 1000;
    candidates.sort((a, b) => a - b);
    return candidates[0];
  }

  function check() {
    const banner = findBanner();
    if (!banner) return;
    const resetTimeMs = parseResetTime(banner);
    if (resetTimeMs === lastScheduled) return;
    lastScheduled = resetTimeMs;
    console.log(`${TAG} Reset at ${new Date(resetTimeMs).toLocaleString()}`);
    chrome.runtime.sendMessage({
      type: "SCHEDULE_RESUME",
      resetTimeMs,
      sourceText: banner.slice(0, 200),
    });
  }

  setInterval(check, 3000);
  check();

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "RESUME_NOW") inject();
  });

  async function inject() {
    const input = findChatInput();
    const btn = findSendButton();
    if (!input || !btn) {
      console.warn(`${TAG} input or button not found`);
      return;
    }

    const existing = (input.textContent || "").trim();
    if (!existing) {
      const lang = (navigator.language || "en").toLowerCase();
      const defaultText = lang.startsWith("de") ? "weiter" : "continue";
      const { continuationText } = await chrome.storage.local.get({
        continuationText: defaultText,
      });
      setInputText(input, continuationText);
      console.log(`${TAG} Injected: "${continuationText}"`);
    } else {
      console.log(`${TAG} Input already has text; sending as-is.`);
    }

    setTimeout(() => {
      btn.click();
      console.log(`${TAG} Clicked send.`);
    }, 150);
  }

  function findChatInput() {
    return document.querySelector(
      'div.ProseMirror[contenteditable="true"], ' +
      'div[contenteditable="true"][role="textbox"], ' +
      '[contenteditable="true"]'
    );
  }

  function findSendButton() {
    return document.querySelector(
      'button[aria-label="Send Message"], ' +
      'button[aria-label="Send message"], ' +
      'button[data-testid="send-button"], ' +
      'button[type="submit"]'
    );
  }

  function setInputText(element, text) {
    element.focus();
    const range = document.createRange();
    range.selectNodeContents(element);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand("delete", false, null);
    document.execCommand("insertText", false, text);
  }
})();
