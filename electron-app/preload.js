const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("bridgeApi", {
  getEvents: () => ipcRenderer.invoke("events:get"),
  clearEvents: () => ipcRenderer.invoke("events:clear"),
  sendHttp: (payload) => ipcRenderer.invoke("http:send", payload),
  onEventsUpdated: (cb) => {
    const listener = (_event, events) => cb(events);
    ipcRenderer.on("events-updated", listener);
    return () => ipcRenderer.removeListener("events-updated", listener);
  }
});
