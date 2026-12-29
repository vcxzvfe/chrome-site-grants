import {test} from 'node:test';
import assert from 'node:assert/strict';
import {active,buildGrants,publicGrant,siteInfo,deadline,SHOP_ORIGINS,shoppingSite} from '../extension/policy.js';

const origin='https://s.taobao.com';
const req={origin,duration:'24h',mode:'browse'};
test('five fixed windows and calendar month clamped to local month end',()=>{
  const now=new Date(2024,0,31,15,46).getTime();
  for(const [d,h] of [['24h',24],['48h',48],['72h',72],['7d',168],['14d',336]]){
    assert.equal(deadline(d,now),now+h*3600000);
  }
  assert.equal(deadline('1mo',now),new Date(2024,1,29,15,46).getTime());
  assert.equal(deadline('1mo',new Date(2025,0,31).getTime()),new Date(2025,1,28).getTime());
  assert.throws(()=>deadline('forever'));
});
test('exact origin, default HTTPS only, sensitive and local destinations denied',()=>{
  for(const url of ['http://demo.example','https://demo.example:3000','https://*.taobao.com','https://pay.taobao.com',
    'https://localhost','https://192.168.1.2','https://[::1]','https://user:pass@test.test','chrome://extensions',
    'https://chatgpt.com','https://test.local','https://login.shop.test'])assert.equal(siteInfo(url),null,url);
  assert.equal(siteInfo(origin+'/foo').pattern,origin+'/*');
  assert.equal(siteInfo('https://item.taobao.com.example.org').cart,false);
  assert.throws(()=>buildGrants(req,'https://item.taobao.com'));
});
test('user-checked related origins only, product-only cart mode, no token in public view',()=>{
  const gs=buildGrants({...req,mode:'cart',additionalOrigins:SHOP_ORIGINS},origin);
  assert.equal(gs.length,4);
  assert.deepEqual(gs.map(g=>g.mode),['browse','cart','cart','browse']);
  assert.throws(()=>buildGrants({...req,additionalOrigins:['https://evil.test']},origin));
  assert.throws(()=>buildGrants({...req,origin:'https://www.test',additionalOrigins:SHOP_ORIGINS},'https://www.test'));
  assert.equal(publicGrant(gs[0]).token,undefined);
  assert.notEqual(gs[0].token,buildGrants(req,origin)[0].token);
});
test('expiry is exclusive even before an alarm, clock rollback and invalid records fail closed',()=>{
  const [g]=buildGrants(req,origin);
  assert.ok(active(g,g.issuedAt));
  assert.ok(active(g,g.expiresAt-1));
  assert.ok(!active(g,g.issuedAt-1));
  assert.ok(!active(g,g.expiresAt));
  assert.ok(!active({...g,expiresAt:g.expiresAt+40*86400000}));
  assert.ok(!active({...g,mode:'cart'}));
  assert.ok(!active({...g,token:''}));
});
test('shopping group matcher denies invalid, login and untrusted origins',()=>{
  for(const url of [null,'%%%','http://taobao.com','https://login.taobao.com','https://xtaobao.com','https://taobao.com.demo.org'])
    assert.equal(shoppingSite(url),false);
  assert.equal(shoppingSite('https://www.taobao.com'),true);
});
