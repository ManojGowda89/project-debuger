const localEl = document.getElementById("local");
const sessionEl = document.getElementById("session");
const networkEl = document.getElementById("network");
const clearLogsBtn = document.getElementById("clearLogs");
const reloadSyncBtn = document.getElementById("reloadSync");
const statusEl = document.getElementById("status");
const currentDomainEl = document.getElementById("currentDomain");
const tabButtons = Array.from(document.querySelectorAll(".tab-btn"));
const panels = Array.from(document.querySelectorAll(".panel"));

let activeTabId = null;
let activeOrigin = "";
let activeHostname = "";
let refreshTimer = null;
let latestNetwork = [];

function setStatus(message) {
  const time = new Date().toLocaleTimeString();
  statusEl.textContent = `${message} ${time}`;
}

function setPanel(panelId) {
  panels.forEach((panel) => {
    panel.classList.toggle("active", panel.id === panelId);
  });

  tabButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.panel === panelId);
  });
}

for (const btn of tabButtons) {
  btn.addEventListener("click", () => setPanel(btn.dataset.panel));
}

function toOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return "invalid-origin";
  }
}

function toHostname(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function hostMatchesActive(entryUrl) {
  const entryHost = toHostname(entryUrl || "");
  if (!entryHost || !activeHostname) return false;

  // For localhost development, include all localhost loopback hosts across ports.
  if (activeHostname === "localhost" || activeHostname === "127.0.0.1") {
    return entryHost === "localhost" || entryHost === "127.0.0.1";
  }

  return entryHost === activeHostname;
}

function createCell(text, className) {
  const cell = document.createElement("td");
  if (className) {
    cell.className = className;
  }
  cell.textContent = text;
  return cell;
}

function renderNetwork() {
  networkEl.innerHTML = "";

  const filtered = latestNetwork.filter((item) => {
    if (!activeOrigin) return false;
    return hostMatchesActive(item.url || "");
  });

  if (!filtered.length) {
    const row = document.createElement("tr");
    row.appendChild(createCell("No logs for this domain", "key-cell"));
    row.appendChild(createCell("", "value-cell"));
    row.appendChild(createCell("", "value-cell"));
    row.appendChild(createCell("", "value-cell"));
    networkEl.appendChild(row);
    return;
  }

  filtered.forEach((entry) => {
    const row = document.createElement("tr");
    const ts = entry.timestamp ? new Date(entry.timestamp).toLocaleTimeString() : "-";
    row.appendChild(createCell(ts));
    row.appendChild(createCell(entry.method || "GET"));
    row.appendChild(createCell(entry.url || ""));
    row.appendChild(createCell(String(entry.status || "-")));
    networkEl.appendChild(row);
  });
}

function tryParseJsonString(value) {
  if (typeof value !== "string") return { parsed: false, value };

  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return { parsed: false, value };
  }

  try {
    return { parsed: true, value: JSON.parse(trimmed) };
  } catch {
    return { parsed: false, value };
  }
}

function valueText(rawValue, parsedValue, parsed) {
  if (parsed) {
    return JSON.stringify(parsedValue, null, 2);
  }

  if (typeof rawValue === "string") {
    return rawValue;
  }

  return JSON.stringify(rawValue, null, 2);
}

function renderStorageList(containerEl, storageObj) {
  containerEl.innerHTML = "";

  const keys = Object.keys(storageObj || {}).sort((a, b) => a.localeCompare(b));
  if (!keys.length) {
    const row = document.createElement("tr");
    row.appendChild(createCell("No items", "key-cell"));
    row.appendChild(createCell("", "value-cell"));
    containerEl.appendChild(row);
    return;
  }

  keys.forEach((key) => {
    const rawValue = storageObj[key];
    const parsedAttempt = tryParseJsonString(rawValue);

    const row = document.createElement("tr");
    row.appendChild(createCell(key, "key-cell"));

    const pre = document.createElement("pre");
    pre.className = "value-pre";
    pre.textContent = valueText(rawValue, parsedAttempt.value, parsedAttempt.parsed);

    const valueCell = document.createElement("td");
    valueCell.className = "value-cell";
    valueCell.appendChild(pre);

    row.appendChild(valueCell);
    containerEl.appendChild(row);
  });
}

function setDomainChip(origin) {
  const localhostMode = activeHostname === "localhost" || activeHostname === "127.0.0.1";
  currentDomainEl.textContent = localhostMode
    ? `Domain: localhost (all ports)`
    : `Domain: ${origin || "unknown"}`;
}

function renderData(data) {
  renderStorageList(localEl, data.local || {});
  renderStorageList(sessionEl, data.session || {});

  latestNetwork = data.network || [];
  renderNetwork();
}

function fetchBackgroundData() {
  if (typeof activeTabId !== "number") {
    return;
  }

  chrome.runtime.sendMessage({ type: "GET_DATA", tabId: activeTabId }, (data) => {
    if (!data) return;
    renderData(data);
  });
}

function readActiveTabData(syncReason) {
  if (typeof activeTabId !== "number") {
    return;
  }

  chrome.tabs.sendMessage(activeTabId, { type: "REFRESH_STORAGE" }, (snapshot) => {
    const sendMessageError = chrome.runtime.lastError;

    if (sendMessageError) {
      renderStorageList(localEl, {});
      renderStorageList(sessionEl, {});
      setStatus("Storage blocked on this tab | synced");
      fetchBackgroundData();
      return;
    }

    if (snapshot?.ok) {
      renderData({
        local: snapshot.local,
        session: snapshot.session,
        network: latestNetwork
      });
    }

    fetchBackgroundData();
    setStatus(`${syncReason || "Synced"} |`);
  });
}

function updateActiveTabContext(syncReason) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const activeTab = tabs?.[0];
    const nextTabId = activeTab?.id;

    if (typeof nextTabId !== "number") {
      activeTabId = null;
      activeOrigin = "";
      activeHostname = "";
      renderStorageList(localEl, {});
      renderStorageList(sessionEl, {});
      latestNetwork = [];
      renderNetwork();
      setDomainChip("none");
      setStatus("No active tab |");
      return;
    }

    activeTabId = nextTabId;
    if (activeTab?.url) {
      activeOrigin = toOrigin(activeTab.url);
      activeHostname = toHostname(activeTab.url);
      setDomainChip(activeOrigin);
    }

    readActiveTabData(syncReason);
  });
}

function startRealtimeRefresh() {
  if (refreshTimer) {
    clearInterval(refreshTimer);
  }

  updateActiveTabContext("Initial sync");
  refreshTimer = setInterval(() => readActiveTabData("Realtime sync"), 1000);
  setStatus("Live updates On |");
}

clearLogsBtn.addEventListener("click", () => {
  if (typeof activeTabId !== "number") return;

  chrome.runtime.sendMessage({ type: "CLEAR_NETWORK", tabId: activeTabId }, (res) => {
    if (!res?.ok) return;

    latestNetwork = [];
    renderNetwork();
    setStatus("Logs cleared |");
  });
});

reloadSyncBtn.addEventListener("click", () => {
  updateActiveTabContext("Manual reload");
});

const onTabActivated = () => {
  updateActiveTabContext("Tab changed");
};

const onTabUpdated = (tabId, changeInfo, tab) => {
  if (typeof activeTabId !== "number") return;

  const isActiveTab = tabId === activeTabId;
  const activeTabChanged = Boolean(tab?.active && (changeInfo.url || changeInfo.status));
  if (!isActiveTab && !activeTabChanged) return;

  if (changeInfo.url || changeInfo.status === "complete") {
    updateActiveTabContext("Domain changed");
  }
};

chrome.tabs.onActivated.addListener(onTabActivated);
chrome.tabs.onUpdated.addListener(onTabUpdated);

window.addEventListener("unload", () => {
  if (refreshTimer) {
    clearInterval(refreshTimer);
  }

  chrome.tabs.onActivated.removeListener(onTabActivated);
  chrome.tabs.onUpdated.removeListener(onTabUpdated);
});

startRealtimeRefresh();