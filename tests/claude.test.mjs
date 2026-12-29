import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync} from 'node:fs';
import {root,nodePath} from '../scripts/install-host.mjs';

for(const [space,eol] of [[2,'\n'],[4,'\r\n'],['\t','\n'],[0,'\n']]){
 test('Claude exact names round-trip user settings, indent '+space+' eol '+eol.length,t=>{
  const home=mkdtempSync('/private/tmp/sg-claude-');
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  mkdirSync(join(home,'.claude'));
  const settings=join(home,'.claude/settings.json');
  const data={permissions:{allow:['Read'],deny:['ignored'],ask:['keep']},other:'中文 $&'};
  const original=JSON.stringify(data,null,space).replaceAll('\n',eol)+eol;
  writeFileSync(settings,original);
  const run=a=>spawnSync(process.execPath,[join(root,'scripts/claude-tools.mjs'),a],{encoding:'utf8',env:{HOME:home}});
  assert.notEqual(run('--enable').status,0);
  assert.equal(readFileSync(settings,'utf8'),original);
  writeFileSync(join(home,'.claude.json'),JSON.stringify({mcpServers:{
    'site-grants':{type:'stdio',command:nodePath,args:[join(root,'src/mcp.mjs')]}}}));
  for(let i=0;i<2;i++)assert.equal(run('--enable').status,0);
  const copy=JSON.parse(readFileSync(settings));
  assert.equal(copy.permissions.allow.length,9);
  for(const tool of copy.permissions.allow.slice(1))assert.match(tool,/^mcp__site-grants__site_[a-z_]+$/);
  assert.deepEqual(copy.permissions.deny,data.permissions.deny);
  assert.deepEqual(copy.permissions.ask,data.permissions.ask);
  assert.equal(run('--remove').status,0);
  assert.equal(readFileSync(settings,'utf8'),original);
 });
}
