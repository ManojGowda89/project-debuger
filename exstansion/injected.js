(function () {
  const MAX_BODY_CHARS = 120000;
  let reqCounter = 0;

  function toAbsoluteUrl(input) {
    if (typeof input !== "string") return String(input || "");

    try {
      return new URL(input, window.location.href).href;
    } catch {
      return input;
    }
  }

  function reportNetwork(payload) {
    window.postMessage(
      {
        source: "MB_INSPECTOR_INJECTED",
        payload
      },
      "*"
    );
  }

  function newRequestId(prefix) {
    reqCounter += 1;
    return `${prefix}-${Date.now()}-${reqCounter}`;
  }

  function truncateText(text) {
    const value = String(text || "");
    if (value.length <= MAX_BODY_CHARS) {
      return value;
    }

    return `${value.slice(0, MAX_BODY_CHARS)}\n... [truncated ${value.length - MAX_BODY_CHARS} chars]`;
  }

  function headersToObject(headers) {
    const out = {};
    if (!headers) return out;

    if (typeof headers.forEach === "function") {
      headers.forEach((value, key) => {
        out[String(key).toLowerCase()] = String(value);
      });
      return out;
    }

    if (Array.isArray(headers)) {
      for (const [key, value] of headers) {
        out[String(key).toLowerCase()] = String(value);
      }
      return out;
    }

    if (typeof headers === "object") {
      for (const key of Object.keys(headers)) {
        out[String(key).toLowerCase()] = String(headers[key]);
      }
    }

    return out;
  }

  function normalizeRequestBody(body) {
    if (body == null) return "";

    if (typeof body === "string") {
      return truncateText(body);
    }

    if (body instanceof URLSearchParams) {
      return truncateText(body.toString());
    }

    if (body instanceof FormData) {
      const parts = [];
      for (const [key, value] of body.entries()) {
        if (typeof value === "string") {
          parts.push(`${key}=${value}`);
        } else {
          parts.push(`${key}=[binary:${value.type || "file"}]`);
        }
      }
      return truncateText(parts.join("&"));
    }

    if (body instanceof Blob) {
      return `[blob:${body.type || "application/octet-stream"}; ${body.size} bytes]`;
    }

    if (body instanceof ArrayBuffer) {
      return `[arraybuffer:${body.byteLength} bytes]`;
    }

    return truncateText(String(body));
  }

  async function readFetchResponseBody(response) {
    try {
      const contentType = String(response.headers.get("content-type") || "").toLowerCase();
      if (
        contentType.includes("application/octet-stream") ||
        contentType.includes("image/") ||
        contentType.includes("video/") ||
        contentType.includes("audio/")
      ) {
        return `[binary response omitted: ${contentType || "unknown"}]`;
      }

      const text = await response.clone().text();
      return truncateText(text);
    } catch {
      return "[response body unavailable]";
    }
  }

  function parseXhrHeaders(rawHeaders) {
    const out = {};
    const lines = String(rawHeaders || "").split(/\r?\n/);

    for (const line of lines) {
      const idx = line.indexOf(":");
      if (idx <= 0) continue;
      const key = line.slice(0, idx).trim().toLowerCase();
      const value = line.slice(idx + 1).trim();
      if (key) out[key] = value;
    }

    return out;
  }

  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = async function (...args) {
      const req = args[0];
      const init = args[1] || {};
      const requestId = newRequestId("fetch");
      const startedAt = Date.now();
      const method = (init.method || (req && req.method) || "GET").toUpperCase();
      const url = req && req.url ? req.url : req;
      const requestHeaders = headersToObject(init.headers || (req && req.headers));
      const requestBody = normalizeRequestBody(init.body || (req && req.body));

      reportNetwork({
        stage: "request",
        requestId,
        transport: "fetch",
        resourceType: "fetch",
        method,
        url: toAbsoluteUrl(url),
        requestHeaders,
        requestBody,
        startedAt
      });

      try {
        const response = await originalFetch.apply(this, args);
        const responseHeaders = headersToObject(response.headers);
        const responseBody = await readFetchResponseBody(response);
        const finishedAt = Date.now();

        reportNetwork({
          stage: "final",
          requestId,
          transport: "fetch",
          resourceType: "fetch",
          method,
          url: toAbsoluteUrl(url),
          status: response.status,
          statusText: response.statusText || "",
          requestHeaders,
          responseHeaders,
          requestBody,
          responseBody,
          startedAt,
          finishedAt,
          durationMs: Math.max(0, finishedAt - startedAt)
        });

        return response;
      } catch (error) {
        const finishedAt = Date.now();
        reportNetwork({
          stage: "final",
          requestId,
          transport: "fetch",
          resourceType: "fetch",
          method,
          url: toAbsoluteUrl(url),
          status: 0,
          error: String(error && error.message ? error.message : error || "fetch failed"),
          requestHeaders,
          requestBody,
          startedAt,
          finishedAt,
          durationMs: Math.max(0, finishedAt - startedAt)
        });

        throw error;
      }
    };
  }

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  const originalSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;

  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    this.__mbInspectorRequestHeaders = this.__mbInspectorRequestHeaders || {};
    this.__mbInspectorRequestHeaders[String(name).toLowerCase()] = String(value);
    return originalSetRequestHeader.apply(this, arguments);
  };

  XMLHttpRequest.prototype.open = function (method, url) {
    this.__mbInspectorRequestId = newRequestId("xhr");
    this.__mbInspectorMethod = (method || "GET").toUpperCase();
    this.__mbInspectorUrl = toAbsoluteUrl(url);
    this.__mbInspectorStartedAt = Date.now();
    this.__mbInspectorRequestHeaders = this.__mbInspectorRequestHeaders || {};

    this.addEventListener("loadend", () => {
      const rawBody =
        this.responseType === "" || this.responseType === "text"
          ? this.responseText
          : `[xhr responseType=${this.responseType || "unknown"}]`;

      reportNetwork({
        stage: "final",
        requestId: this.__mbInspectorRequestId,
        transport: "xhr",
        resourceType: "xhr",
        method: this.__mbInspectorMethod || "GET",
        url: this.__mbInspectorUrl || "",
        status: this.status,
        statusText: this.statusText || "",
        requestHeaders: this.__mbInspectorRequestHeaders || {},
        responseHeaders: parseXhrHeaders(this.getAllResponseHeaders()),
        requestBody: this.__mbInspectorRequestBody || "",
        responseBody: truncateText(rawBody || ""),
        startedAt: this.__mbInspectorStartedAt || Date.now(),
        finishedAt: Date.now(),
        durationMs: Math.max(0, Date.now() - (this.__mbInspectorStartedAt || Date.now()))
      });
    });

    return originalOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function (body) {
    this.__mbInspectorRequestBody = normalizeRequestBody(body);

    reportNetwork({
      stage: "request",
      requestId: this.__mbInspectorRequestId,
      transport: "xhr",
      resourceType: "xhr",
      method: this.__mbInspectorMethod || "GET",
      url: this.__mbInspectorUrl || "",
      requestHeaders: this.__mbInspectorRequestHeaders || {},
      requestBody: this.__mbInspectorRequestBody || "",
      startedAt: this.__mbInspectorStartedAt || Date.now()
    });

    return originalSend.apply(this, arguments);
  };
})();
