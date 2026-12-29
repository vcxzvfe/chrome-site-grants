import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {root} from './install-host.mjs';
const version=JSON.parse(readFileSync(join(root,'package.json'))).version;
const installed=join(homedir(),'.codex/plugins/cache/site-grants-local/site-grants',version);
const server=JSON.parse(readFileSync(join(installed,'mcp.json'))).mcpServers['site-grants'];
const expand=s=>s.replaceAll('${PLUGIN_ROOT}',installed);
for(const f of ['tools.mjs','mcp.mjs','bridge.mjs']){
  assert.deepEqual(readFileSync(join(installed,'src',f)),readFileSync(join(root,'src',f)),'outdated plugin file: '+f);
}
const client=new Client({name:'site-grants-plugin-check',version});
try{
  await client.connect(new StdioClientTransport({command:server.command,args:server.args.map(expand),cwd:expand(server.cwd)}));
  const tools=(await client.listTools()).tools.map(t=>t.name);
  const status=await client.callTool({name:'site_status',arguments:{}});
  assert.ok(!status.isError);
  console.log({version,pluginReady:true,tools,chromeConnected:JSON.parse(status.content[0].text).connected});
}finally{await client.close();}
