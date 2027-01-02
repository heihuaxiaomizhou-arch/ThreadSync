const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const manifest = require(path.join(root, "manifest.json"));
const source = fs.readFileSync(path.join(root, "refresh.js"), "utf8");
const bridgeSource = fs.readFileSync(path.join(root, "bridge.js"), "utf8");
const sidepanelSource = fs.readFileSync(path.join(root, "sidepanel.js"), "utf8");
const origin = "https://chatgpt.com";

assert.equal(manifest.version, "0.9.0");
assert.deepEqual(manifest.host_permissions, [origin+"/*"]);
assert.deepEqual(manifest.permissions, ["scripting", "sidePanel", "declarativeNetRequestWithHostAccess", "contextMenus"]);
assert.equal(manifest.side_panel.default_path, "sidepanel.html");
assert.equal(manifest.content_scripts.length, 2);
assert.deepEqual(manifest.content_scripts[0].matches, [origin+"/*"]);
assert.equal(manifest.content_scripts[0].world, "MAIN");
assert.equal(manifest.content_scripts[0].all_frames, true);
assert.deepEqual(manifest.content_scripts[0].js, [manifest.background.service_worker]);
assert.deepEqual(manifest.content_scripts[1].matches, [origin+"/*"]);
assert.equal(manifest.content_scripts[1].world, "ISOLATED");
assert.equal(manifest.content_scripts[1].all_frames, true);
assert.deepEqual(manifest.content_scripts[1].js, ["bridge.js"]);

async function toolbar(url, frames, deny = false, opts = {}) {
  let action, badge, tooltip, calls = [], expire, onConnect, onInstalled, dnrRules, sidePanelOpens = [], runtimeMessages = [], menuItems = [];
  const chrome = {
    action: {
      onClicked:{addListener(fn){action = fn}},
      setTitle:async p => { tooltip = p.title; },
      setBadgeText:async p => { badge = p.text; }
    },
    scripting:{async executeScript(o) {
      assert.equal(o.target.tabId, 12);
      if (deny) throw Error("restricted");
      if (o.target.allFrames) {
        assert(!o.world || o.world === "ISOLATED");
        return frames.map(([frameId, href, hidden=false]) => ({
          frameId, result:vm.runInNewContext("("+o.func.toString()+")()",
            {location:new URL(href), document:{hidden}})
        }));
      }
      assert.equal(o.world, "MAIN");
      calls.push(o.target.frameIds?.[0] ?? 0);
      return [{frameId:calls.at(-1)}];
    }}
  };
  if (opts.withSidePanel) {
    chrome.runtime = {
      id: "ext-threadsync-id",
      onInstalled: { addListener(fn){ onInstalled = fn; } },
      onStartup: { addListener(){} },
      onConnect: { addListener(fn){ onConnect = fn; } },
      sendMessage: async msg => {
        runtimeMessages.push(msg);
        return opts.sendMessageReply ?? null;
      }
    };
    chrome.declarativeNetRequest = {
      updateSessionRules: async payload => { dnrRules = payload; }
    };
    chrome.contextMenus = {
      removeAll(cb){ menuItems = []; cb?.(); },
      create(item, cb){ menuItems.push(item); cb?.(); },
      onClicked: { addListener(){} }
    };
    chrome.sidePanel = {
      open: async arg => { sidePanelOpens.push(arg); }
    };
  }
  vm.runInNewContext(source,{chrome,setTimeout(fn){expire=fn},clearTimeout(){}});
  if (onInstalled) onInstalled();
  let portMessages = [];
  if (opts.connectWindowId && onConnect) {
    let onMsg, onDisc;
    const port = {
      name: "thread-sync-sidepanel",
      onMessage: { addListener(fn){ onMsg = fn; } },
      onDisconnect: { addListener(fn){ onDisc = fn; } },
      postMessage(msg){ portMessages.push(msg); }
    };
    onConnect(port);
    onMsg({ type: "hello", windowId: opts.connectWindowId });
  }
  await action({id:12, windowId: opts.windowId, url, status:"complete"});
  const clickedBadge = badge;
  if (expire) await expire();
  return {calls,badge:clickedBadge,tooltip,afterExpiry:badge,dnrRules,sidePanelOpens,runtimeMessages,portMessages,menuItems};
}

function panel(embedded, small, standalone = false) {
  const elements = new Map();
  let smallState = small, appState = standalone;
  const media = {
    get matches(){ return smallState || appState; },
    addEventListener(type,fn){ this.change = fn; }
  };
  const sizes = { set matches(v){ smallState = v; }, resize(){ media.change?.(); } };
  const app = { set matches(v){ appState = v; }, change(){ media.change?.(); } };
  const docEvents = new EventTarget();
  let observerCb;
  class MutationObserver {
    constructor(cb){ observerCb = cb; }
    observe(){}
  }
  const window = {
    matchMedia: q => {
      assert.match(q, /max-width:\s*760px/);
      assert.match(q, /display-mode:\s*standalone/);
      return media;
    },
    navigation:new EventTarget()
  };
  window.top = embedded ? {} : window;
  const document = {
    body:{append(node){elements.set(node.id,node);node.isConnected=true}},
    getElementById:id=>elements.get(id),
    addEventListener:(t,fn)=>docEvents.addEventListener(t,fn),
    dispatchEvent:e=>docEvents.dispatchEvent(e),
    createElement:()=>{
      const attrs = new Map();
      return {
        style:{},
        setAttribute(k,v){attrs.set(k,String(v))},
        getAttribute(k){return attrs.get(k) ?? null},
        addEventListener(type, fn){this[type]=fn},
        remove(){elements.delete(this.id);this.isConnected=false}
      };
    }
  };
  const env = {document, window, navigator:{onLine:true}, MutationObserver, CustomEvent, location:new URL(origin+"/"), setTimeout(){}, clearTimeout(){}};
  vm.runInNewContext(source,env);
  return {elements,sizes,app,env,triggerMutation:()=>observerCb?.()};
}

(async()=>{
  const chat=origin+"/c/demo";
  const foreign="https://example.org/";
  const pdf="file:///C:/Users/demo/book.pdf";
  const one=[[0,foreign],[6,chat],[7,chat,true],[8,"https://chatgpt.com.example.org/c/demo"]];

  // Fallback mode without sidePanel API
  assert.deepEqual((await toolbar(chat,one)).calls,[0]);
  assert.deepEqual((await toolbar(origin+"/",one)).calls,[0]);
  assert.deepEqual((await toolbar(undefined,one)).calls,[6]);
  assert.deepEqual((await toolbar(foreign,[...one,[9,chat]])).calls,[]);
  assert.equal((await toolbar(foreign,[])).badge,"侧栏");
  const denied = await toolbar(foreign,[],true);
  assert.deepEqual(denied.calls,[]);
  assert.equal(denied.badge,"侧栏");
  assert.equal(denied.afterExpiry,"");
  assert.equal(denied.tooltip,undefined);

  // Built-in Side Panel mode: toolbar click on a PDF tab when panel is open triggers it via sendMessage!
  const plain = v => JSON.parse(JSON.stringify(v));
  const openRes = await toolbar(pdf, [], true, { withSidePanel: true, windowId: 7, sendMessageReply: { ok: true } });
  assert.deepEqual(plain(openRes.sidePanelOpens), [{ windowId: 7 }]);
  assert.deepEqual(plain(openRes.runtimeMessages), [{ type: "thread-sync-sidepanel-trigger", windowId: 7 }]);
  assert.equal(openRes.badge, "");
  assert.deepEqual(plain(openRes.dnrRules.addRules[0].condition.requestDomains), ["chatgpt.com"]);
  assert.deepEqual(plain(openRes.dnrRules.addRules[0].condition.initiatorDomains), ["ext-threadsync-id", "chatgpt.com"]);
  assert.deepEqual(plain(openRes.dnrRules.addRules[0].condition.resourceTypes), ["sub_frame"]);
  assert.equal(openRes.menuItems[0].id, "open-chatgpt-sidepanel");

  // Built-in Side Panel mode: toolbar click on a PDF tab when panel is closed opens Side Panel
  const closedRes = await toolbar(pdf, [], true, { withSidePanel: true, windowId: 9 });
  assert.deepEqual(plain(closedRes.sidePanelOpens), [{ windowId: 9 }]);
  assert.deepEqual(plain(closedRes.runtimeMessages), [{ type: "thread-sync-sidepanel-trigger", windowId: 9 }]);

  // Built-in Side Panel mode: toolbar click on a normal ChatGPT tab still refreshes the main tab directly
  const mainChatRes = await toolbar(chat, [], false, { withSidePanel: true, windowId: 7 });
  assert.deepEqual(mainChatRes.calls, [0]);
  assert.deepEqual(plain(mainChatRes.runtimeMessages), []);

  // bridge.js verifies origin & parent source, ignores forged origins, sends ACK and dispatches refresh event
  const parentAcks = [];
  const parentWindow = { postMessage(msg, targetOrigin){ parentAcks.push({ msg, targetOrigin }); } };
  const bridgeEvents = new EventTarget();
  let bridgeMsgHandler;
  const bridgeEnv = {
    location: new URL(chat),
    URL,
    CustomEvent,
    chrome: { runtime: { getURL: p => "chrome-extension://ext-threadsync-id" + p } },
    window: {
      parent: parentWindow,
      addEventListener(type, fn){ if (type === "message") bridgeMsgHandler = fn; }
    },
    document: { dispatchEvent(ev){ bridgeEvents.dispatchEvent(ev); } }
  };
  let dispatched = 0;
  bridgeEvents.addEventListener("thread-sync-panel-refresh", () => { dispatched++; });
  vm.runInNewContext(bridgeSource, bridgeEnv);
  // Forged origin must be ignored
  bridgeMsgHandler({ origin: "https://evil.example", source: parentWindow, data: { type: "thread-sync-trigger", id: 1 } });
  assert.equal(dispatched, 0);
  assert.equal(parentAcks.length, 0);
  // Legitimate Side Panel message must ACK and dispatch
  bridgeMsgHandler({ origin: "chrome-extension://ext-threadsync-id", source: parentWindow, data: { type: "thread-sync-trigger", id: 42 } });
  assert.equal(dispatched, 1);
  assert.deepEqual(plain(parentAcks), [{ msg: { type: "thread-sync-ack", id: 42 }, targetOrigin: "chrome-extension://ext-threadsync-id" }]);

  // Embedded sidebar frame (e.g. built-in Side Panel iframe)
  const {elements,env,triggerMutation}=panel(true,false,false);
  const button=elements.get("thread-sync-action");
  assert.equal(elements.size,1);
  assert.equal(button.type,"button");
  assert.equal(button.textContent,"先选会话");
  await button.click({isTrusted:false});
  assert.equal(elements.size,1);

  // Triggering via CustomEvent from bridge.js shows the same in-page toast feedback!
  env.document.hidden=true;
  env.document.dispatchEvent(new CustomEvent("thread-sync-panel-refresh"));
  await Promise.resolve();
  assert.match(elements.get("thread-sync-progress").textContent,/已有对话/);
  assert.equal(button.textContent,"先选会话");
  assert.equal(button.style.maxWidth,"");
  assert.equal(button.disabled,false);

  // Offline error on a conversation route renders full error message on button & toast.
  env.location.pathname="/c/demo";
  env.window.navigation.dispatchEvent(new Event("currententrychange"));
  assert.equal(button.textContent,"轻刷新");
  env.navigator.onLine=false;
  await button.click({isTrusted:true});
  assert.match(button.textContent,/离线/);
  assert.equal(button.disabled,false);

  // Switching back to home resets button label.
  env.location.pathname="/";
  env.window.navigation.dispatchEvent(new Event("currententrychange"));
  assert.equal(button.textContent,"先选会话");

  // React hydration removing the button from document.body triggers re-mount.
  button.remove();
  assert.equal(elements.has("thread-sync-action"),false);
  triggerMutation();
  assert.equal(elements.get("thread-sync-action"),button);

  // Duplicate script injection keeps the existing button.
  vm.runInNewContext(source,env);
  assert.equal(elements.get("thread-sync-action"),button);

  // Wide desktop tab hides button; narrow side panel (<=760px) shows it.
  const wide=panel(false,false,false);
  assert.equal(wide.elements.size,0);
  wide.sizes.matches=true;
  wide.sizes.resize();
  assert.equal(wide.elements.size,1);
  wide.sizes.matches=false;
  wide.sizes.resize();
  assert.equal(wide.elements.size,0);

  // Chrome PWA / standalone window shows button even when wider than 760px.
  const pwa=panel(false,false,true);
  assert.equal(pwa.elements.size,1);
  pwa.app.matches=false;
  pwa.app.change();
  assert.equal(pwa.elements.size,0);

  // Syntax check sidepanel.js via VM compilation
  new vm.Script(sidepanelSource);

  console.log("PASS built-in Side Panel, bridge auth, toolbar trigger on PDF, PWA, DOM self-heal, duplicate protection and resize");
})();
