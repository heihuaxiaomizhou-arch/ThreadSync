(() => {
  "use strict";
  if (location.origin !== "https://chatgpt.com") return;
  const panelOrigin = chrome.runtime.getURL("/").replace(/\/+$/, "");
  window.addEventListener("message", e => {
    if (e.origin !== panelOrigin || e.source !== window.parent || e.data?.type !== "thread-sync-trigger") return;
    try { e.source.postMessage({ type: "thread-sync-ack", id: e.data.id }, e.origin); } catch {}
    document.dispatchEvent(new CustomEvent("thread-sync-panel-refresh"));
  });
})();
