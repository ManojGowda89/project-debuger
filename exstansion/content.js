// ===== STORAGE =====
function sendStorage() {
  const local = {};
  const session = {};

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    local[key] = localStorage.getItem(key);
  }

  for (let i = 0; i < sessionStorage.length; i++) {
    const key = sessionStorage.key(i);
    session[key] = sessionStorage.getItem(key);
  }

  chrome.runtime.sendMessage({
    type: "STORAGE",
    local,
    session
  });

  return { local, session };
}

// Run initially
sendStorage();

// Keep storage fresh when the page changes visibility or restores from bfcache.
window.addEventListener("visibilitychange", sendStorage);
window.addEventListener("pageshow", sendStorage);

// ===== PAGE NETWORK HOOK BRIDGE =====
window.addEventListener("message", (event) => {
  if (event.source !== window) return;

  const message = event.data;
  if (!message || message.source !== "MB_INSPECTOR_INJECTED") return;

  chrome.runtime.sendMessage({
    type: "NETWORK",
    data: message.payload
  });
});

const injected = document.createElement("script");
injected.src = chrome.runtime.getURL("injected.js");
injected.async = false;
(document.head || document.documentElement).appendChild(injected);
injected.remove();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "REFRESH_STORAGE") {
    const snapshot = sendStorage();
    sendResponse({ ok: true, ...snapshot });
  }
});