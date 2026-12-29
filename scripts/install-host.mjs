import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,lstatSync,existsSync,mkdirSync,unlinkSync,realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {socketPath,validateHome} from '../src/bridge.mjs';

export const root=fileURLToPath(new URL('../',import.meta.url));
const manifest=JSON.parse(readFileSync(join(root,'extension/manifest.json')));
export const id=createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32).replace(/./g,c=>String.fromCharCode(97+parseInt(c,16)));
export const name='com.sitegrants.chrome';
export const chromeDir=join(homedir(),'Library/Application Support/Google/Chrome');
const quoted=s=>"'"+s.replaceAll("'","'\\''")+"'";
export const nodePath=['/opt/homebrew/bin/node','/usr/local/bin/node'].find(p=>existsSync(p)&&realpathSync(p)===realpathSync(process.execPath))??process.execPath;

export function paths(profile=chromeDir){
  const dir=dirname(socketPath());
  return {dir,shim:join(dir,'chrome-host'),registration:join(profile,'NativeMessagingHosts',name+'.json')};
}
function writeOwned(file,data,mode){
  const tmp=file+'.'+randomUUID();
  writeFileSync(tmp,data,{mode,flag:'wx'});
  renameSync(tmp,file);
}
export function install(profile=chromeDir,remove=false){
  const {dir,shim,registration}=paths(profile);
  validateHome(socketPath(),true);
  const marker='# Site Grants native launcher v1';
  const source='chrome-extension://'+id+'/';
  const reg={name,description:'Site Grants · 本地 Chrome MCP',type:'stdio',path:shim,allowed_origins:[source]};
  const launcher=['#!/bin/sh',marker,'set -eu','umask 077','[ "$'+'{1:-}" = '+quoted(source)+' ] || exit 64',
    'unset NODE_OPTIONS NODE_PATH','export SITE_GRANTS_HOME='+quoted(dir),
    'exec '+quoted(nodePath)+' '+quoted(join(root,'src/native.mjs')),''].join('\n');
  for (const file of [registration,shim]){
    const stat=lstatSync(file,{throwIfNoEntry:false});
    if(!stat) continue;
    if(!stat.isFile()||stat.uid!==process.getuid())throw Error('Unexpected owner or link at '+file);
    const data=readFileSync(file,'utf8');
    if(file===shim ? !data.startsWith('#!/bin/sh\n'+marker+'\n') : JSON.stringify(JSON.parse(data))!==JSON.stringify(reg))
      throw Error('Refusing to replace unrecognized file '+file);
  }
  if(remove){
    for(const f of [registration,shim])if(existsSync(f))unlinkSync(f);
  }else{
    mkdirSync(dirname(registration),{recursive:true,mode:0o700});
    writeOwned(shim,launcher,0o700);
    writeOwned(registration,JSON.stringify(reg,null,2)+'\n',0o600);
  }
  return {id,registration,extension:join(root,'extension'),removed:remove};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.platform!=='darwin'||process.argv.slice(2).some(a=>a!=='--remove'))throw Error('macOS: node scripts/install-host.mjs [--remove]');
  console.log(install(chromeDir,process.argv.includes('--remove')));
}
