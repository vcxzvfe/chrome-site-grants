import {active,buildGrants,siteInfo,publicGrant,shoppingSite,SEARCH_ORIGIN} from './policy.js';
import {pageCommand} from './page.js';

const host='com.sitegrants.chrome';
const storage=chrome.storage.local;
const snapshots=new Map();
const carts=new Map();
let channel=null,lastError='',chain=Promise.resolve(),commands=Promise.resolve();
const checks=new Map();
const problem=message=>{throw new Error(message)};
const ordered=fn=>{
  const result=chain.then(fn);
  chain=result.catch(()=>{});
  return result;
};
function badge(count) {
  chrome.action.setBadgeBackgroundColor({color:'#115b52'});
  chrome.action.setBadgeText({text:count?String(count):''});
}
async function saved() {
  const {grants=[]}=await storage.get('grants');
  return Array.isArray(grants)?grants:[];
}
async function sync(change=gs=>gs,clean=false) {
  const old=await saved();
  const available=await chrome.permissions.getAll();
  const next=change(old.filter(g=>active(g)));
  const grants=next.filter(g=>active(g) && available.origins.includes(siteInfo(g.origin).pattern));
  if (JSON.stringify(grants)!==JSON.stringify(old)) {
    snapshots.clear();
    checks.clear();
    await storage.set({grants});
  }
  badge(grants.length);
  if(grants.length)await chrome.alarms.create('expire',{when:Math.min(...grants.map(g=>g.expiresAt))});
  else await chrome.alarms.clear('expire');
  const keep=new Set(grants.map(g=>siteInfo(g.origin).pattern));
  const required=chrome.runtime.getManifest().host_permissions??[];
  const stale=available.origins.filter(pattern=>!required.includes(pattern) && !keep.has(pattern) &&
    siteInfo(pattern)?.pattern===pattern &&
    (clean||old.some(g=>siteInfo(g.origin)?.pattern===pattern)));
  if(stale.length)await chrome.permissions.remove({origins:stale});
  return grants;
}
async function fromPopup(req) {
  switch(req.type){
    case 'state':return {ok:true,grants:(await sync()).map(publicGrant),connected:!!channel,lastError};
    case 'reconnect':connect();return {ok:true};
    case 'revoke':await sync(gs=>gs.filter(g=>g.origin!==req.origin),true);break;
    case 'clear':await sync(()=>[],true);break;
    case 'grant':{
      try {
        const tab=await chrome.tabs.get(req.tabId);
        if(!tab.active||tab.incognito||tab.pendingUrl) problem('请重新选择已加载完成的标签页');
        const additions=buildGrants(req,tab.url);
        const origins=additions.map(g=>siteInfo(g.origin).pattern);
        if(!await chrome.permissions.contains({origins}))problem('没有网站访问权限。');
        // A wildcard can satisfy contains(), but it cannot be revoked per site.
        const available=await chrome.permissions.getAll();
        if(!origins.every(pattern=>available.origins.includes(pattern)))
          problem('需要精确的网站权限。请在 Chrome 中将时窗设为「点击时」，再按域名授权。');
        const merged=await sync(gs=>{
          const all=[...gs.filter(g=>!additions.some(n=>n.origin===g.origin)),...additions];
          if(all.length>60)problem('最多 60 个有效授权。');
          return all;
        },true);
        if(!additions.every(g=>merged.includes(g)))problem('未能保存全部域名，检查 Chrome 网站访问设置。');
        connect();
      } catch(e) {await sync(undefined,true);throw e;}
      break;
    }
    default:problem('未知请求。');
  }
  return {ok:true};
}
chrome.runtime.onMessage.addListener((req,sender,reply)=>{
  if(sender.id!==chrome.runtime.id)return false;
  // Each injection must still be authorized when the document actually runs it.
  if(req?.type==='verify'){
    const pending=checks.get(req.nonce);
    if(!pending || sender.frameId!==0 || sender.tab?.id!==pending.tabId ||
      sender.origin!==pending.origin || (pending.doc && sender.documentId!==pending.doc))return false;
    ordered(async()=>{
      const gs=await saved();
      const permitted=pending.tokens.every(t=>gs.some(g=>g.token===t && active(g)));
      return permitted && checks.get(req.nonce)===pending && Date.now()<pending.deadline &&
        await chrome.permissions.contains({origins:pending.patterns});
    }).then(reply,()=>reply(false));
    return true;
  }
  if(sender.url!==chrome.runtime.getURL('popup.html') || sender.tab?.incognito)return false;
  ordered(()=>fromPopup(req)).then(reply,e=>reply({ok:false,error:e.message}));
  return true;
});
async function authorize(tabId) {
  if(!Number.isSafeInteger(tabId)||tabId<1)problem('需要有效的 tabId。');
  const tab=await chrome.tabs.get(tabId).catch(()=>null);
  const site=siteInfo(tab?.url);
  if(!site||tab.incognito||tab.pendingUrl||tab.discarded)problem('目标未授权或页面正在切换。');
  const g=(await saved()).find(g=>g.origin===site.origin && active(g));
  if(!g||!await chrome.permissions.contains({origins:[site.pattern]})||!active(g))
    problem('无有效授权，请在目标标签页打开时窗。');
  return g;
}
function ensure(condition){if(!condition)problem('无效请求或快照已变化，请重新读取。')}
async function dispatch(tool,p) {
  if(tool==='site_status') return {connected:true,grants:(await ordered(()=>sync())).map(publicGrant)};
  if(tool==='site_tabs') {
    const gs=await ordered(()=>sync());
    return (await chrome.tabs.query({})).flatMap(tab=>{
      const origin=siteInfo(tab.url)?.origin;
      return !tab.incognito && !tab.discarded && !tab.pendingUrl && gs.some(g=>g.origin===origin && active(g))
        ? [{tabId:tab.id,origin,active:tab.active}] : [];
    }).slice(0,100);
  }
  ensure(['site_read','site_scroll','site_search','site_follow','site_variant','site_add_to_cart'].includes(tool));
  const tabId=p.tabId;
  const g=await authorize(tabId);
  const read=tool==='site_read',add=tool==='site_add_to_cart';
  const action=!read && tool!=='site_scroll';
  const snap=snapshots.get(tabId);
  if(action)ensure(snap && snap.until>Date.now() && snap.token===g.token && snap.id===p.snapshot);
  if(add||tool==='site_variant')ensure(g.mode==='cart');
  if(tool==='site_variant'||tool==='site_follow')ensure(Number.isInteger(p.ref)&&p.ref>=1&&p.ref<=60);
  if(tool==='site_search')ensure(typeof p.query==='string' && p.query.length<=80);
  if(add)ensure(typeof p.productId==='string' && /^\d{1,24}$/.test(p.productId));
  const key=g.origin+'/'+p.productId;
  if(add && carts.get(key)>Date.now())problem('该商品刚刚尝试过加购，请先核对购物车，勿重复点击。');
  const related=shoppingSite(g.origin) ? (await saved()).filter(x=>active(x)&&
    (siteInfo(x.origin).cart||x.origin===SEARCH_ORIGIN)) : [];
  const targets=related.filter(x=>siteInfo(x.origin).cart).map(x=>x.origin);
  const searchOrigin=related.find(x=>x.origin===SEARCH_ORIGIN)?.origin??null;
  let expected;
  const grantsUsed=[g];
  let expiresAt=Math.min(g.expiresAt,Date.now()+5500);
  if(action){
    const {links,...rest}=snap.details;
    expected=rest;
    let destination;
    if(tool==='site_follow'){
      expected.link=links[p.ref-1];
      ensure(expected.link);
      destination=expected.link.origin;
    }
    if(tool==='site_search')destination=expected.searchOrigin;
    if(destination && destination!==g.origin){
      const dest=related.find(x=>x.origin===destination);
      ensure(dest && active(dest) && await chrome.permissions.contains({origins:[siteInfo(destination).pattern]}));
      grantsUsed.push(dest);
      expiresAt=Math.min(expiresAt,dest.expiresAt);
    }
  }
  const target=action?{tabId,documentIds:[snap.doc]}:{tabId,frameIds:[0]};
  snapshots.delete(tabId);
  if(add) {
    const {recentCart={}}=await storage.get('recentCart');
    if(recentCart[key]>Date.now())problem('近期已尝试加购该商品，请先核对结果。');
    const until=Date.now()+60000;
    carts.set(key,until);
    const recent=Object.entries(recentCart).filter(([,until])=>until>Date.now()).slice(-199);
    await storage.set({recentCart:{...Object.fromEntries(recent),[key]:until}});
    await chrome.alarms.create('cart-cleanup',{when:until+100});
  }
  ensure(expiresAt>Date.now());
  const params=Object.fromEntries(['ref','query','direction','productId'].filter(k=>p[k]!==undefined).map(k=>[k,p[k]]));
  const nonce=crypto.randomUUID();
  checks.set(nonce,{tabId,origin:g.origin,doc:action?snap.doc:null,deadline:expiresAt,
    tokens:grantsUsed.map(g=>g.token),patterns:grantsUsed.map(g=>siteInfo(g.origin).pattern)});
  const args=[{tool,nonce,origin:g.origin,expiresAt,mode:g.mode,shop:siteInfo(g.origin).cart,params,searchOrigin,products:targets,expected:expected??null}];
  let entry,timer;
  try {
    [entry]=await Promise.race([
      chrome.scripting.executeScript({target,world:'ISOLATED',func:pageCommand,args,injectImmediately:true}),
      new Promise((_,reject)=>{timer=setTimeout(reject,5800);})
    ]);
  } catch {problem('页面无法操作或已经跳转，请核对当前页面，避免重复操作。');}
  finally{clearTimeout(timer);checks.delete(nonce);}
  if(!entry?.result?.ok)problem(entry?.result?.error||'页面已变化，未确认操作结果。');
  const data=entry.result.data;
  if(read){
    const current=await authorize(tabId);
    ensure(entry.frameId===0 && entry.documentId && current.token===g.token);
    data.snapshot=crypto.randomUUID();
    if(snapshots.size>=64)snapshots.delete(snapshots.keys().next().value);
    snapshots.set(tabId,{id:data.snapshot,token:g.token,doc:entry.documentId,details:data._private,until:Math.min(g.expiresAt,Date.now()+300000)});
    delete data._private;
  }
  return data;
}
function connect(){
  if(channel)return;
  let port;
  try {port=chrome.runtime.connectNative(host);}
  catch {lastError='本机桥接未安装，请检查主机配置。';return;}
  channel=port;lastError='';
  port.onDisconnect.addListener(()=>{
    void chrome.runtime.lastError;
    if(channel!==port)return;
    channel=null;lastError='主机未连接，请确认安装或检查其他 Chrome 个人资料。';
    chrome.alarms.create('retry',{delayInMinutes:1});
  });
  port.onMessage.addListener(({id,tool,args})=>{
    const at=Date.now();
    const send=reply=>{if(port===channel)port.postMessage({id,...reply});};
    commands=commands.then(()=>{
      if(port!==channel||Date.now()-at>4000)problem('操作队列已过期。');
      return dispatch(tool,args);
    }).then(data=>send({ok:true,data}),e=>send({ok:false,error:e.message}));
  });
}
chrome.tabs.onRemoved.addListener(id=>snapshots.delete(id));
chrome.tabs.onUpdated.addListener((id,info)=>{if(info.url||info.status==='loading')snapshots.delete(id);});
chrome.permissions.onRemoved.addListener(()=>ordered(()=>sync()));
chrome.permissions.onAdded.addListener(()=>chrome.alarms.create('clean',{delayInMinutes:1}));
chrome.alarms.onAlarm.addListener(a=>ordered(async()=>{
  if(a.name==='cart-cleanup'){
    carts.clear();await storage.remove('recentCart');
  }
  const gs=await sync(undefined,a.name==='clean');
  if(a.name==='retry'&&gs.length)connect();
}));
const startup=()=>ordered(async()=>{
  await storage.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
  await sync();
  await chrome.alarms.create('clean',{delayInMinutes:1});
  const {recentCart={}}=await storage.get('recentCart');
  if(Object.keys(recentCart).length)await chrome.alarms.create('cart-cleanup',{when:Math.max(Date.now()+100,...Object.values(recentCart))+500});
  connect();
});
chrome.runtime.onStartup.addListener(startup);
chrome.runtime.onInstalled.addListener(startup);
startup();
