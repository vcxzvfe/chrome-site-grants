export const SHOP_ORIGINS = Object.freeze([
  'https://s.taobao.com', 'https://item.taobao.com', 'https://detail.tmall.com', 'https://cart.taobao.com'
]);
export const SEARCH_ORIGIN=SHOP_ORIGINS[0];
export function shoppingSite(origin){
  const info=siteInfo(origin);
  return !!info && (SHOP_ORIGINS.includes(info.origin) || /(^|\.)(taobao|tmall)\.com$/.test(new URL(info.origin).hostname));
}
const PRODUCTS = new Set(['https://item.taobao.com', 'https://detail.tmall.com']);
const blocked = /(^|\.)(?:auth|oauth|login|sso|passport|signin|accounts?|checkout|cashier|payments?|pay|billing|wallet|bank|alipay|secure|identity|admin|verify|captcha|password|mail|localhost|local|internal|lan|home|onion|arpa)(?:\.|$)/i;
export function siteInfo(value) {
  try {
    const u = new URL(value);
    const h = u.hostname;
    if (u.protocol !== 'https:' || u.port || u.username || u.password ||
      blocked.test(h) || !/^(?:[a-z0-9][a-z0-9-]*\.)+[a-z][a-z0-9-]+$/i.test(h) ||
      h.includes('xn--') || h.endsWith('.googleusercontent.com') ||
      ['chromewebstore.google.com','chrome.google.com','claude.ai','chatgpt.com'].some(n => h === n || h.endsWith('.'+n))) return null;
    return {origin:u.origin,pattern:u.origin+'/*',cart:PRODUCTS.has(u.origin)};
  } catch {return null;}
}
export function deadline(duration, now=Date.now()) {
  const hours = new Map([['24h',24], ['48h',48], ['72h',72], ['7d',168], ['14d',336]]);
  if(hours.has(duration)) return now + hours.get(duration)*3600000;
  if(duration!=='1mo') throw new Error('请选择有效的时长');
  const d = new Date(now);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth()+1);
  const last = new Date(d.getFullYear(), d.getMonth()+1, 0).getDate();
  d.setDate(Math.min(day,last));
  return d.getTime();
}
export function active(g, now=Date.now()) {
  const info=siteInfo(g?.origin);
  return !!info && info.origin===g.origin && (g.mode==='browse'||(g.mode==='cart' && info.cart)) &&
    Number.isSafeInteger(g.issuedAt) && Number.isSafeInteger(g.expiresAt) &&
    g.issuedAt<=now && now<g.expiresAt && g.expiresAt-g.issuedAt<=32*86400000 &&
    typeof g.token==='string' && g.token.length===36;
}
export function buildGrants(req, url, now=Date.now()) {
  const current=siteInfo(url);
  if (!current || current.origin!==req.origin) throw new Error('页面已切换，请重新打开弹窗');
  const extra=req.additionalOrigins??[];
  const inShop=shoppingSite(current.origin);
  if (!Array.isArray(extra) || extra.length>SHOP_ORIGINS.length ||
    (extra.length && !inShop) || extra.some(x=>!SHOP_ORIGINS.includes(x)) ||
    !['browse','cart'].includes(req.mode)) throw new Error('授权范围无效');
  const origins=[...new Set([current.origin,...extra])];
  return origins.map(origin=>{
    const info=siteInfo(origin);
    if (!info) throw new Error('该站点不支持授权');
    return { origin, mode:req.mode==='cart' && info.cart?'cart':'browse', issuedAt:now,
      expiresAt:deadline(req.duration,now),token:crypto.randomUUID() };
  });
}
export const publicGrant=({origin,mode,expiresAt})=>({origin,mode,expiresAt});
