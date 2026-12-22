(() => {
  "use strict";
  const TAG = "[Claude Auto-Resume]";

  const KEYWORDS = [
    "keine kostenlosen nachrichten",
    "kostenlosen nachrichten",
    "kostenlose nachrichten",
    "nachrichtenlimit",
    "limit erreicht",
    "aufgebraucht",
    "zurückgesetzt",
    "out of free messages",
    "out of messages",
    "reached your limit",
    "message limit",
    "limit resets",
    "resets at",
  ];

  const MONTHS = {
    january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2,
    april: 3, apr: 3, may: 4, june: 5, jun: 5, july: 6, jul: 6,
    august: 7, aug: 7, september: 8, sep: 8, sept: 8, october: 9, oct: 9,
    november: 10, nov: 10, december: 11, dec: 11,
    januar: 0, februar: 1, "märz": 2, mär: 2, mrz: 2, mai: 4,
    juni: 5, juli: 6, oktober: 9, okt: 9, dezember: 11, dez: 11,
  };

  let lastSentKey = null;

  function looksLikeBanner(text) {
    if (!text) return false;
    const lower = text.toLowerCase();
    if (!/\d{1,2}:\d{2}/.test(lower)) return false;
    return KEYWORDS.some((k) => lower.includes(k));
  }

  function findBanner() {
    // Check text nodes first so sibling "Upgrade" buttons don't contaminate
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const own = node.textContent.replace(/\s+/g, " ").trim();
      if (own.length > 0 && own.length < 300 && looksLikeBanner(own)) {
        return own;
      }
    }
    return null;
  }

  function parseResetTime(text) {
    const lower = text.toLowerCase();
    const now = Date.now();
    const tm = lower.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm|uhr)?/i);
    if (!tm) return null;

    const hour = parseInt(tm[1], 10);
    const minute = parseInt(tm[2], 10);
    const suffix = (tm[3] || "").toLowerCase();
    let ampm = (suffix === "am" || suffix === "pm") ? suffix : null;

    let dayOffset = 0;
    if (/\b(übermorgen)\b/.test(lower)) dayOffset = 2;
    else if (/\b(tomorrow|morgen)\b/.test(lower)) dayOffset = 1;

    let month = null, day = null;
    const dm = lower.match(/(\d{1,2})\.?\s+([a-zäöüß]+)/);
    if (dm && MONTHS[dm[2]] !== undefined) {
      day = parseInt(dm[1], 10);
      month = MONTHS[dm[2]];
    }
    if (month === null) {
      const md = lower.match(/([a-zäöüß]+)\s+(\d{1,2})\b/);
      if (md && MONTHS[md[1]] !== undefined) {
        month = MONTHS[md[1]];
        day = parseInt(md[2], 10);
      }
    }

    let hours;
    if (ampm) {
      let h = hour;
      if (ampm === "pm" && h !== 12) h += 12;
      if (ampm === "am" && h === 12) h = 0;
      hours = [h];
    } else if (hour >= 13 || hour === 0) {
      hours = [hour];
    } else if (hour === 12) {
      hours = [0, 12];
    } else {
      hours = [hour, hour + 12];
    }

    const candidates = [];
    if (month !== null && day !== null) {
      const d = new Date();
      for (let y = d.getFullYear(); y <= d.getFullYear() + 1; y++) {
        for (const h of hours) {
          const c = new Date(y, month, day, h, minute, 0, 0).getTime();
          if (c > now) candidates.push(c);
        }
      }
    } else {
      const base = new Date();
      base.setDate(base.getDate() + dayOffset);
      const bases = [new Date(base)];
      if (dayOffset === 0) {
        const next = new Date(base);
        next.setDate(next.getDate() + 1);
        bases.push(next);
      }
      for (const b of bases) {
        for (const h of hours) {
          const c = new Date(b);
          c.setHours(h, minute, 0, 0);
          if (c.getTime() > now) candidates.push(c.getTime());
        }
      }
    }

    if (!candidates.length) return null;
    candidates.sort((a, b) => a - b);
    return candidates[0];
  }

  function scan() {
    const banner = findBanner();
    if (!banner) return;
    const resetTimeMs = parseResetTime(banner);
    if (!resetTimeMs) return;
    const key = resetTimeMs + "|" + location.href;
    if (key === lastSentKey) return;
    lastSentKey = key;
    console.log(TAG, "Banner:", banner, "-> reset:", new Date(resetTimeMs).toLocaleString());
    chrome.runtime.sendMessage({
      type: "SCHEDULE_RESUME",
      resetTimeMs,
      sourceText: banner,
      chatUrl: location.href
    });
  }

  let debounce = null;
  const observer = new MutationObserver(() => {
    if (debounce) return;
    debounce = setTimeout(() => { debounce = null; scan(); }, 300);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  setInterval(scan, 3000);
  scan();

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "RESUME_NOW") injectAndSend();
  });

  async function injectAndSend() {
    const input = document.querySelector(
      'div.ProseMirror[contenteditable="true"], ' +
      'div[contenteditable="true"][role="textbox"], ' +
      '[contenteditable="true"]'
    );
    if (!input) {
      console.warn(TAG, "Chat input not found");
      return;
    }
    const existing = (input.innerText || input.textContent || "").trim();
    if (!existing) {
      const lang = (navigator.language || "en").toLowerCase();
      const defaultText = lang.startsWith("de") ? "weiter" : "continue";
      const cfg = await chrome.storage.local.get({ continuationText: defaultText });
      const text = (cfg.continuationText || defaultText).trim() || defaultText;
      input.focus();
      const range = document.createRange();
      range.selectNodeContents(input);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand("delete", false, null);
      document.execCommand("insertText", false, text);
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      console.log(TAG, "Injected:", text);
    } else {
      console.log(TAG, "Input not empty; sending existing text as-is");
    }

    await new Promise((r) => setTimeout(r, 250));

    const btn = document.querySelector(
      'button[aria-label*="Send"], button[aria-label*="send"], button[aria-label*="Senden"], ' +
      'button[data-testid="send-button"], button[type="submit"]'
    );
    if (btn && !btn.disabled) {
      btn.click();
      console.log(TAG, "Clicked send button");
    } else {
      input.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true
      }));
      console.log(TAG, "Sent Enter fallback");
    }
  }
})();
