(() => {
async function refreshConversation(fromPanel = false, report) {
  const url = location.href;
  if (!url.startsWith("https://chatgpt.com/") || (document.hidden && !fromPanel)) return;
  const prev = document.getElementById("thread-sync-progress");
  if (prev?.getAttribute("aria-busy") === "true" && Number(prev.getAttribute("data-until")) > Date.now()) {
    report?.("已有检查在进行，请稍后再试");
    return "核对中…";
  }
  prev?.remove();

  const notice = document.createElement("div");
  notice.id = "thread-sync-progress";
  for (const [k, v] of [["role", "status"], ["aria-busy", "true"], ["data-until", Date.now() + 35000]]) notice.setAttribute(k, String(v));
  notice.style.cssText = `position:fixed;top:${fromPanel ? 104 : 64}px;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;background:#163d37;color:#fff;padding:10px 16px;border-radius:14px;box-shadow:0 4px 18px #0002;font:14px/1.5 system-ui,sans-serif;max-width:80vw;width:max-content;text-align:center`;
  document.body.append(notice);

  const progress = msg => { notice.textContent = msg; report?.(msg); };
  const show = (msg, label = "请看提示") => {
    notice.textContent = msg;
    report?.(msg, label);
    notice.setAttribute("aria-busy", "false");
    setTimeout(() => notice.remove(), 4000);
    return label;
  };
  const visible = el => {
    if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const r = el.getBoundingClientRect();
    return !!(r.width && r.height) && (el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : getComputedStyle(el).visibility === "visible");
  };
  const find = sel => [...document.querySelectorAll(sel)].find(visible);
  const editor = () => find('main .ProseMirror[contenteditable="true"], #prompt-textarea, main form textarea, main form [contenteditable="true"]');
  const draftText = el => (el?.value ?? el?.innerText ?? "").replace(/\r\n/g, "\n");
  const busy = () => find('button[data-testid="stop-button"], button#stop-button');
  const messages = () => { const t = document.querySelectorAll("main [data-turn-key]"); return [...(t.length ? t : document.querySelectorAll("main [data-message-id]"))]; };
  const key = row => row.dataset.turnKey || row.dataset.messageId;
  const idAttrs = ["data-message-id", "data-chatgpt-selection-message-id", "data-dil-message-id"];
  const ids = row => {
    const all = new Set([key(row)]);
    for (const el of row.querySelectorAll(idAttrs.map(a => `[${a}]`).join(","))) for (const a of idAttrs) if (el.hasAttribute(a)) all.add(el.getAttribute(a));
    return all;
  };
  const recordOf = d => d?.conversation ?? d?.data ?? d;
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const scrollBox = row => {
    for (let el = row.parentElement; el; el = el.parentElement) if (/auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
    return document.scrollingElement;
  };
  const originTop = el => el === document.scrollingElement ? 0 : el.getBoundingClientRect().top;
  const latest = tree => {
    for (let node = tree.mapping[tree.current_node], seen = new Set(); node && !seen.has(node); node = tree.mapping[node.parent]) {
      seen.add(node);
      const m = node.message;
      if (!m || m.metadata?.is_visually_hidden_from_conversation) continue;
      if (m.author?.role === "user") return;
      if (m.author?.role === "assistant" && (!m.recipient || m.recipient === "all") && (!m.channel || m.channel === "final")) {
        return m.status === "in_progress" || m.end_turn === false ? undefined : m.id;
      }
    }
  };

  if (!/^\/c\/[\w-]+\/?$/.test(location.pathname)) {
    return location.pathname === "/"
      ? show(fromPanel ? "请从聊天记录选一条已有对话，再点绿色「轻刷新」" : "请先打开一条已有对话，再点击轻刷新", "先选会话")
      : show("此页面暂不支持轻刷新，请打开普通的已有会话", "请选会话");
  }
  if (navigator.onLine === false) return show("浏览器处于离线状态，请联网后再试");
  if (find('dialog:modal, [aria-modal="true"][role="dialog"], [aria-modal="true"][role="alertdialog"]')) return show("请先关闭当前弹窗");
  if (busy()) return show("正在生成回复，完成后再试");
  const input = editor();
  if (!input) return show("未识别到输入框，已保留当前页面");
  const form = input.closest("form");
  if (form?.querySelector('[data-testid*="attachment"], [data-testid*="remove-file"], [aria-label*="移除附件"], [aria-label*="Remove file"]') ||
      [...(form?.querySelectorAll("input[type=file]") || [])].some(el => el.files.length) ||
      input.querySelector("img, video, [contenteditable=false]")) return show("输入框含有附件或特殊内容，请处理后再试");
  const rows = messages(), tail = rows.at(-1);
  if (!tail || !key(tail)) return show("未找到会话消息，请等加载完成后再试");

  const originalIds = ids(tail), box = scrollBox(tail), top = originTop(box);
  const anchors = rows.flatMap(r => { const b = r.getBoundingClientRect(); return b.bottom > top && b.top < top + box.clientHeight ? [{ key: key(r), ids: ids(r), offset: b.top - top }] : []; });
  const atEnd = box.scrollHeight - box.clientHeight - box.scrollTop < 60, oldTop = box.scrollTop;
  const selected = () => document.querySelector("nav a[aria-current=page]");
  const side = selected() && scrollBox(selected()), sideTop = side?.scrollTop, draft = draftText(input);
  const events = new AbortController(), evOpts = { capture: true, passive: true, signal: events.signal };
  let moved = false, interrupted = false;
  const onGesture = e => {
    if (e.target?.closest?.("#thread-sync-action")) return;
    moved = true;
    if (e.target.closest?.("a[href],nav") || (e.type === "keydown" && e.key === "Enter")) interrupted = true;
  };
  for (const t of ["wheel", "touchstart", "pointerdown", "keydown"]) window.addEventListener(t, onGesture, evOpts);
  for (const t of ["beforeinput", "compositionstart", "submit", "popstate", "pagehide"]) window.addEventListener(t, () => { interrupted = true; }, evOpts);

  async function restorePosition() {
    let aligned = 0, prevH, sought = false;
    for (const until = performance.now() + 3200; !moved && !interrupted && location.href === url && performance.now() < until; await pause(90)) {
      const list = messages(), nav = selected();
      if (nav && side) scrollBox(nav).scrollTop = sideTop;
      if (!list.length) continue;
      const sc = scrollBox(list.at(-1));
      let wanted = atEnd ? Math.max(0, sc.scrollHeight - sc.clientHeight) : undefined;
      if (wanted === undefined) {
        for (const s of anchors) {
          const row = list.find(it => key(it) === s.key || [...ids(it)].some(v => v && s.ids.has(v)));
          if (row) { wanted = sc.scrollTop + row.getBoundingClientRect().top - originTop(sc) - s.offset; break; }
        }
      }
      if (wanted === undefined) { sc.scrollTop = (!sought || sc.scrollHeight !== prevH) ? oldTop : Math.max(0, sc.scrollTop - sc.clientHeight); sought = true; aligned = 0; }
      else if (Math.abs(sc.scrollTop - wanted) > 1) { sc.scrollTop = wanted; aligned = 0; }
      else if (++aligned >= 5) return true;
      prevH = sc.scrollHeight;
    }
    if (!moved && !interrupted && location.href === url && !atEnd && box.isConnected) box.scrollTop = oldTop;
    return moved;
  }

  function findCache(el, id) {
    const prop = Object.keys(el).find(k => k.startsWith("__reactFiber$"));
    for (let node = prop && el[prop]; node; node = node.return) {
      const client = node.memoizedProps?.value;
      if (typeof client?.getQueryCache !== "function" || typeof client.refetchQueries !== "function") continue;
      const hit = client.getQueryCache().findAll({ predicate: it => { const r = recordOf(it.state?.data); return (r?.conversation_id === id || r?.id === id) && r.mapping?.[r.current_node]; } });
      if (hit.length === 1) return { client, entry: hit[0] };
    }
  }

  const id = location.pathname.split("/").filter(Boolean).at(-1), original = new URL(url);
  const navOpts = { replace: true, preventScrollReset: true }, pathOf = u => u.pathname + u.search + u.hash;
  let dest, router, timeout;
  const restoreAddress = async () => {
    if (dest && location.href === dest.href && router.state.location.pathname === original.pathname && router.state.navigation?.state === "idle") await router.navigate(pathOf(original), navOpts);
  };

  try {
    const { client, entry } = findCache(tail, id) || {};
    if (!entry) return show("当前网页缺少会话查询，已保留原页");
    if (entry.state.fetchStatus !== "idle") return show("当前会话正在更新，请稍后再试");
    const before = entry.state.dataUpdateCount;
    progress("正在核对当前会话…");
    const res = await Promise.race([
      client.refetchQueries({ predicate: it => it === entry }, { cancelRefetch: false, throwOnError: true }),
      new Promise(r => { timeout = setTimeout(() => r("timeout"), 15000); })
    ]);
    clearTimeout(timeout);
    if (location.href !== url || interrupted) return notice.remove();
    if (res === "timeout") return show("会话查询超时，请稍后再试");
    if (entry.state.dataUpdateCount === before) return show("会话查询未完成，未确认更新");
    const tree = recordOf(entry.state.data);
    if ((tree?.conversation_id ?? tree?.id) !== id || !tree.mapping?.[tree.current_node]) return show("无法确认数据属于当前会话");
    const head = tree.current_node, latestId = latest(tree);
    if (!latestId) return show("当前分支暂无可确认的完整回复，稍后再试");
    const matches = row => row && ids(row).has(latestId);
    if (originalIds.has(latestId) && matches(messages().at(-1))) {
      return draftText(editor()) !== draft ? show("输入框有变化，请先检查草稿") : show("当前会话已核对，末条回复一致", "已是最新");
    }
    if (draftText(editor()) !== draft || busy()) return show("页面有变化，已停止本次更新");

    if (!matches(messages().at(-1))) {
      router = window.__reactRouterDataRouter || window.__remixRouter;
      if (!router?.navigate || router.state.location.pathname !== location.pathname || router.state.navigation?.state !== "idle") return show("页面忙或无法定位消息，未确认更新");
      dest = new URL(url);
      dest.searchParams.set("messageId", latestId);
      if (dest.href === url) return show("已定位此消息，未能核对原生列表");
      progress("正在定位最新回复…");
      await router.navigate(pathOf(dest), navOpts);
      for (const limit = performance.now() + 4300; !interrupted && location.href === dest.href && performance.now() < limit; await pause(100)) if (matches(messages().at(-1))) break;
      await restoreAddress();
    }
    if (location.href !== url || interrupted) return notice.remove();
    progress("正在核对原生消息和草稿…");
    let stableSince, verified = false;
    for (const end = performance.now() + 5300; performance.now() < end;) {
      await pause(100);
      if (location.href !== url || interrupted) return notice.remove();
      const cur = editor(), last = messages().at(-1);
      const ok = cur && matches(last) && draftText(cur) === draft && !busy() && last.querySelector("[data-response-body], [data-message-author-role=assistant]")?.textContent.trim();
      if (ok) { stableSince ??= performance.now(); if (performance.now() - stableSince >= 600) { verified = true; break; } }
      else stableSince = undefined;
    }
    const restored = await restorePosition();
    if (location.href !== url || interrupted) return notice.remove();
    if (draftText(editor()) !== draft) return show("草稿出现变化，请核对后再操作");
    if (!verified || recordOf(entry.state.data).current_node !== head) return show("未核对到原生最新回复，请暂缓续聊");
    return restored ? show("已同步到最新原生回复，可继续提问", "已同步") : show("原生回复已更新，未找到原阅读位置");
  } catch {
    show("会话同步失败，未确认最新分支");
  } finally {
    clearTimeout(timeout);
    events.abort();
    if (dest && location.href === dest.href) try { await restoreAddress(); } catch { show("未能恢复原会话地址"); }
  }
}

function installPanelButton() {
  if (location.origin !== "https://chatgpt.com") return;
  if (!document.body) return document.addEventListener?.("DOMContentLoaded", installPanelButton, { once: true });
  const media = window.matchMedia?.("(max-width: 760px), (display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)");
  const shouldShow = () => window.top !== window || !!media?.matches;
  const button = document.createElement("button");
  button.type = "button";
  button.id = "thread-sync-action";
  button.setAttribute("aria-label", "轻刷新当前会话");
  button.style.cssText = "position:fixed;right:12px;top:60px;z-index:2147483646;padding:6px 12px;background:#087967;color:#fff;border:1px solid #ffffff55;font:600 13px/1.5 system-ui,sans-serif;cursor:pointer;border-radius:18px;box-shadow:0 2px 6px #0002;width:max-content";
  let reset;

  const setText = (text, title, wrap = false) => {
    button.textContent = text;
    button.title = title;
    button.style.maxWidth = wrap ? "min(82vw, 340px)" : "";
    button.style.whiteSpace = wrap ? "normal" : "";
  };
  const ready = () => location.pathname === "/" ? setText("先选会话", "从聊天记录选择已有会话，再点击轻刷新") : setText("轻刷新", "核对当前 ChatGPT 会话的最新回复");
  const update = () => !shouldShow() ? button.remove() : (!button.isConnected && !document.getElementById(button.id) && document.body && document.body.append(button));
  const onRoute = () => { update(); if (!button.disabled) { clearTimeout(reset); ready(); } };

  async function checkPanel() {
    if (button.disabled || !button.isConnected) return;
    clearTimeout(reset);
    button.disabled = true;
    button.textContent = "核对中…";
    const report = (msg, label) => label && label !== "请看提示" ? setText(label, msg) : setText(msg, msg, true);
    try { if (!await refreshConversation(true, report)) report("本次检查已停止"); }
    catch { report("侧栏检查失败，请稍后再试"); }
    finally { button.disabled = false; reset = setTimeout(ready, 4000); }
  }

  button.addEventListener("click", e => { if (e.isTrusted) return checkPanel(); }, true);
  if (window.top === window) media?.addEventListener?.("change", update);
  if (typeof MutationObserver === "function") new MutationObserver(update).observe(document.body, { childList: true });
  window.navigation?.addEventListener("currententrychange", onRoute);
  window.addEventListener?.("popstate", onRoute);
  document.addEventListener?.("thread-sync-panel-refresh", () => { update(); button.isConnected ? checkPanel() : refreshConversation(true); });
  ready();
  update();
}

if (typeof document !== "undefined") { installPanelButton(); return; }

const ensureSidePanelRule = () => chrome.runtime?.id && chrome.declarativeNetRequest?.updateSessionRules?.({
  removeRuleIds: [1],
  addRules: [{
    id: 1, priority: 1,
    action: { type: "modifyHeaders", responseHeaders: ["x-frame-options", "frame-options", "content-security-policy"].map(header => ({ header, operation: "remove" })) },
    condition: { initiatorDomains: [chrome.runtime.id, "chatgpt.com"], requestDomains: ["chatgpt.com"], resourceTypes: ["sub_frame"] }
  }]
}).catch?.(() => {});
const ensureMenu = () => chrome.contextMenus?.removeAll?.(() => chrome.contextMenus.create({ id: "open-chatgpt-sidepanel", title: "打开 ChatGPT 侧边栏", contexts: ["action"] }, () => { void chrome.runtime?.lastError; }));

chrome.runtime?.onInstalled?.addListener(() => { ensureSidePanelRule(); ensureMenu(); });
chrome.runtime?.onStartup?.addListener(ensureSidePanelRule);
chrome.contextMenus?.onClicked?.addListener((info, tab) => {
  if (info.menuItemId === "open-chatgpt-sidepanel" && Number.isInteger(tab?.windowId)) chrome.sidePanel?.open?.({ windowId: tab.windowId }).catch?.(() => {});
});
ensureSidePanelRule();

const probeFrame = () => location.origin === "https://chatgpt.com" && !document.hidden && /^\/c\/[\w-]+\/?$/.test(location.pathname);
const hints = new Map();
async function hint(tabId, label) {
  clearTimeout(hints.get(tabId));
  hints.delete(tabId);
  await chrome.action.setBadgeText({ tabId, text: label });
  if (label) hints.set(tabId, setTimeout(() => { hints.delete(tabId); chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {}); }, 4000));
}

chrome.action.onClicked.addListener(async tab => {
  const tabId = tab.id;
  if (!Number.isInteger(tabId) || tabId < 0) return;
  const direct = /^https:\/\/chatgpt\.com(?:\/|$)/.test(tab.url || "");
  if (!direct && Number.isInteger(tab.windowId) && chrome.sidePanel?.open) {
    const opening = chrome.sidePanel.open({ windowId: tab.windowId }).catch?.(() => {});
    await hint(tabId, "");
    if (!(await chrome.runtime?.sendMessage?.({ type: "thread-sync-sidepanel-trigger", windowId: tab.windowId }).catch?.(() => null))?.ok) await opening;
    return;
  }
  try {
    await hint(tabId, "");
    if (direct && tab.status === "loading") return await hint(tabId, "…");
    let target = { tabId };
    if (!direct) {
      const hits = (await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: probeFrame })).filter(f => f.result === true);
      if (hits.length !== 1) return await hint(tabId, "侧栏");
      target.frameIds = [hits[0].frameId];
    }
    if (!(await chrome.scripting.executeScript({ target, world: "MAIN", func: refreshConversation })).length) await hint(tabId, "侧栏");
  } catch {
    await hint(tabId, "侧栏").catch(() => {});
  }
});
})();
