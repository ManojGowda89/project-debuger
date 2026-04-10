const { app, BrowserWindow, ipcMain } = require("electron");
const http = require("http");
const path = require("path");

const PORT = 5001;
const events = [];
let win = null;

function pushEvent(event) {
  events.push({
    timestamp: Date.now(),
    ...event
  });

  if (events.length > 1000) {
    events.shift();
  }

  if (win && !win.isDestroyed()) {
    win.webContents.send("events-updated", events);
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(body);
}

function startServer() {
  const server = http.createServer((req, res) => {
    if (req.method === "OPTIONS") {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "GET" && req.url === "/health") {
      sendJson(res, 200, { ok: true, total: events.length });
      return;
    }

    if (req.method === "GET" && req.url === "/events") {
      sendJson(res, 200, { ok: true, events });
      return;
    }

    if (req.method === "POST" && req.url === "/ingest") {
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
      });

      req.on("end", () => {
        try {
          const payload = raw ? JSON.parse(raw) : {};
          pushEvent(payload);
          sendJson(res, 200, { ok: true });
        } catch {
          sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        }
      });
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not found" });
  });

  server.listen(PORT, "127.0.0.1", () => {
    pushEvent({
      type: "SYSTEM",
      message: `Electron bridge listening on http://127.0.0.1:${PORT}`
    });
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 980,
    height: 700,
    webPreferences: {
      preload: path.join(__dirname, "preload.js")
    }
  });

  win.loadFile(path.join(__dirname, "renderer", "index.html"));
}

ipcMain.handle("events:get", () => events);
ipcMain.handle("events:clear", () => {
  events.length = 0;
  return { ok: true };
});

ipcMain.handle("http:send", async (_event, payload) => {
  const method = String(payload?.method || "GET").toUpperCase();
  const url = String(payload?.url || "");
  const headers = payload?.headers && typeof payload.headers === "object"
    ? payload.headers
    : {};
  const body = payload?.body == null ? null : String(payload.body);

  if (!url) {
    return { ok: false, error: "URL is required" };
  }

  const startedAt = Date.now();

  try {
    const res = await fetch(url, {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : body
    });

    const text = await res.text();
    const responseHeaders = {};
    res.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    return {
      ok: true,
      status: res.status,
      statusText: res.statusText,
      headers: responseHeaders,
      body: text,
      durationMs: Date.now() - startedAt
    };
  } catch (error) {
    return {
      ok: false,
      error: String(error && error.message ? error.message : error),
      durationMs: Date.now() - startedAt
    };
  }
});

app.whenReady().then(() => {
  startServer();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
