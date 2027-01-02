const vm = require("node:vm");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.resolve(__dirname, "..", "refresh.js"), "utf8");
assert.doesNotMatch(source,/\.reload\(|\.attachShadow\(|\.innerHTML\s*=|\.submit\(|\.requestSubmit\(|fetch\(|\.setState\(/);
let action, run;
const chrome = {action:{onClicked:{addListener(fn){action=fn}},setBadgeText:async()=>{},setTitle:async()=>{}},
  scripting:{executeScript:async options=>{
    if(options.target.allFrames)return [];
    run=options.func;
    return [{frameId:0}];
  }}};
vm.runInNewContext(source,{chrome,clearTimeout,setTimeout:fn=>setTimeout(fn,4000).unref()});
(async()=>{
  await action({url:"https://example.org/c/demo",id:1});
  assert.equal(run,undefined);
  await action({url:"https://chatgpt.com/c/demo",id:3});
  for(const name of ["new","same","end","move","type","navigate","offline","error","empty","branch","late","generation","timeout","attachment","missing","regression","panel","hidden"])await test(name);
})();

async function test(mode){
  const url="https://chatgpt.com/c/demo?original=1#read";
  const window=new EventTarget(),document=new EventTarget(), location=new URL(url);
  document.hidden=mode==="panel"||mode==="hidden";
  const notice={setAttribute(){},style:{},remove(){this.gone=true}};
  let now=0,paths=[],calls=0,restored=false;
  const form={querySelector:()=>mode==="attachment"?{}:null,querySelectorAll:()=>[]};
  const editor={innerText:"a\n二",closest:sel=>sel==='form'?form:null,querySelector:()=>null,
    getBoundingClientRect:()=>({width:50,height:50}),checkVisibility:()=>true};
  const box={scrollHeight:900,clientHeight:300,scrollTop:mode==='end'?600:180,getBoundingClientRect:()=>({top:0})};
  const row=(id,top)=>({dataset:{turnKey:id},parentElement:box,querySelectorAll:()=>[],querySelector:()=>({textContent:"test"}),getBoundingClientRect:()=>({top:top-box.scrollTop,bottom:top+300-box.scrollTop})});
  const initial=row("old",100);
  const turns=[initial];
  const current=mode==='same'?'old':'new';
  const mapping={old:{message:{id:"old",author:{role:"assistant"}}},new:{message:{id:"new",author:{role:mode==='generation'?'user':'assistant'}}}};
  const tree={conversation_id:'demo',mapping,current_node:current};
  const entry={state:{data:tree,dataUpdateCount:5,fetchStatus:"idle"}};
  const client={getQueryCache:()=>({findAll:f=>[entry].filter(f.predicate)}),async refetchQueries(f){
    assert.equal(f.predicate(entry),true);assert.equal(f.predicate({}),false);calls++;
    if(mode==='error')throw Error();
    if(mode==='timeout')return new Promise(()=>{});
    if(mode==='navigate')location.pathname='/c/other';
    if(mode==='type')window.dispatchEvent(new Event("beforeinput"));
    if(mode==='branch')tree.conversation_id='other';
    if(mode!=='empty')entry.state.dataUpdateCount++;
  }};
  initial.__reactFiber$case={memoizedProps:{value:client}};
  const router={state:{location:{pathname:'/c/demo'},navigation:{state:'idle'}},async navigate(path,opts){
    assert.equal(opts.replace,true);assert(opts.preventScrollReset);
    paths.push(path);
    location.href=new URL(path,url).href;
    if(paths.length===1){
      assert.equal(location.searchParams.get("messageId"),"new");
      if(mode!=='missing')turns.push(row('new',750));
      box.scrollHeight=1500;box.scrollTop=1200;
      if(mode==='move')window.dispatchEvent(new Event("wheel"));
    }else{
      assert.equal(location.href,url);restored=true;
      if(mode==='regression')turns.pop();
    }
  }};
  window.__reactRouterDataRouter=router;
  document.getElementById=()=>null;
  document.createElement=()=>notice;
  document.body={append(){}};
  document.querySelector=()=>null;
  document.querySelectorAll=s=>s.includes('ProseMirror')?[editor]:s.startsWith('main [data-')?turns:[];
  const env={window,document,location,navigator:{onLine:mode!=='offline'},AbortController,URL,Event,getComputedStyle:()=>({overflowY:'auto'}),performance:{now:()=>now},
    setTimeout(cb,ms){if(ms===15000){if(mode==='timeout')cb();return}if(ms===4000)return;now+=ms;if(mode==='late'&&restored&&now===1100)box.scrollTop=330;cb()},clearTimeout(){}};
  const fn=vm.runInNewContext('('+run.toString()+')',env);
  const status=await fn(mode==="panel");
  if(mode==="hidden"){
    assert.equal(calls,0);
    assert.equal(notice.textContent,undefined);
    return console.log("PASS hidden toolbar skipped");
  }
  if(mode==="panel")assert.equal(status,"已同步");
  const ok=['new','end','late','move','panel'].includes(mode);
  assert.equal(notice.textContent.includes("已同步到最新原生回复"),ok,mode+' '+notice.textContent);
  assert.equal(editor.innerText,'a\n二');
  assert.equal(location.href,mode==='navigate'?'https://chatgpt.com/c/other?original=1#read':url);
  assert.equal(calls,['offline','attachment'].includes(mode)?0:1);
  if(ok){
    assert.equal(paths.length,2);
    assert.equal(box.scrollTop,mode==='end'?box.scrollHeight-box.clientHeight:mode==='move'?1200:180);
  }
  console.log("PASS",mode,notice.gone?'中断':notice.textContent);
}
