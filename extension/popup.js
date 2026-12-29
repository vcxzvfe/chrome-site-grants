import { deadline, SHOP_ORIGINS, siteInfo, shoppingSite } from './policy.js';

const $ = selector => document.querySelector(selector);
const form = $('#access');
const clear = $('#clear');
const grants = $('#grants');
const extras = $('#extras');
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

let current;
let tabId;
let busy = false;
let knownGrants = [];
let stateVersion = 0;
let clearTimer;
let expiryTimer;

function host(origin) {
  return new URL(origin).host;
}

function text(element, value) {
  element.textContent = value;
  element.hidden = !value;
}

function notice(message = '', error = false) {
  const node = $('#notice');
  node.dataset.error = String(error);
  text(node, message);
  if (message) node.scrollIntoView({ block: 'nearest' });
}

function selectedSites() {
  return [current, ...Array.from(extras.querySelectorAll('input:checked'), input => siteInfo(input.value))];
}

function updateSelection() {
  if (!current) return;
  const selected = selectedSites();
  const canShop = selected.some(site => site.cart);
  const browse = $('input[value="browse"]');
  const cart = $('input[value="cart"]');
  cart.disabled = !canShop;
  if (!canShop) browse.checked = true;
  const supplemental = selected.length - 1;
  text($('#selected'), supplemental ? '另选 ' + supplemental + ' 个' : '');
  const buying = cart.checked;
  const scope = buying
    ? '可浏览与搜索，仅在所选商品页允许选规格和加购物车。不能下单或支付。'
    : '可读页面可见内容、滚动、站内搜索和打开商品链接。';
  $('#scope').textContent = !canShop && !$('#related').hidden
    ? scope + ' 勾选商品页后可启用加购。'
    : scope;
  for (const input of extras.querySelectorAll('input')) {
    const site = siteInfo(input.value);
    input.parentElement.querySelector('small').textContent =
      site.cart ? (buying && input.checked ? '可加购' : '商品页') : '仅浏览';
  }
  const expires = deadline(form.elements.duration.value);
  const updating = knownGrants.some(g => selected.some(site => site.origin === g.origin));
  const verb = updating ? '更新授权' : '授权';
  $('#grant').textContent = verb + ' ' + selected.length + ' 个网站至 ' + dateFormat.format(expires);
  $('#grant').disabled = busy;
}

async function readCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  current = tab?.url && Number.isInteger(tab.id) ? siteInfo(tab.url) : null;
  if (!current) {
    $('#site').textContent = '当前页面无法授权';
    text($('#unavailable'), '请在支持的 HTTPS 网站打开此扩展。已有授权可在下方管理。');
    return;
  }
  tabId = tab.id;
  $('#site').textContent = host(current.origin);
  $('#site').title = current.origin;
  if (shoppingSite(current.origin)) {
    for (const origin of SHOP_ORIGINS) {
      if (origin === current.origin || !siteInfo(origin)) continue;
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = origin;
      label.append(input, document.createTextNode(host(origin)), document.createElement('small'));
      extras.append(label);
    }
    $('#related').hidden = !extras.childElementCount;
  }
  form.hidden = false;
  updateSelection();
}

function renderGrants() {
  clearTimeout(expiryTimer);
  const now = Date.now();
  knownGrants = knownGrants.filter(g => g.expiresAt > now).sort((a, b) => a.expiresAt - b.expiresAt);
  const here = knownGrants.find(g => g.origin === current?.origin);
  text($('#currentGrant'), here ? dateFormat.format(here.expiresAt) + ' 到期' : '');
  $('#count').textContent = String(knownGrants.length);
  clear.hidden = knownGrants.length === 0;
  text($('#empty'), knownGrants.length ? '' : '暂无有效授权');
  grants.replaceChildren();
  for (const grant of knownGrants) {
    const row = document.createElement('li');
    row.dataset.origin = grant.origin;
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.dir = 'ltr';
    title.textContent = host(grant.origin);
    title.title = grant.origin;
    const detail = document.createElement('p');
    detail.className = 'help';
    const mode = grant.mode === 'cart' ? '浏览与加购' : '浏览与搜索';
    detail.textContent = mode + ' · ' + dateFormat.format(grant.expiresAt) + ' 到期';
    const revoke = document.createElement('button');
    revoke.className = 'link revoke';
    revoke.type = 'button';
    revoke.textContent = '撤销';
    revoke.disabled = busy;
    revoke.setAttribute('aria-label', '撤销 ' + title.textContent);
    revoke.addEventListener('click', () => run(async () => {
      await request({ type: 'revoke', origin: grant.origin });
      return '已撤销 ' + title.textContent;
    }));
    info.append(title, detail);
    row.append(info, revoke);
    grants.append(row);
  }
  if (knownGrants.length) {
    expiryTimer = setTimeout(renderGrants, Math.min(knownGrants[0].expiresAt - now + 20, 2 ** 31 - 1));
  }
  updateSelection();
}

async function request(message) {
  const reply = await chrome.runtime.sendMessage(message);
  if (!reply?.ok) throw new Error(reply?.error || '扩展服务未响应，请重新打开弹窗。');
  return reply;
}

async function refresh() {
  const version = ++stateVersion;
  try {
    const state = await request({ type: 'state' });
    if (version !== stateVersion) return;
    const online = Boolean(state.connected);
    $('#connection').dataset.online = String(online);
    $('#connection').textContent = online ? '主机在线' : '主机离线';
    $('#reconnect').hidden = online;
    text($('#connectionError'), online ? '' : state.lastError || '主机连接后，MCP 才能使用已授权的网站。');
    knownGrants = state.grants;
    renderGrants();
  } catch (error) {
    if (version !== stateVersion) return;
    $('#connection').dataset.online = 'false';
    $('#connection').textContent = '连接失败';
    $('#reconnect').hidden = false;
    text($('#connectionError'), error.message);
    if (!knownGrants.length) text($('#empty'), '暂时无法读取授权');
  }
}

function resetClear() {
  clearTimeout(clearTimer);
  clearTimer = undefined;
  clear.textContent = '全部撤销';
}

async function run(operation) {
  if (busy) return;
  busy = true;
  resetClear();
  notice();
  for (const element of document.querySelectorAll('button, fieldset, #extras input')) element.disabled = true;
  try {
    notice(await operation());
  } catch (error) {
    notice(error.message || '操作失败，请稍后重试。', true);
  } finally {
    busy = false;
    for (const element of document.querySelectorAll('button, fieldset, #extras input')) element.disabled = false;
    updateSelection();
    await refresh();
  }
}

form.addEventListener('change', () => {
  notice();
  resetClear();
  updateSelection();
});
form.addEventListener('submit', event => {
  event.preventDefault();
  if (!current || busy) return;
  const selected = selectedSites();
  const message = {
    type: 'grant', tabId, origin: current.origin,
    mode: form.elements.mode.value, duration: form.elements.duration.value,
    additionalOrigins: selected.slice(1).map(site => site.origin)
  };
  run(async () => {
    // Chrome requires a direct user gesture. Do not await another API before this call.
    const accepted = await chrome.permissions.request({ origins: selected.map(site => site.pattern) });
    if (!accepted) throw new Error('未授予 Chrome 网站权限，授权未更改。');
    await request(message);
    return '已为 ' + selected.length + ' 个网站保存授权。';
  });
});
clear.addEventListener('click', () => {
  if (!clearTimer) {
    clear.textContent = '确认全部撤销';
    clearTimer = setTimeout(resetClear, 4000);
    return;
  }
  run(async () => {
    await request({ type: 'clear' });
    return '所有授权已撤销。';
  });
});
$('#reconnect').addEventListener('click', () => run(async () => {
  await request({ type: 'reconnect' });
  return '';
}));

readCurrentTab().catch(error => {
  $('#site').textContent = '未能识别当前网站';
  text($('#unavailable'), error.message);
}).finally(refresh);
setInterval(() => {
  if (!busy && !document.hidden) refresh();
}, 15000);
