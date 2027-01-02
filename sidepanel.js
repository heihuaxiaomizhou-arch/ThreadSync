(() => {
  "use strict";
  const CHATGPT = "https://chatgpt.com";
  const frame = document.getElementById("chatgpt-frame");
  const toast = document.getElementById("panel-toast");
  let winId, toastTimer, ackTimer, ackId = 0;

  const showToast = msg => {
    clearTimeout(toastTimer);
    toast.textContent = msg;
    toast.style.display = "block";
    toastTimer = setTimeout(() => { toast.style.display = "none"; }, 4000);
  };

  window.addEventListener("message", e => {
    if (e.origin === CHATGPT && e.source === frame.contentWindow && e.data?.type === "thread-sync-ack" && e.data.id === ackId) clearTimeout(ackTimer);
  });

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || msg?.type !== "thread-sync-sidepanel-trigger") return;
    if (Number.isInteger(msg.windowId) && Number.isInteger(winId) && msg.windowId !== winId) return;
    clearTimeout(ackTimer);
    const id = ++ackId;
    ackTimer = setTimeout(() => showToast("ChatGPT 侧边栏尚未就绪（若未登录请先在普通标签页登录 chatgpt.com）"), 600);
    try { frame.contentWindow.postMessage({ type: "thread-sync-trigger", id }, CHATGPT); }
    catch { clearTimeout(ackTimer); showToast("未能连接到侧边栏里的 ChatGPT 页面"); }
    reply({ ok: true });
  });

  chrome.windows?.getCurrent?.().then(w => { if (Number.isInteger(w?.id)) winId = w.id; }).catch(() => {});
})();
