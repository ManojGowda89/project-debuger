const rowsEl = document.getElementById("rows");
const networkRowsEl = document.getElementById("networkRows");
const summaryEl = document.getElementById("summary");
const clearBtn = document.getElementById("clearBtn");
const overviewDetailEl = document.getElementById("overviewDetail");
const headersDetailEl = document.getElementById("headersDetail");
const responseDetailEl = document.getElementById("responseDetail");
const timingDetailEl = document.getElementById("timingDetail");
const resendBtn = document.getElementById("resendBtn");
const saveAsRequestBtn = document.getElementById("saveAsRequestBtn");
const domainFilterEl = document.getElementById("domainFilter");
const typeFilterEl = document.getElementById("typeFilter");
const searchInputEl = document.getElementById("searchInput");
const groupByDomainEl = document.getElementById("groupByDomain");
const detailTabButtons = Array.from(document.querySelectorAll(".detail-tab-btn"));
const detailPanes = Array.from(document.querySelectorAll(".detail-pane"));
const localSnapshotTableEl = document.getElementById("localSnapshotTable");
const sessionSnapshotTableEl = document.getElementById("sessionSnapshotTable");
const savedRequestsEl = document.getElementById("savedRequests");
const apiMethodEl = document.getElementById("apiMethod");
const apiUrlEl = document.getElementById("apiUrl");
const apiHeadersEl = document.getElementById("apiHeaders");
const apiBodyEl = document.getElementById("apiBody");
const apiSendBtn = document.getElementById("apiSendBtn");
const apiSaveBtn = document.getElementById("apiSaveBtn");
const apiImportCurlBtn = document.getElementById("apiImportCurlBtn");
const apiDeleteBtn = document.getElementById("apiDeleteBtn");
const curlInputEl = document.getElementById("curlInput");
const apiResponseEl = document.getElementById("apiResponse");
const tabButtons = Array.from(document.querySelectorAll(".tab-btn"));
const panels = Array.from(document.querySelectorAll(".panel"));

let allEvents = [];
let networkEvents = [];
let selectedRequestId = "";
let selectedRequest = null;
let latestLocal = {};
let latestSession = {};
let activeSavedId = "";
const collapsedDomains = new Set();

function setDetailPane(paneId) {
  detailPanes.forEach((pane) => {
    pane.classList.toggle("active", pane.id === paneId);
  });

  detailTabButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.detailPane === paneId);
  });
}

for (const btn of detailTabButtons) {
  btn.addEventListener("click", () => setDetailPane(btn.dataset.detailPane));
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

function formatTime(ts) {
  return new Date(ts || Date.now()).toLocaleTimeString();
}

function toHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return "invalid";
  }
}

function tryParseJsonText(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: text };
  }
}

function toPrettyJson(value) {
  if (typeof value === "string") {
    const parsed = tryParseJsonText(value);
    return parsed.ok ? JSON.stringify(parsed.value, null, 2) : value;
  }

  return JSON.stringify(value, null, 2);
}

function parseMaybeJson(value) {
  if (typeof value === "string") {
    const parsed = tryParseJsonText(value);
    return parsed.ok ? parsed.value : value;
  }

  return value;
}

function normalizeNetworkEvent(event) {
  if (event.type === "NETWORK_FINAL" && event.event) {
    return {
      requestId: event.event.requestId || `${event.tabId}-${event.event.url}-${event.event.timestamp}`,
      tabId: event.tabId,
      timestamp: event.event.timestamp || event.timestamp,
      method: event.event.method || "GET",
      url: event.event.url || "",
      status: event.event.status || 0,
      statusText: event.event.statusText || "",
      resourceType: event.event.resourceType || "other",
      durationMs: event.event.durationMs || 0,
      initiator: event.event.initiator || event.tabOrigin || "",
      requestHeaders: event.event.requestHeaders || {},
      responseHeaders: event.event.responseHeaders || {},
      requestBody: event.event.requestBody || "",
      responseBody: event.event.responseBody || "",
      startedAt: event.event.startedAt || event.event.timestamp || event.timestamp,
      finishedAt: event.event.finishedAt || event.event.timestamp || event.timestamp,
      stage: event.event.stage || "final",
      transport: event.event.transport || "webRequest",
      error: event.event.error || ""
    };
  }

  if ((event.type === "NETWORK" || event.type === "NETWORK_STAGE") && event.event) {
    return {
      requestId: event.event.requestId || `${event.tabId}-${event.event.url}-${event.event.timestamp}`,
      tabId: event.tabId,
      timestamp: event.event.timestamp || event.timestamp,
      method: event.event.method || "GET",
      url: event.event.url || "",
      status: event.event.status || 0,
      statusText: event.event.statusText || "",
      resourceType: event.event.resourceType || event.event.transport || "other",
      durationMs: event.event.durationMs || 0,
      initiator: event.tabOrigin || "",
      requestHeaders: event.event.requestHeaders || {},
      responseHeaders: event.event.responseHeaders || {},
      requestBody: event.event.requestBody || "",
      responseBody: event.event.responseBody || "",
      startedAt: event.event.startedAt || event.event.timestamp || event.timestamp,
      finishedAt: event.event.finishedAt || event.event.timestamp || event.timestamp,
      stage: event.event.stage || "final",
      transport: event.event.transport || "injected",
      error: event.event.error || ""
    };
  }

  return null;
}

function refreshNetworkDataset(events) {
  networkEvents = events
    .map(normalizeNetworkEvent)
    .filter(Boolean)
    .sort((a, b) => b.timestamp - a.timestamp);
}

function refreshDomainFilter() {
  const previous = domainFilterEl.value || "__all__";
  const domains = Array.from(new Set(networkEvents.map((n) => toHost(n.url)))).sort();

  domainFilterEl.innerHTML = "";

  const allOption = document.createElement("option");
  allOption.value = "__all__";
  allOption.textContent = "All domains";
  domainFilterEl.appendChild(allOption);

  for (const d of domains) {
    const option = document.createElement("option");
    option.value = d;
    option.textContent = d;
    domainFilterEl.appendChild(option);
  }

  domainFilterEl.value = domains.includes(previous) ? previous : "__all__";
}

function filteredNetworkEvents() {
  const domain = domainFilterEl.value || "__all__";
  const type = typeFilterEl.value || "__all__";
  const query = (searchInputEl.value || "").trim().toLowerCase();

  return networkEvents.filter((e) => {
    const domainOk = domain === "__all__" || toHost(e.url) === domain;
    const typeOk = type === "__all__" || e.resourceType === type;
    const searchBase = `${e.method} ${e.url} ${e.status} ${e.resourceType} ${e.initiator}`.toLowerCase();
    const queryOk = !query || searchBase.includes(query);
    return domainOk && typeOk && queryOk;
  });
}

function renderRequestDetail(req) {
  const overview = {
    requestId: req.requestId,
    time: formatTime(req.timestamp),
    method: req.method,
    url: req.url,
    status: req.status,
    statusText: req.statusText || "",
    type: req.resourceType,
    transport: req.transport || "-",
    initiator: req.initiator || "-",
    error: req.error || ""
  };

  const headers = {
    requestHeaders: req.requestHeaders || {},
    responseHeaders: req.responseHeaders || {}
  };

  const response = {
    requestBody: parseMaybeJson(req.requestBody || ""),
    responseBody: parseMaybeJson(req.responseBody || ""),
    note: "Response bodies are captured when available from page-level fetch/XHR hooks."
  };

  const timing = {
    startedAt: req.startedAt ? new Date(req.startedAt).toISOString() : "-",
    finishedAt: req.finishedAt ? new Date(req.finishedAt).toISOString() : "-",
    durationMs: req.durationMs || 0
  };

  overviewDetailEl.textContent = JSON.stringify(overview, null, 2);
  headersDetailEl.textContent = JSON.stringify(headers, null, 2);
  responseDetailEl.textContent = JSON.stringify(response, null, 2);
  timingDetailEl.textContent = JSON.stringify(timing, null, 2);
}

function renderNetwork() {
  networkRowsEl.innerHTML = "";
  const list = filteredNetworkEvents();
  const maxDuration = list.reduce((max, item) => Math.max(max, item.durationMs || 0), 0);

  if (!list.length) {
    const row = document.createElement("tr");
    ["No requests", "", "", "", "", ""].forEach((text) => {
      const td = document.createElement("td");
      td.textContent = text;
      row.appendChild(td);
    });
    networkRowsEl.appendChild(row);
    return;
  }

  function buildRequestRow(req) {
    const tr = document.createElement("tr");
    tr.style.cursor = "pointer";
    if (req.requestId === selectedRequestId) {
      tr.style.background = "#153055";
    }

    const tdTime = document.createElement("td");
    tdTime.textContent = formatTime(req.timestamp);

    const tdMethod = document.createElement("td");
    tdMethod.textContent = req.method;

    const tdUrl = document.createElement("td");
    tdUrl.textContent = req.url;

    const tdStatus = document.createElement("td");
    tdStatus.textContent = String(req.status || "-");

    const tdType = document.createElement("td");
    tdType.textContent = req.resourceType || "other";

    const tdDuration = document.createElement("td");
    tdDuration.className = "duration-cell";
    const label = document.createElement("div");
    label.textContent = req.durationMs ? `${req.durationMs} ms` : "-";
    const track = document.createElement("div");
    track.className = "waterfall-track";
    const bar = document.createElement("div");
    bar.className = "waterfall-bar";
    const pct = maxDuration > 0 ? Math.max(2, Math.round(((req.durationMs || 0) / maxDuration) * 100)) : 0;
    bar.style.width = `${pct}%`;
    track.appendChild(bar);
    tdDuration.appendChild(label);
    tdDuration.appendChild(track);

    tr.appendChild(tdTime);
    tr.appendChild(tdMethod);
    tr.appendChild(tdUrl);
    tr.appendChild(tdStatus);
    tr.appendChild(tdType);
    tr.appendChild(tdDuration);

    tr.addEventListener("click", () => {
      selectedRequestId = req.requestId;
      selectedRequest = req;
      renderNetwork();
      renderRequestDetail(req);
    });

    return tr;
  }

  if (!groupByDomainEl.checked) {
    for (const req of list) {
      networkRowsEl.appendChild(buildRequestRow(req));
    }
    return;
  }

  const byDomain = new Map();
  for (const req of list) {
    const host = toHost(req.url);
    if (!byDomain.has(host)) {
      byDomain.set(host, []);
    }
    byDomain.get(host).push(req);
  }

  const sortedDomains = Array.from(byDomain.keys()).sort((a, b) => a.localeCompare(b));

  for (const domain of sortedDomains) {
    const items = byDomain.get(domain);
    const domainMax = items.reduce((m, r) => Math.max(m, r.durationMs || 0), 0);
    const totalMs = items.reduce((sum, r) => sum + (r.durationMs || 0), 0);

    const groupRow = document.createElement("tr");
    groupRow.className = "group-row";
    const td = document.createElement("td");
    td.colSpan = 6;
    const collapsed = collapsedDomains.has(domain);
    td.innerHTML = `${collapsed ? "+" : "-"} ${domain}<span class="group-meta">${items.length} requests | ${totalMs} ms total</span>`;
    groupRow.appendChild(td);
    groupRow.addEventListener("click", () => {
      if (collapsedDomains.has(domain)) {
        collapsedDomains.delete(domain);
      } else {
        collapsedDomains.add(domain);
      }
      renderNetwork();
    });
    networkRowsEl.appendChild(groupRow);

    if (collapsed) {
      continue;
    }

    for (const req of items) {
      const row = buildRequestRow(req);
      const durationTd = row.lastChild;
      const bar = durationTd.querySelector(".waterfall-bar");
      const pct = domainMax > 0 ? Math.max(2, Math.round(((req.durationMs || 0) / domainMax) * 100)) : 0;
      if (bar) {
        bar.style.width = `${pct}%`;
      }
      networkRowsEl.appendChild(row);
    }
  }
}

function renderRawEvents(events) {
  rowsEl.innerHTML = "";

  const sorted = [...events].reverse();
  for (const event of sorted) {
    const tr = document.createElement("tr");

    const timeTd = document.createElement("td");
    timeTd.textContent = formatTime(event.timestamp);

    const typeTd = document.createElement("td");
    typeTd.textContent = event.type || "UNKNOWN";

    const sourceTd = document.createElement("td");
    sourceTd.textContent = event.source || event.tabOrigin || "-";

    const payloadTd = document.createElement("td");
    const pre = document.createElement("pre");
    pre.textContent = JSON.stringify(event, null, 2);
    payloadTd.appendChild(pre);

    tr.appendChild(timeTd);
    tr.appendChild(typeTd);
    tr.appendChild(sourceTd);
    tr.appendChild(payloadTd);
    rowsEl.appendChild(tr);
  }
}

function renderStorageTable(tableEl, obj) {
  tableEl.innerHTML = "";
  const keys = Object.keys(obj || {}).sort((a, b) => a.localeCompare(b));

  if (!keys.length) {
    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    td1.textContent = "No items";
    const td2 = document.createElement("td");
    tr.appendChild(td1);
    tr.appendChild(td2);
    tableEl.appendChild(tr);
    return;
  }

  for (const key of keys) {
    const tr = document.createElement("tr");
    const keyTd = document.createElement("td");
    keyTd.textContent = key;

    const valueTd = document.createElement("td");
    const pre = document.createElement("pre");
    pre.className = "kv-value-pre";
    pre.textContent = toPrettyJson(obj[key]);
    valueTd.appendChild(pre);

    tr.appendChild(keyTd);
    tr.appendChild(valueTd);
    tableEl.appendChild(tr);
  }
}

function refreshSnapshots(events) {
  const snapshot = [...events].reverse().find((e) => e.type === "SYNC_SNAPSHOT" || e.type === "STORAGE");
  if (snapshot) {
    latestLocal = snapshot.local || {};
    latestSession = snapshot.session || {};
  }

  renderStorageTable(localSnapshotTableEl, latestLocal);
  renderStorageTable(sessionSnapshotTableEl, latestSession);
}

function savedRequests() {
  try {
    const raw = localStorage.getItem("mb_saved_requests") || "[]";
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function setSavedRequests(list) {
  localStorage.setItem("mb_saved_requests", JSON.stringify(list));
}

function populateRequestEditor(request) {
  apiMethodEl.value = request.method || "GET";
  apiUrlEl.value = request.url || "";
  apiHeadersEl.value = JSON.stringify(request.headers || {}, null, 2);
  apiBodyEl.value = request.body || "";
}

function renderSavedRequests() {
  savedRequestsEl.innerHTML = "";
  const list = savedRequests();

  if (!list.length) {
    const div = document.createElement("div");
    div.className = "saved-item";
    div.textContent = "No saved requests";
    savedRequestsEl.appendChild(div);
    return;
  }

  for (const item of list) {
    const div = document.createElement("div");
    div.className = "saved-item";
    if (item.id === activeSavedId) {
      div.style.borderColor = "#76a4e8";
      div.style.background = "#1a3458";
    }
    div.textContent = item.name || `${item.method} ${item.url}`;
    div.addEventListener("click", () => {
      activeSavedId = item.id;
      populateRequestEditor(item);
      renderSavedRequests();
    });
    savedRequestsEl.appendChild(div);
  }
}

function parseHeadersInput() {
  const raw = apiHeadersEl.value.trim();
  if (!raw) return {};

  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Headers must be a JSON object");
  }

  return parsed;
}

async function sendApiRequest(request) {
  apiResponseEl.textContent = "Sending request...";

  const result = await window.bridgeApi.sendHttp({
    method: request.method,
    url: request.url,
    headers: request.headers,
    body: request.body
  });

  if (!result.ok) {
    apiResponseEl.textContent = JSON.stringify(result, null, 2);
    return;
  }

  const parsed = tryParseJsonText(result.body || "");
  apiResponseEl.textContent = JSON.stringify(
    {
      status: result.status,
      statusText: result.statusText,
      durationMs: result.durationMs,
      headers: result.headers,
      body: parsed.ok ? parsed.value : result.body
    },
    null,
    2
  );
}

function requestFromNetwork(req) {
  return {
    id: `saved-${Date.now()}`,
    name: `${req.method} ${req.url}`,
    method: req.method || "GET",
    url: req.url || "",
    headers: req.requestHeaders || {},
    body: req.requestBody || ""
  };
}

function parseCurlCommand(curlText) {
  const text = (curlText || "").trim();
  const methodMatch = text.match(/-X\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)/i);
  const urlMatch = text.match(/curl\s+(?:[^\n]*?\s)?(?:'|")?(https?:\/\/[^\s'\"]+)(?:'|")?/i);
  const headers = {};

  const headerRegex = /-H\s+(?:'|")([^:'\"]+)\s*:\s*([^'\"]*)(?:'|")/gi;
  let headerMatch;
  while ((headerMatch = headerRegex.exec(text)) !== null) {
    headers[headerMatch[1].trim()] = headerMatch[2].trim();
  }

  const bodyMatch = text.match(/--data(?:-raw|-binary)?\s+(?:'|")([\s\S]*?)(?:'|")/i);

  return {
    method: methodMatch ? methodMatch[1].toUpperCase() : "GET",
    url: urlMatch ? urlMatch[1] : "",
    headers,
    body: bodyMatch ? bodyMatch[1] : ""
  };
}

function renderAll(events) {
  allEvents = events;
  refreshNetworkDataset(events);
  summaryEl.textContent = `Total events: ${events.length} | Network requests: ${networkEvents.length}`;

  refreshSnapshots(events);
  refreshDomainFilter();
  renderNetwork();
  renderRawEvents(events);
}

domainFilterEl.addEventListener("change", renderNetwork);
typeFilterEl.addEventListener("change", renderNetwork);
searchInputEl.addEventListener("input", renderNetwork);
groupByDomainEl.addEventListener("change", renderNetwork);

resendBtn.addEventListener("click", async () => {
  if (!selectedRequest) {
    apiResponseEl.textContent = "Select a network request first.";
    return;
  }

  const req = requestFromNetwork(selectedRequest);
  setPanel("apiPanel");
  populateRequestEditor(req);
  await sendApiRequest(req);
});

saveAsRequestBtn.addEventListener("click", () => {
  if (!selectedRequest) {
    return;
  }

  const req = requestFromNetwork(selectedRequest);
  const list = savedRequests();
  list.unshift(req);
  setSavedRequests(list);
  activeSavedId = req.id;
  renderSavedRequests();
  setPanel("apiPanel");
  populateRequestEditor(req);
});

apiSendBtn.addEventListener("click", async () => {
  try {
    await sendApiRequest({
      method: apiMethodEl.value,
      url: apiUrlEl.value.trim(),
      headers: parseHeadersInput(),
      body: apiBodyEl.value
    });
  } catch (error) {
    apiResponseEl.textContent = JSON.stringify({ ok: false, error: String(error.message || error) }, null, 2);
  }
});

apiSaveBtn.addEventListener("click", () => {
  try {
    const request = {
      id: activeSavedId || `saved-${Date.now()}`,
      name: `${apiMethodEl.value} ${apiUrlEl.value.trim()}`,
      method: apiMethodEl.value,
      url: apiUrlEl.value.trim(),
      headers: parseHeadersInput(),
      body: apiBodyEl.value
    };

    const list = savedRequests().filter((item) => item.id !== request.id);
    list.unshift(request);
    setSavedRequests(list);
    activeSavedId = request.id;
    renderSavedRequests();
  } catch (error) {
    apiResponseEl.textContent = JSON.stringify({ ok: false, error: String(error.message || error) }, null, 2);
  }
});

apiDeleteBtn.addEventListener("click", () => {
  if (!activeSavedId) {
    return;
  }

  const list = savedRequests().filter((item) => item.id !== activeSavedId);
  setSavedRequests(list);
  activeSavedId = "";
  renderSavedRequests();
});

apiImportCurlBtn.addEventListener("click", () => {
  const parsed = parseCurlCommand(curlInputEl.value);
  populateRequestEditor(parsed);
  apiResponseEl.textContent = JSON.stringify({ imported: true, parsed }, null, 2);
});

async function init() {
  const current = await window.bridgeApi.getEvents();
  renderAll(current);
  renderSavedRequests();

  window.bridgeApi.onEventsUpdated((events) => {
    renderAll(events);
  });
}

clearBtn.addEventListener("click", async () => {
  await window.bridgeApi.clearEvents();
  selectedRequestId = "";
  selectedRequest = null;
  overviewDetailEl.textContent = "Select a request row to inspect headers and metadata.";
  headersDetailEl.textContent = "Select a request row to inspect request and response headers.";
  responseDetailEl.textContent = "Select a request row to inspect API response body.";
  timingDetailEl.textContent = "Select a request row to inspect timing breakdown.";
  const current = await window.bridgeApi.getEvents();
  renderAll(current);
});

init();
