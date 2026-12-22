const i18n = {
  en: { title: "Claude Auto-Resume", label: "Continuation message", save: "Save", default: "continue", saved: t => `Saved: "${t}"` },
  de: { title: "Claude Auto-Resume", label: "Fortsetzungsnachricht", save: "Speichern", default: "weiter", saved: t => `Gespeichert: "${t}"` },
};
const t = ((navigator.language || "en").toLowerCase().startsWith("de") ? i18n.de : i18n.en);
const input = document.getElementById("continuation");
const status = document.getElementById("status");
document.getElementById("title").textContent = t.title;
document.getElementById("label-continuation").textContent = t.label;
document.getElementById("save").textContent = t.save;
chrome.storage.local.get({ continuationText: t.default }, (d) => { input.value = d.continuationText; });
document.getElementById("save").addEventListener("click", async () => {
  const text = input.value.trim() || t.default;
  await chrome.storage.local.set({ continuationText: text });
  status.textContent = t.saved(text);
  setTimeout(() => { status.textContent = ""; }, 1500);
});
