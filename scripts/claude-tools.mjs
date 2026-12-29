// Update only explicit Claude Code tool names. No wildcard rules, no project trust changes.
import {readFileSync,lstatSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {root,nodePath} from './install-host.mjs';

const names=['site_status','site_tabs','site_read','site_scroll','site_search','site_follow','site_variant','site_add_to_cart']
  .map(n=>'mcp__site-grants__'+n);
const [action,...extra]=process.argv.slice(2);
if(!['--enable','--remove','--check'].includes(action)||extra.length)
  throw Error('Usage: node scripts/claude-tools.mjs --enable | --remove | --check');
const settings=join(homedir(),'.claude','settings.json');
const stat=lstatSync(settings);
if(!stat.isFile()||stat.uid!==process.getuid())throw Error('Expected user settings');
const original=readFileSync(settings,'utf8');
const data=JSON.parse(original);
const allow=data.permissions?.allow??[];
if(!Array.isArray(allow))throw Error('Unexpected permission format');
const before=names.filter(n=>allow.includes(n));
if(action==='--enable'){
  const server=JSON.parse(readFileSync(join(homedir(),'.claude.json'),'utf8')).mcpServers?.['site-grants'];
  if(server?.type!=='stdio'||server.command!==nodePath||server.args?.length!==1||server.args[0]!==join(root,'src/mcp.mjs'))
    throw Error('Expected local Site Grants server registration');
}
const next=action==='--enable'?[...allow,...names.filter(n=>!allow.includes(n))]:
  action==='--remove'?allow.filter(n=>!names.includes(n)):allow;
if(next.length!==allow.length){
  const eol=original.includes('\r\n')?'\r\n':'\n';
  const indent=original.match(/\n([ \t]+)"/)?.[1]??'';
  const serialize=obj=>JSON.stringify(obj,null,indent).replaceAll('\n',eol);
  if(serialize(data)!==original.trim())throw Error('Nonstandard settings file, refusing to reformat');
  data.permissions??={};
  data.permissions.allow=next;
  const tmp=settings+'.'+randomUUID();
  writeFileSync(tmp,original.replace(original.trim(),()=>serialize(data)),{mode:stat.mode&0o777,flag:'wx'});
  if(readFileSync(settings,'utf8')!==original){unlinkSync(tmp);throw Error('Settings changed during update');}
  renameSync(tmp,settings);
}
console.log({matchedBefore:before.length,matchedAfter:names.filter(n=>next.includes(n)).length});
