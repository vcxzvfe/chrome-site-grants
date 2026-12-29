import {existsSync,readFileSync} from 'node:fs';
import {paths,id} from './install-host.mjs';
import {callExtension} from '../src/bridge.mjs';
const {registration,shim}=paths();
const registered=existsSync(registration)&&existsSync(shim)&&JSON.parse(readFileSync(registration)).allowed_origins?.[0]==='chrome-extension://'+id+'/';
const health={id,registered,connected:false};
try {
 const r=await callExtension('site_status',{}, {timeoutMs:3200});
 health.connected=r.ok&&r.data.connected;
 health.grants=r.data?.grants?.length;
 if(!r.ok)health.error=r.error;
} catch(e) { health.error=e.message; }
console.log(JSON.stringify(health,null,2));
if(!registered || !health.connected)process.exitCode=1;
