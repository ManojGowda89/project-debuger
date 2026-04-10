const dataByTab = {};
const ELECTRON_INGEST_URL = "http://127.0.0.1:5001/ingest";
const requestState = {};

function normalizeHeaders(headers) {
  if (!Array.isArray(headers)) return {};

  const out = {};
  for (const h of headers) {
    const key = String(h?.name || "").toLowerCase();
    if (!key) continue;
    out[key] = String(h?.value || "");
  }

  return out;
}

function beginRequest(details) {
  requestState[details.requestId] = {
    requestId: details.requestId,
    tabId: details.tabId,
    method: details.method || "GET",
    url: details.url,
    type: details.type || "other",
    initiator: details.initiator || "",
    startedAt: Date.now()
  };
}

function mergeRequest(details, patch) {
  if (!requestState[details.requestId]) {
    beginRequest(details);
  }

  requestState[details.requestId] = {
    ...requestState[details.requestId],
    ...patch
  };
}

function finalizeRequest(details, status, statusText) {
  const state = requestState[details.requestId] || {
    requestId: details.requestId,
    tabId: details.tabId,
    method: details.method || "GET",
    url: details.url,
    type: details.type || "other",
    initiator: details.initiator || "",
    startedAt: Date.now()
  };

  const finishedAt = Date.now();
  const durationMs = Math.max(0, finishedAt - (state.startedAt || finishedAt));

  const finalEvent = {
    source: "webRequest",
    timestamp: finishedAt,
    requestId: state.requestId,
    tabId: state.tabId,
    method: state.method,
    url: state.url,
    status,
    statusText,
    resourceType: state.type,
    initiator: state.initiator,
    durationMs,
    requestHeaders: state.requestHeaders || {},
    responseHeaders: state.responseHeaders || {}
  };

  delete requestState[details.requestId];
  return finalEvent;
}

async function postToElectron(payload) {
  try {
    await fetch(ELECTRON_INGEST_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });
  } catch {
    // Electron app may not be running; ignore and keep extension non-blocking.
  }
}

function tabDataSnapshot(tabId) {
  return dataByTab[tabId] || { local: {}, session: {}, network: [] };
}

function postSyncSnapshot(tabId, reason, tabUrl) {
  const snapshot = tabDataSnapshot(tabId);

  postToElectron({
    type: "SYNC_SNAPSHOT",
    source: "extension",
    reason,
    tabId,
    tabOrigin: tabUrl || "",
    local: snapshot.local,
    session: snapshot.session,
    network: snapshot.network
  });
}

function requestStorageRefreshFromTab(tabId, reason, tabUrl) {
  chrome.tabs.sendMessage(tabId, { type: "REFRESH_STORAGE" }, (snapshot) => {
    const sendMessageError = chrome.runtime.lastError;
    if (sendMessageError || !snapshot?.ok) {
      postSyncSnapshot(tabId, `${reason}:no-storage`, tabUrl);
      return;
    }

    const tabData = ensureTabData(tabId);
    tabData.local = snapshot.local || {};
    tabData.session = snapshot.session || {};
    postSyncSnapshot(tabId, `${reason}:storage`, tabUrl);
  });
}

function pushNetworkEvent(tabId, event) {
  const tabData = ensureTabData(tabId);
  const network = tabData.network;
  const last = network[network.length - 1];

  // Avoid obvious duplicates when both injected hooks and webRequest capture the same request.
  if (
    last &&
    last.method === event.method &&
    last.url === event.url &&
    String(last.status || "") === String(event.status || "") &&
    Math.abs((last.timestamp || 0) - (event.timestamp || 0)) < 500
  ) {
    return;
  }

  network.push(event);

  // Keep a bounded history so the service worker does not grow memory indefinitely.
  if (network.length > 300) {
    network.shift();
  }
}

function ensureTabData(tabId) {
  if (!dataByTab[tabId]) {
    dataByTab[tabId] = {
      local: {},
      session: {},
      network: []
    };
  }

  return dataByTab[tabId];
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender?.tab?.id;

  if (msg.type === "STORAGE" && typeof tabId === "number") {
    const tabData = ensureTabData(tabId);
    tabData.local = msg.local || {};
    tabData.session = msg.session || {};

    postToElectron({
      type: "STORAGE",
      source: "extension",
      tabId,
      tabOrigin: sender?.tab?.url || "",
      local: tabData.local,
      session: tabData.session
    });
  }

  if (msg.type === "NETWORK" && typeof tabId === "number") {
    const event = {
      timestamp: Date.now(),
      ...(msg.data || {})
    };

    const isFinal = event.stage === "final" || event.status !== undefined;
    if (isFinal) {
      pushNetworkEvent(tabId, {
        source: event.source || "injected",
        timestamp: event.timestamp,
        transport: event.transport || "fetch",
        method: event.method || "GET",
        url: event.url || "",
        status: event.status,
        durationMs: event.durationMs || 0,
        resourceType: event.resourceType || event.transport || "other",
        requestId: event.requestId,
        error: event.error || ""
      });
    }

    postToElectron({
      type: isFinal ? "NETWORK_FINAL" : "NETWORK_STAGE",
      source: "extension",
      tabId,
      tabOrigin: sender?.tab?.url || "",
      event
    });
  }

  if (msg.type === "GET_DATA") {
    const requestedTabId = msg.tabId;

    if (typeof requestedTabId === "number") {
      sendResponse(tabDataSnapshot(requestedTabId));
      return;
    }

    sendResponse({ local: {}, session: {}, network: [] });
  }

  if (msg.type === "CLEAR_NETWORK") {
    const requestedTabId = msg.tabId;

    if (typeof requestedTabId === "number") {
      const tabData = ensureTabData(requestedTabId);
      tabData.network = [];
      postSyncSnapshot(requestedTabId, "clear-network", sender?.tab?.url || "");
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false, error: "Missing tabId" });
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  delete dataByTab[tabId];

  postToElectron({
    type: "TAB_REMOVED",
    source: "extension",
    tabId
  });
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId, (tab) => {
    const url = tab?.url || "";

    postToElectron({
      type: "TAB_CHANGED",
      source: "extension",
      reason: "activated",
      tabId,
      tabOrigin: url
    });

    requestStorageRefreshFromTab(tabId, "tab-activated", url);
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!changeInfo.url && changeInfo.status !== "complete") {
    return;
  }

  const url = changeInfo.url || tab?.url || "";

  postToElectron({
    type: "TAB_CHANGED",
    source: "extension",
    reason: changeInfo.url ? "url-changed" : "tab-complete",
    tabId,
    tabOrigin: url
  });

  requestStorageRefreshFromTab(tabId, "tab-updated", url);
});

chrome.webRequest.onCompleted.addListener(
  (details) => {
    if (typeof details.tabId !== "number" || details.tabId < 0) {
      return;
    }

    const finalEvent = finalizeRequest(details, details.statusCode, details.statusLine || "");

    pushNetworkEvent(details.tabId, {
      source: "webRequest",
      timestamp: finalEvent.timestamp,
      transport: "webRequest",
      method: finalEvent.method,
      url: finalEvent.url,
      status: finalEvent.status,
      durationMs: finalEvent.durationMs,
      resourceType: finalEvent.resourceType
    });

    postToElectron({
      type: "NETWORK_FINAL",
      source: "webRequest",
      tabId: details.tabId,
      tabOrigin: details.initiator || "",
      event: finalEvent
    });
  },
  { urls: ["<all_urls>"] }
);

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (typeof details.tabId !== "number" || details.tabId < 0) {
      return;
    }

    beginRequest(details);

    postToElectron({
      type: "NETWORK_STAGE",
      source: "webRequest",
      tabId: details.tabId,
      tabOrigin: details.initiator || "",
      event: {
        timestamp: Date.now(),
        stage: "request",
        requestId: details.requestId,
        method: details.method || "GET",
        url: details.url,
        resourceType: details.type || "other"
      }
    });
  },
  { urls: ["<all_urls>"] }
);

chrome.webRequest.onSendHeaders.addListener(
  (details) => {
    if (typeof details.tabId !== "number" || details.tabId < 0) {
      return;
    }

    mergeRequest(details, { requestHeaders: normalizeHeaders(details.requestHeaders) });

    postToElectron({
      type: "NETWORK_STAGE",
      source: "webRequest",
      tabId: details.tabId,
      tabOrigin: details.initiator || "",
      event: {
        timestamp: Date.now(),
        stage: "request-headers",
        requestId: details.requestId,
        method: details.method || "GET",
        url: details.url,
        requestHeaders: normalizeHeaders(details.requestHeaders)
      }
    });
  },
  { urls: ["<all_urls>"] },
  ["requestHeaders", "extraHeaders"]
);

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (typeof details.tabId !== "number" || details.tabId < 0) {
      return;
    }

    mergeRequest(details, {
      responseHeaders: normalizeHeaders(details.responseHeaders)
    });

    postToElectron({
      type: "NETWORK_STAGE",
      source: "webRequest",
      tabId: details.tabId,
      tabOrigin: details.initiator || "",
      event: {
        timestamp: Date.now(),
        stage: "response-headers",
        requestId: details.requestId,
        method: details.method || "GET",
        url: details.url,
        status: details.statusCode,
        responseHeaders: normalizeHeaders(details.responseHeaders)
      }
    });
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders", "extraHeaders"]
);

chrome.webRequest.onErrorOccurred.addListener(
  (details) => {
    if (typeof details.tabId !== "number" || details.tabId < 0) {
      return;
    }

    const finalEvent = finalizeRequest(details, 0, details.error || "failed");

    pushNetworkEvent(details.tabId, {
      source: "webRequest",
      timestamp: finalEvent.timestamp,
      transport: "webRequest",
      method: finalEvent.method,
      url: finalEvent.url,
      status: 0,
      durationMs: finalEvent.durationMs,
      resourceType: finalEvent.resourceType,
      error: details.error || "failed"
    });

    postToElectron({
      type: "NETWORK_FINAL",
      source: "webRequest",
      tabId: details.tabId,
      tabOrigin: details.initiator || "",
      event: {
        ...finalEvent,
        error: details.error || "failed"
      }
    });
  },
  { urls: ["<all_urls>"] }
);