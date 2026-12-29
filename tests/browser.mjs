import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,cpSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {root,id,install} from '../scripts/install-host.mjs';

const executablePath=process.env.CHROMIUM??join(homedir(),'Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
assert.ok(existsSync(executablePath),'Set CHROMIUM to Chrome for Testing');
const dir=mkdtempSync('/private/tmp/sg-');
const profile=join(dir,'profile'),ext=join(dir,'extension');
process.env.SITE_GRANTS_HOME=join(dir,'ipc');
const client=new Client({name:'isolated-browser-test',version:'1.0'});
const home='https://www.shop.test',search='https://s.shop.test',item='https://item.shop.test';
let context;
const read=f=>readFileSync(join(ext,f),'utf8');
const write=(f,s)=>writeFileSync(join(ext,f),s);
const pages={
  [home]:'<input type=search placeholder="搜索"><a href="'+item+'/item.htm?id=123">Demo</a><a href="https://other.test/">unrelated</a><span data-private>DO_NOT_SHARE</span>',
  [search]:'<title>Catalog</title><form role=search action=/search><input type=search name=q></form><a href="'+item+'/item.htm?id=123">Demo module</a><a href="https://other.test/">private</a><a href="/checkout">forbidden</a><span data-private>DO_NOT_SHARE</span>',
  [item]:'<title>Demo</title><div role=radiogroup><button data-sku-id="demo" aria-checked="false" onclick="this.setAttribute(\'aria-checked\',\'true\')">2-pin</button></div><input type=number value=2><button id=add onclick="this.dataset.count=Number(this.dataset.count||0)+1">加入购物车</button><button id=pay onclick="this.dataset.clicked=1">立即购买</button>'
};
// 无规格商品页：带销量文字的同站链接应保留，真正的支付链接仍被挡住。
const plain='<title>Plain</title><a href="/item.htm?id=123">Demo cable 27人付款</a><a href="/item.htm?id=124">Demo hub 1万+人付款</a><a href="/item.htm?id=125">立即付款</a><input type=number value=1><button id=add onclick="this.dataset.count=Number(this.dataset.count||0)+1">加入购物车</button><button id=pay>立即购买</button>';
// 规格按钮里套一层文字节点、选中标记在外层，两组规格各选一个才算就绪（真实淘宝页面的结构）。
const pick="this.parentElement.querySelectorAll('.valueItem--x').forEach(e=>e.classList.remove('isSelected--z'));this.classList.add('isSelected--z')";
const opt=t=>'<div class="valueItem--x" onclick="'+pick+'"><img class="valueItemImg--i" alt="" width=8 height=8 src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA="><span class="valueItemText--y">'+t+'</span></div>';
const nested='<title>Nested</title><div class=row>'+opt('公头 30厘米')+opt('母头 30厘米')+'</div><div class=row>'+opt('黑色')+opt('白色')+'</div><input type=number value=1><button id=add onclick="this.dataset.count=Number(this.dataset.count||0)+1">加入购物车</button>';
async function call(name,args={},blocked=false){
  const reply=await client.callTool({name,arguments:args});
  const result=JSON.parse(reply.content[0].text);
  assert.equal(!!reply.isError,blocked,name+' '+JSON.stringify(result).slice(0,400));
  return result;
}
try{
  cpSync(join(root,'extension'),ext,{recursive:true});
  // Only in this temporary copy. Headless Chrome cannot answer a native permission dialog.
  // Pregrant .test fixtures in the manifest. The real extension has zero required hosts.
  const manifest=JSON.parse(read('manifest.json'));
  assert.equal(manifest.host_permissions,undefined);
  manifest.host_permissions=[home+'/*',search+'/*',item+'/*'];
  write('manifest.json',JSON.stringify(manifest));
  for(const f of ['policy.js','page.js','popup.js']){
    write(f,read(f).replaceAll('taobao.com','shop.test').replaceAll('tmall.com','mall.test').replaceAll('(taobao|tmall)\\.com','(shop|mall)\\.test'));
  }
  install(profile);
  context=await chromium.launchPersistentContext(profile,{
    executablePath,headless:true,args:['--headless=new','--disable-extensions-except='+ext,'--load-extension='+ext,
      '--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking']
  });
  context.setDefaultTimeout(5000);
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.protocol==='chrome-extension:')return route.continue();
    const id=url.origin===item?url.searchParams.get('id'):null;
    const body=id==='777'?plain:id==='778'?nested:pages[url.origin];
    return body?route.fulfill({contentType:'text/html; charset=utf-8',body}):route.abort();
  });
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  assert.ok(worker.url().startsWith('chrome-extension://'+id+'/'));
  const main=context.pages()[0]??await context.newPage();
  await main.goto(home+'/');
  const popupEvent=context.waitForEvent('page');
  await worker.evaluate(()=>chrome.tabs.create({active:false,url:chrome.runtime.getURL('popup.html')}));
  const ui=await popupEvent;
  await ui.setViewportSize({width:390,height:590});
  await ui.waitForSelector('#access');
  assert.equal(await ui.locator('#site').innerText(),'www.shop.test');
  await client.connect(new StdioClientTransport({command:process.execPath,args:[join(root,'src/mcp.mjs')],env:{SITE_GRANTS_HOME:process.env.SITE_GRANTS_HOME}}));
  let connected=false;
  for(let i=0;i<20&&!connected;i++){
    connected=(await call('site_status')).connected;
    if(!connected)await wait(100);
  }
  assert.ok(connected,'Native host not connected. '+await ui.locator('body').innerText());
  assert.deepEqual(await call('site_tabs'),[]);
  console.log('Chrome → native messaging → private socket → stdio MCP, default deny OK');
  await ui.locator('#related summary').click();
  await ui.locator('#extras input[value="'+search+'"]').check();
  await ui.locator('#extras input[value="'+item+'"]').check();
  await ui.locator('input[value="cart"]').check();
  await ui.locator('input[value="48h"]').check();
  mkdirSync('test-output',{recursive:true});
  await ui.screenshot({path:'test-output/popup.png'});
  await ui.locator('#grant').click();
  await ui.waitForSelector('#notice:not([hidden])');
  assert.match(await ui.locator('#notice').innerText(),/保存授权/);
  const gs=(await call('site_status')).grants;
  assert.equal(gs.length,3);
  assert.ok(Math.abs(gs[0].expiresAt-Date.now()-48*3600000)<30000);
  const [{tabId}]=await call('site_tabs');
  const act=(r,extra={})=>({tabId,snapshot:r.snapshot,...extra});
  const scan=()=>call('site_read',{tabId});
  let r=await scan();
  assert.equal(r.links.length,1);
  assert.ok(!JSON.stringify(r).includes('DO_NOT_SHARE'));
  assert.ok(r.hasSearch);
  await call('site_search',act(r,{query:'security camera'}));
  await main.waitForURL(/q=security/);
  assert.equal(new URL(main.url()).origin,search);
  r=await scan();
  assert.equal(r.links.length,1);
  await call('site_follow',act(r,{ref:1}));
  await main.waitForURL(item+'/item.htm?id=123');
  console.log('Popup, three origins, search, privacy filter and cross-grant link OK');
  r=await scan();
  assert.equal(r.canAdd,false);
  assert.equal(r.quantity,2);
  await call('site_variant',act(r,{ref:1}));
  await call('site_variant',act(r,{ref:1}),true);
  r=await scan();
  assert.equal(r.variants[0].selected,true);
  assert.equal(r.canAdd,true);
  await main.evaluate(()=>{
    const group=document.querySelector('[role=radiogroup]');
    for(let i=0;i<60;i++){
      const b=document.createElement('button');
      b.dataset.skuId='extra'+i;
      b.innerText='alternative '+i;
      group.append(b);
    }
  });
  assert.equal((await scan()).canAdd,false,'truncated SKU list must fail closed');
  await main.evaluate(()=>document.querySelectorAll('[data-sku-id^=extra]').forEach(el=>el.remove()));
  r=await scan();
  await main.locator('input').fill('3');
  await call('site_variant',act(r,{ref:1}),true);
  await main.locator('input').fill('2');
  r=await scan();
  const addRequest={name:'site_add_to_cart',arguments:act(r,{productId:'123'})};
  const parallel=await Promise.all([client.callTool(addRequest),client.callTool(addRequest)]);
  assert.equal(parallel.filter(x=>!x.isError).length,1,'simultaneous requests must not replay a single snapshot');
  r=await scan();
  await call('site_add_to_cart',act(r,{productId:'123'}),true);
  assert.equal(await main.locator('#add').getAttribute('data-count'),'1');
  assert.equal(await main.locator('#pay').getAttribute('data-clicked'),null);
  // 回归：真实淘宝页面上遇到的两种情况（2026-12-30）。
  await main.goto(item+'/item.htm?id=777');
  r=await scan();
  assert.deepEqual(r.variants,[],'no SKU options on this page');
  assert.equal(r.canAdd,true,'a product without SKU options can be added');
  assert.deepEqual(r.links.map(l=>l.label),['Demo cable 27人付款','Demo hub 1万+人付款'],'sales counts are not payment actions; a real pay link stays blocked');
  await call('site_add_to_cart',act(r,{productId:'777'}));
  assert.equal(await main.locator('#add').getAttribute('data-count'),'1');
  assert.equal(await main.locator('#pay').getAttribute('data-clicked'),null);
  await main.goto(item+'/item.htm?id=778');
  r=await scan();
  assert.equal(r.variants.length,4);
  assert.equal(r.canAdd,false,'no option chosen yet');
  await call('site_variant',act(r,{ref:1}));
  r=await scan();
  assert.deepEqual(r.variants.map(v=>v.selected),[true,false,false,false],'selection mark on the outer element is seen');
  assert.equal(r.canAdd,false,'second option group still unchosen');
  await call('site_variant',act(r,{ref:4}));
  r=await scan();
  assert.deepEqual(r.variants.map(v=>v.selected),[true,false,false,true]);
  assert.equal(r.canAdd,true);
  await call('site_add_to_cart',act(r,{productId:'778'}));
  assert.equal(await main.locator('#add').getAttribute('data-count'),'1');
  await main.goto(item+'/item.htm?id=123');
  console.log('SKU selection, 61-option block, quantity drift, concurrent add once, no checkout OK');
  await main.evaluate(()=>{document.body.insertAdjacentHTML('beforeend','<p>'+'a'.repeat(3000)+'</p><dialog open>请完成验证</dialog>')});
  await call('site_read',{tabId},true);
  await main.goto(item+'/item.htm?id=456');
  await main.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<input type=password style="position:absolute;top:4000px">'));
  await call('site_read',{tabId},true);
  await main.goto(item+'/login');
  await call('site_read',{tabId},true);
  await main.goto(item+'/item.htm?id=123');
  // Simulate a stalled renderer, leaving the browser and extension process responsive.
  const started=main.waitForEvent('console',m=>m.text()==='stall-start');
  const stall=main.evaluate(()=>{
    const end=performance.now()+2400;
    console.log('stall-start');
    while(performance.now()<end) { /* testing only */ }
  });
  await started;
  const pending=call('site_read',{tabId},true);
  await wait(150);
  const before=Date.now();
  await ui.locator('[data-origin="'+item+'"] .revoke').click();
  await ui.locator('[data-origin="'+item+'"]').waitFor({state:'detached'});
  const latency=Date.now()-before;
  assert.ok(latency<1800,'revoke was delayed by renderer');
  await Promise.all([pending,stall]);
  console.log('Revoked during 2400ms renderer stall in '+latency+'ms, pending read rejected');
  await call('site_read',{tabId},true);
  await main.goto(search+'/search');
  r=await scan();
  assert.equal(r.links.length,0,'ungranted product link must disappear');
  await call('site_scroll',{tabId,direction:'down'});
  await call('site_search',act(r,{query:'test'}),true);
  await worker.evaluate(async()=>{
    const {grants}=await chrome.storage.local.get('grants');
    await chrome.storage.local.set({grants:grants.map(g=>({...g,issuedAt:Date.now()-86401000,expiresAt:Date.now()-1000}))});
  });
  await call('site_read',{tabId},true);
  assert.deepEqual((await call('site_status')).grants,[]);
  console.log('Login, offscreen password field, verification overlay, revoke and expiry before alarm OK');
  await main.goto(home+'/');
  await ui.reload();
  await ui.waitForSelector('#access');
  await ui.locator('#related summary').click();
  await ui.locator('#extras input[value="'+item+'"]').check();
  await ui.locator('#grant').click();
  await ui.waitForSelector('#notice:not([hidden])');
  assert.match(await ui.locator('#notice').innerText(),/保存授权/);
  await main.goto(item+'/item.htm?id=998');
  r=await scan();
  assert.equal(r.canAdd,false);
  assert.deepEqual(r.variants,[]);
  await call('site_add_to_cart',act(r,{productId:'998'}),true);
  await ui.locator('#clear').click();
  await ui.locator('#clear').click();
  await ui.locator('#clear').waitFor({state:'hidden'});
  assert.deepEqual((await call('site_status')).grants,[]);
  console.log('Browse-only product grant rejects cart, clear all OK');
  await context.close();
  // Launch a fresh copy of the unmodified production extension too. No sites granted.
  const pristine=join(dir,'pristine');
  install(pristine);
  const production=join(root,'extension');
  context=await chromium.launchPersistentContext(pristine,{
    executablePath,headless:true,args:['--headless=new','--disable-extensions-except='+production,
      '--load-extension='+production,'--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking']
  });
  context.setDefaultTimeout(5000);
  const actual=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  assert.ok(actual.url().startsWith('chrome-extension://'+id+'/'));
  assert.deepEqual(await actual.evaluate(async()=>(await chrome.permissions.getAll()).origins),[]);
  let state;
  for(let i=0;i<25;i++){
    state=await call('site_status');
    if(state.connected)break;
    await wait(100);
  }
  assert.equal(state.connected,true);
  assert.deepEqual(state.grants,[]);
  assert.deepEqual(await call('site_tabs'),[]);
  console.log('Unmodified extension and native host on a clean profile, zero host permissions OK');
}finally{
  await client.close();
  if(context)await context.close();
  rmSync(dir,{force:true,recursive:true});
}
