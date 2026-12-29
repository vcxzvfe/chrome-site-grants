// This function runs in Chrome's isolated world in exactly one top-level document.
// It is serialized by chrome.scripting, so it has no access to worker closures.
export async function pageCommand(cmd) {
  const fail=error=>({ok:false,error});
  const done=data=>({ok:true,data});
  const {tool,origin,expiresAt,shop,mode,params:p,expected}=cmd;
  const fresh=()=>window===window.top && location.origin===origin && Date.now()<expiresAt;
  const unsafe= /(?:^|[\/#?&=._-])(?:log[-_]?in|logout|sign[-_]?in|register|passport|captcha|challenge|orders?|confirm|checkout|buy|payment|pay|cashier|address|account|security|password|token|reset|delete|remove|submit|cancel|oauth|verify|billing|wallet|redirect|unsubscribe|session|authorization|transfer)(?:\b|[_-])/i;
  function safeURL(url) {
    if(!url || url.protocol!=='https:' || url.username || url.password) return false;
    try {
      if(unsafe.test(decodeURIComponent(url.pathname+url.hash)))return false;
      for(const [k,v] of url.searchParams){
        if(unsafe.test(k)||(!/^(q|query|search|keyword|wd|s|keywords)$/i.test(k) && unsafe.test(v)))return false;
      }
      return true;
    } catch {return false;}
  }
  async function allowed(){
    if(!fresh())return false;
    try{return (await chrome.runtime.sendMessage({type:'verify',nonce:cmd.nonce}))===true && fresh();}
    catch{return false;}
  }
  if (!await allowed() || !document.body || !safeURL(new URL(location.href))) return fail('页面已变更、授权到期或页面涉及敏感操作。');
  if (expected && expected.href!==location.href) return fail('页面地址已变化，请重新读取。');
  const visible=(el,viewport=true)=>{
    if(!el || !el.isConnected || el.closest('[hidden],[inert],[aria-hidden="true"]'))return false;
    if(el.checkVisibility && !el.checkVisibility({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}))return false;
    const r=el.getBoundingClientRect();
    return r.width>0 && r.height>0 && (!viewport || (r.bottom>0 && r.right>0 && r.x<innerWidth && r.y<innerHeight));
  };
  const V=el=>visible(el);
  const all=selector=>Array.from(document.querySelectorAll(selector)).slice(0,2500).filter(el=>visible(el,false));
  const list=(selector,base=document)=>Array.from(base.querySelectorAll(selector)).slice(0,2500).filter(V);
  const sensitive='input[type=password],input[autocomplete^="cc-"],input[autocomplete="one-time-code"],iframe[src*="captcha" i],iframe[src*="login" i],[id*="captcha" i],[class*="captcha" i],#nocaptcha,[id^="nc_1_"]';
  const dialogs=list('dialog,[role="dialog"],[aria-modal="true"],[class*="modal" i],[class*="overlay" i]');
  const obstruction=list('iframe').some(frame=>{
    const r=frame.getBoundingClientRect();
    return r.width*r.height>innerWidth*innerHeight*0.35 && !frame.contentDocument;
  });
  if(obstruction || all(sensitive).length || /安全验证|访问受限|异常访问|请完成验证|登录后继续|请先登录|拖动滑块|系统检测到|access denied|just a moment|verify you are human|安全校验|扫码登录/i.test(document.title+' '+(document.body?.innerText||'').slice(0,1700)+' '+dialogs.map(el=>el.innerText).join(' '))) {
    return fail('当前页面包含登录、验证、支付或访问限制，请由本人处理。');
  }
  const norm=s=>String(s||'').replace(/\s+/g,' ').trim();
  const text=(s,len=130)=>norm(s).replace(/[\w.+-]+@[\w.-]+\.\w+/gi,'[邮箱]')
    .replace(/(?:\d[\s-]?){10,}/g,'[长号码]').replace(/(?:https?:\/\/|www\.)\S+/gi,'[链接]')
    .replace(/[a-z0-9_+/-]{28,}/gi,'[已省略]').slice(0,len);
  const tag=el=>norm(el.innerText||el.getAttribute('aria-label')||el.getAttribute('title')||el.querySelector('img')?.alt);
  const productId=new URL(location.href).searchParams.get('id');
  const product=shop && /^\/(?:item|detail)\.htm$/.test(location.pathname) && /^\d{1,24}$/.test(productId||'');
  const writable=mode==='cart' && product;
  const danger=/立即购买|立刻购买|购买并|立即支付|下单|结算|付款|登录|注册|删除|签约|订阅|开通|转账|取消订单|checkout|buy now|purchase|subscribe|sign in|delete|log out/i;
  // 商品卡片上的销量（如「27人付款」「1万+人付款」）只是说明文字，不是支付操作。
  const risky=label=>danger.test(String(label).replace(/\d[\d.,]*\s*万?\+?\s*人已?付款/g,''));
  const search= list('input[type="search"],form[role="search"] input[name="q"],input#q[name="q"],input[placeholder*="搜索"],input[placeholder*="搜宝贝"]')
    .find(el=>!el.disabled && !el.readOnly && ['text','search'].includes(el.type));
  function searchBase() {
    if(!search) return;
    const form=search.form;
    if(cmd.searchOrigin==='https://s.taobao.com')return {url:new URL('/search',cmd.searchOrigin),q:'q'};
    if(!form||form.method.toLowerCase()!=='get'||! /^(q|query|search|keyword|wd|s|keywords)$/.test(search.name))return;
    const url=new URL(form.action || location.href);
    if(url.origin!==origin||!safeURL(url)||!(/search|\/s\/?$|\/find/i.test(url.pathname)||form.getAttribute('role')==='search'))return;
    url.search='';url.hash='';
    return {url,q:search.name};
  }
  function go(url) {
    if(!fresh()||!safeURL(url))return fail('授权到期或目标地址涉及受限操作。');
    location.assign(url.href);
    return done({navigationRequested:true,origin:url.origin});
  }
  if(tool==='site_scroll'){
    if(!fresh()||!['up','down'].includes(p.direction))return fail('无法滚动');
    scrollBy(0,Math.round(innerHeight*0.8)*(p.direction==='up'?-1:1));
    return done({scrolled:true});
  }
  if(tool==='site_search'){
    const target=searchBase();
    if(!target||target.url.origin!==expected?.searchOrigin||target.url.pathname!==expected?.form || typeof p.query!=='string' || !p.query.trim() || p.query.length>80 || /[\x00-\x1f]/.test(p.query))
      return fail('未找到明确的同站搜索栏，或搜索条件无效。');
    target.url.searchParams.set(target.q,p.query);
    return go(target.url);
  }
  const links=[];
  // 只含计数，不含地址或文字：真实页面上链接被哪条规则滤掉，便于排查。
  const skipped={unsafe:0,risky:0,offsite:0};
  for(const el of list('a[href]')){
    if(links.length>=60)break;
    if(el.hasAttribute('download') || el.closest('form,[contenteditable]')) continue;
    let u;
    try{u=new URL(el.href);}catch{continue;}
    const label=tag(el);
    if(!label||u.href===location.href||u.href.length>2048)continue;
    if(!safeURL(u)){skipped.unsafe++;continue;}
    if(risky(label)){skipped.risky++;continue;}
    if(u.origin!==origin && !(cmd.products.includes(u.origin)&&/^\/(?:item|detail)\.htm$/.test(u.pathname)&&/^\d{1,24}$/.test(u.searchParams.get('id')||''))){skipped.offsite++;continue;}
    links.push({url:u.href,label:text(label),origin:u.origin});
  }
  if(tool==='site_follow'){
    const link=links[p.ref-1];
    if(!link||['label','origin','url'].some(k=>link[k]!==expected?.link?.[k]))return fail('链接已变化，请重新读取。');
    return go(new URL(link.url));
  }
  const selector='[data-sku-id], [data-value][class*="sku" i], [class*="skuItem" i], [class*="valueItem" i], [class*="sku" i] [role="radio"], .tb-sku li[data-value]';
  const candidates=writable?all(selector).filter(el=>!el.querySelector(selector)):[];
  const filtered=candidates.filter(el=>!el.closest('a,form,[disabled],[aria-disabled=true]') && tag(el) && !danger.test(tag(el)) && tag(el).length<110 && !/disabled|soldout/i.test(el.className));
  const options=filtered.slice(0,60);
  // 真实页面上识别到的常是规格按钮里的文字节点，选中标记在它外层。
  // 一个选项的范围 = 从它往上、还不包含其他选项的那几层；再往上一层就是它所在的规格组。
  // 只和带文字的选项比较：按钮里的小图也会被选择器匹配到，但它不是另一个选项。
  const alone=(node,el)=>!filtered.some(c=>c!==el&&node.contains(c));
  function selected(el){
    for(let n=el;n&&n!==document.body&&alone(n,el);n=n.parentElement){
      const aria=n.getAttribute('aria-checked')??n.getAttribute('aria-selected')??n.getAttribute('aria-pressed');
      if(aria!==null)return aria==='true';
      if('checked' in n && n.checked)return true;
      if(/(?:^|[\s_-])(?:is)?(?:selected|checked|active)(?:$|[_\s-])/i.test(String(n.className)))return true;
    }
    return false;
  }
  function groupOf(el){
    const marked=el.closest('[role=radiogroup],[data-sku-group]');
    if(marked)return marked;
    let n=el;
    while(n.parentElement&&n.parentElement!==document.body&&alone(n.parentElement,el))n=n.parentElement;
    return n.parentElement??n;
  }
  const variants=options.map((el,i)=>({ref:i+1,label:text(tag(el)),selected:selected(el),inView:V(el)}));
  const groups=new Set(options.map(groupOf));
  const chosen=new Map();
  for(const el of options.filter(selected)){
    const group=groupOf(el);
    chosen.set(group,(chosen.get(group)??0)+1);
  }
  // 页面上识别不到任何规格选项时视为无规格商品。站点自己仍会拦下未选规格的加购，加购后必须核对购物车。
  const ready=candidates.length===0 || (options.length>0 && filtered.length<=60 && !candidates.some(el=>selected(el)&&!options.includes(el)) &&
    [...groups].every(group=>chosen.get(group)===1));
  const quantities=writable?all('input[type="number"],input[class*="amount" i],input[class*="count" i],input[name="quantity"],[class*="quantity" i] input,[class*="count" i] input,[class*="amount" i] input').filter(el=>['text','number','tel'].includes(el.type)):[];
  const quantity=quantities.length===1 && /^[1-9]\d{0,2}$/.test(quantities[0].value)?Number(quantities[0].value):null;
  const actions= writable ? list('button,[role=button],a#J_LinkBasket,[class*="addToCart" i],[class*="addCart" i],#J_LinkBasket')
    .filter(el=>/^(?:加入购物车|加购物车|加购|add to cart)$/i.test(tag(el)) && !el.closest('form,[disabled],[aria-disabled=true]') && !el.querySelector('a[href],button') && (!el.hasAttribute('href')||['#','javascript:void(0);','javascript:void(0)'].includes(el.getAttribute('href')))) : [];
  const canAdd=writable && actions.length===1 && ready && quantity!==null;
  const signature= JSON.stringify([variants,options.map(el=>el.getAttribute('data-sku-id')||el.getAttribute('data-value')),
    quantity,canAdd]);
  if (tool==='site_variant'||tool==='site_add_to_cart') {
    if(!writable || expected?.signature!==signature || productId!==expected?.productId)return fail('需要商品页加购授权，或规格已改变，请重新核对。');
    const add=tool==='site_add_to_cart';
    if(add && (!canAdd || !expected.canAdd || p.productId!==productId||actions.length!==1))return fail('商品编号或加购按钮不唯一，停止操作。');
    const target=add?actions[0]:options[p.ref-1];
    if(!target || !V(target))return fail('没有可见的目标。');
    const r=target.getBoundingClientRect(), hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    if(!target.contains(hit)||hit.closest('a[href],button,[role=button]') && hit.closest('a[href],button,[role=button]')!==target)
      return fail('目标被遮挡或嵌套其他操作。');
    if(!fresh())return fail('授权过期。');
    target.click();
    return done({clickDispatched:true,verified:false,message:'已点击，结果待核对。不要直接重试。'});
  }
  if(tool!=='site_read')return fail('不支持此操作。');
  const lines=[];
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  for(let i=0,n;i<18000 && (n=walker.nextNode()) && lines.length<210;i++){
    const el=n.parentElement;
    if(!el||!norm(n.data)||el.closest('script,style,noscript,template,form,textarea,select,input,[contenteditable],[role=textbox],[autocomplete],pre,code,svg,canvas,[data-private]'))continue;
    const range=document.createRange();range.selectNodeContents(n);
    const r=range.getBoundingClientRect();
    if(r.width && r.height && r.bottom>0&&r.y<innerHeight&&r.right>0&&r.x<innerWidth&&V(el)) lines.push(text(n.data,250));
  }
  return done({origin,title:text(document.title),text:lines.join('\n').slice(0,6000),
    links:links.map(({origin,label},i)=>({ref:i+1,origin,label})),hasSearch:!!searchBase(),
    productId:product?productId:null,variants,quantity,canAdd,
    diag:{linksSkipped:skipped,addButtons:actions.length,variantsReady:ready,quantityInputs:quantities.length,
      optionShape:options.slice(0,2).map(el=>{const out=[];for(let n=el,i=0;n&&n!==document.body&&i<4;n=n.parentElement,i++)out.push([n.tagName,String(n.className).slice(0,90),n.getAttribute('aria-checked')??n.getAttribute('aria-selected')]);return out;})},
    _private:{href:location.href,form:searchBase()?.url.pathname??null,searchOrigin:searchBase()?.url.origin??null,links,productId,signature,canAdd}});
}
