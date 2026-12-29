async function refreshConversation() {
  const url = location.href;
  const oldPanel = document.getElementById("thread-sync-preview");
  oldPanel?.dispatchEvent(new Event("thread-sync-dispose"));
  oldPanel?.remove();
  if (document.getElementById("thread-sync-progress")) return;
  const notice = document.createElement("div");
  notice.id = "thread-sync-progress";
  notice.setAttribute("role", "status");
  notice.style.cssText = [
    "position:fixed", "top:64px", "left:50%", "transform:translateX(-50%)",
    "z-index:2147483647", "pointer-events:none", "background:#163d37", "color:white",
    "padding:10px 16px", "border-radius:14px", "box-shadow:0 4px 18px #0002",
    "font:14px/1.5 system-ui,sans-serif", "max-width:80vw", "width:max-content"
  ].join(";");
  document.body.append(notice);
  function show(message) {
    notice.textContent = message;
    setTimeout(() => notice.remove(), 4000);
  }
  function visible(el) {
    if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    return el.checkVisibility
      ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      : getComputedStyle(el).visibility === "visible";
  }
  const find = selector => [...document.querySelectorAll(selector)].find(visible);
  const editor = () => find('main .ProseMirror[contenteditable="true"], #prompt-textarea, main form textarea, main form [contenteditable="true"]');
  const draftText = el => (el?.value ?? el?.innerText ?? "").replace(/\r\n/g, "\n");
  const busy = () => find('button[data-testid="stop-button"], button#stop-button');
  const messages = () => {
    const turns = document.querySelectorAll("main [data-turn-key]");
    return [...(turns.length ? turns : document.querySelectorAll("main [data-message-id]"))];
  };
  const key = row => row.dataset.turnKey || row.dataset.messageId;
  function ids(row) {
    const all = new Set([key(row)]);
    for (const el of row.querySelectorAll("[data-message-id], [data-chatgpt-selection-message-id], [data-dil-message-id]")) {
      for (const name of ["data-message-id","data-chatgpt-selection-message-id","data-dil-message-id"]) {
        if (el.hasAttribute(name)) all.add(el.getAttribute(name));
      }
    }
    return all;
  }
  function response(entry) {
    const data = entry.state.data;
    return data.conversation ?? data.data ?? data;
  }
  // Follow parents on the active branch. A hidden tool event can follow the
  // final assistant turn. An unanswered prompt must not match the prior reply.
  function latest(tree) {
    let node = tree.mapping[tree.current_node];
    const seen = new Set();
    while (node && !seen.has(node)) {
      seen.add(node);
      const msg = node.message;
      if (msg && !msg.metadata?.is_visually_hidden_from_conversation) {
        if (msg.author?.role === "user") return;
        if (msg.author?.role === "assistant" && (!msg.recipient || msg.recipient === "all")
            && (!msg.channel || msg.channel === "final")) {
          if (msg.status === "in_progress" || msg.end_turn === false) return;
          return msg.id;
        }
      }
      node = tree.mapping[node.parent];
    }
  }
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  function scrollBox(row) {
    for (let el = row.parentElement; el; el = el.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
    }
    return document.scrollingElement;
  }

  if (!/^\/c\/[\w-]+\/?$/.test(location.pathname)) return show("请打开普通的已有会话");
  if (navigator.onLine === false) return show("浏览器处于离线状态，请联网后再试");
  if (find('dialog:modal, [aria-modal="true"][role="dialog"], [aria-modal="true"][role="alertdialog"]')) {
    return show("请先关闭当前弹窗");
  }
  if (busy()) return show("正在生成回复，完成后再试");
  const input = editor();
  if (!input) return show("未识别到输入框，已保留当前页面");
  const form = input.closest("form");
  if (form?.querySelector('[data-testid*="attachment"], [data-testid*="remove-file"], [aria-label*="移除附件"], [aria-label*="Remove file"]') ||
      [...(form?.querySelectorAll("input[type=file]") || [])].some(el => el.files.length) ||
      input.querySelector("img, video, [contenteditable=false]")) {
    return show("输入框含有附件或特殊内容，请处理后再试");
  }
  const rows = messages();
  const tail = rows.at(-1);
  if (!tail || !key(tail)) return show("未找到会话消息，请等加载完成后再试");
  const originalIds = ids(tail);
  const box = scrollBox(tail);
  const originTop = el => el === document.scrollingElement ? 0 : el.getBoundingClientRect().top;
  // Record every visible turn. The first may disappear when the virtual
  // list discards older rows, but another turn can still anchor the viewport.
  const anchors = [];
  const top = originTop(box);
  for (const row of rows) {
    const rect = row.getBoundingClientRect();
    if (rect.bottom > top && rect.top < top + box.clientHeight) {
      anchors.push({key:key(row), ids:ids(row), offset:rect.top-top});
    }
  }
  const atEnd = box.scrollHeight - box.clientHeight - box.scrollTop < 60;
  const oldTop = box.scrollTop;
  const selected = () => document.querySelector("nav a[aria-current=page]");
  const side = selected() && scrollBox(selected());
  const sideTop = side?.scrollTop;
  const draft = draftText(input);
  const events = new AbortController();
  const options = { capture: true, passive: true, signal: events.signal };
  let moved = false;
  let interrupted = false;
  const gesture = e => {
    moved = true;
    if (e.target.closest?.("a[href],nav") || e.type === "keydown" && e.key === "Enter") interrupted = true;
  };
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    window.addEventListener(type, gesture, options);
  }
  for (const type of ["beforeinput", "compositionstart", "submit", "popstate", "pagehide"]) {
    window.addEventListener(type, () => { interrupted = true; }, options);
  }

  async function restorePosition() {
    // Variable-height replies can shift the scroll spacer after rendering.
    const until = performance.now() + 3200;
    let aligned = 0;
    let previous;
    let sought = false;
    while (!moved && !interrupted && location.href === url && performance.now() < until) {
      const list = messages();
      const nav = selected();
      if (nav && side) scrollBox(nav).scrollTop = sideTop;
      if (list.length) {
        const scroller = scrollBox(list.at(-1));
        let wanted;
        if (atEnd) {
          wanted = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        } else {
          for (const saved of anchors) {
            const row = list.find(item => key(item) === saved.key ||
              [...ids(item)].some(value => value && saved.ids.has(value)));
            if (!row) continue;
            wanted = scroller.scrollTop + row.getBoundingClientRect().top - originTop(scroller) - saved.offset;
            break;
          }
        }
        if (wanted === undefined) {
          // Trigger lazy history loading at the top if the requested turn
          // has not been mounted after the native message jump.
          if (!sought || scroller.scrollHeight !== previous) scroller.scrollTop = oldTop;
          else if (scroller.scrollTop > 0) scroller.scrollTop = Math.max(0, scroller.scrollTop - scroller.clientHeight);
          sought = true;
          aligned = 0;
        } else if (Math.abs(scroller.scrollTop - wanted) > 1) {
          scroller.scrollTop = wanted;
          aligned = 0;
        } else if (++aligned >= 5) {
          return true;
        }
        previous = scroller.scrollHeight;
      }
      await pause(90);
    }
    if (!moved && !interrupted && location.href === url && !atEnd && box.isConnected) {
      box.scrollTop = oldTop;
    }
    return moved;
  }

  // Use only a cache entry that already contains this conversation tree.
  function conversationCache(element, id) {
    const prop = Object.keys(element).find(k => k.startsWith("__reactFiber$"));
    if (!prop) return;
    for (let node = element[prop]; node; node = node.return) {
      const client = node.memoizedProps?.value;
      if (typeof client?.getQueryCache !== "function" || typeof client.refetchQueries !== "function") continue;
      const entries = client.getQueryCache().findAll({
        predicate: item => {
          const data = item.state?.data;
          const record = data?.conversation ?? data?.data ?? data;
          return (record?.conversation_id === id || record?.id === id) &&
            record.mapping && record.current_node && record.mapping[record.current_node];
        }
      });
      if (entries.length === 1) return { client, entry: entries[0] };
    }
  }
  const id = location.pathname.split("/").filter(Boolean).at(-1);
  const original = new URL(url);
  const opts = {replace: true, preventScrollReset: true};
  const path = u => u.pathname + u.search + u.hash;
  let dest, router, timeout;
  async function restoreAddress() {
    // Never take the user back if they switched threads during the request.
    if (dest && location.href === dest.href && router.state.location.pathname === original.pathname &&
        router.state.navigation?.state === "idle") {
      await router.navigate(path(original), opts);
    }
  }
  try {
    const target = conversationCache(tail, id);
    if (!target) return show("当前网页缺少会话查询，已保留原页");
    const { client, entry } = target;
    if (entry.state.fetchStatus !== "idle") return show("当前会话正在更新，请稍后再试");
    const before = entry.state.dataUpdateCount;
    notice.textContent = "正在核对当前会话…";
    const request = client.refetchQueries({predicate: item => item === entry},
      {cancelRefetch:false, throwOnError:true});
    const deadline = new Promise(resolve => {
      timeout = setTimeout(() => resolve("timeout"), 15000);
    });
    const result = await Promise.race([request, deadline]);
    clearTimeout(timeout);
    if (location.href !== url || interrupted) return notice.remove();
    if (result === "timeout") return show("会话查询超时，请稍后再试");
    if (entry.state.dataUpdateCount === before) return show("会话查询未完成，未确认更新");
    const tree = response(entry);
    if ((tree?.conversation_id ?? tree?.id) !== id || !tree.mapping?.[tree.current_node]) {
      return show("无法确认数据属于当前会话");
    }
    const head = tree.current_node;
    const latestId = latest(tree);
    if (!latestId) return show("当前分支暂无可确认的完整回复，稍后再试");
    const matches = row => row && ids(row).has(latestId);
    if (originalIds.has(latestId) && matches(messages().at(-1))) {
      if (draftText(editor()) !== draft) return show("输入框有变化，请先检查草稿");
      return show("当前会话已核对，末条回复一致");
    }
    if (draftText(editor()) !== draft || busy()) return show("页面有变化，已停止本次更新");

    // Keep the actual route mounted until the native thread has selected
    // this message. Immediately undoing the URL change leaves stale state.
    if (!matches(messages().at(-1))) {
      router = window.__reactRouterDataRouter || window.__remixRouter;
      if (!router?.navigate || router.state.location.pathname !== location.pathname ||
          router.state.navigation?.state !== "idle") return show("页面忙或无法定位消息，未确认更新");
      dest = new URL(url);
      dest.searchParams.set("messageId", latestId);
      if (dest.href === url) return show("已定位此消息，未能核对原生列表");
      notice.textContent = "正在定位最新回复…";
      await router.navigate(path(dest), opts);
      const limit = performance.now() + 4300;
      while (!interrupted && location.href === dest.href && performance.now() < limit) {
        if (matches(messages().at(-1))) break;
        await pause(100);
      }
      await restoreAddress();
    }
    if (location.href !== url || interrupted) return notice.remove();
    notice.textContent = "正在核对原生消息和草稿…";
    const end = performance.now() + 5300;
    let stableSince;
    let verified = false;
    while (performance.now() < end) {
      await pause(100);
      if (location.href !== url || interrupted) return notice.remove();
      const list = messages();
      const current = editor();
      const last = list.at(-1);
      const ok = current && matches(last) && draftText(current) === draft && !busy() &&
        last.querySelector("[data-response-body], [data-message-author-role=assistant]")?.textContent.trim();
      if (ok) {
        stableSince ??= performance.now();
        if (performance.now() - stableSince >= 600) {
          verified = true;
          break;
        }
      } else {
        stableSince = undefined;
      }
    }
    // Reposition after checking the native tail. A virtualized list can
    // unmount it as soon as the previous reading position is restored.
    const restored = await restorePosition();
    if (location.href !== url || interrupted) return notice.remove();
    if (draftText(editor()) !== draft) return show("草稿出现变化，请核对后再操作");
    if (!verified || response(entry).current_node !== head) return show("未核对到原生最新回复，请暂缓续聊");
    if (!restored) return show("原生回复已更新，未找到原阅读位置");
    return show("已同步到最新原生回复，可继续提问");
  } catch {
    show("会话同步失败，未确认最新分支");
  } finally {
    clearTimeout(timeout);
    events.abort();
    if (dest && location.href === dest.href) {
      try { await restoreAddress(); } catch { show("未能恢复原会话地址"); }
    }
  }
}

chrome.action.onClicked.addListener(async tab => {
  if (!tab.url?.startsWith("https://chatgpt.com/") || tab.status === "loading") return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: refreshConversation
    });
  } catch (error) {
    console.warn("会话检查无法运行", error.message);
  }
});
