import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, isAbsolute } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { buildMarketplace } from '../scripts/chatgpt-package.mjs';

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const wrapper = fileURLToPath(new URL('../scripts/chatgpt-read-only.sh', import.meta.url));
function tempHome(t) {
  const root = mkdtempSync(join(process.platform === 'darwin' ? '/private/tmp' : tmpdir(), 'site-grants-chatgpt-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  return root;
}

async function getTools(launch, home, {readOnly = false} = {}) {
  const client = new Client({ name: 'site-grants-package-test', version: '1.0.0' });
  const transport = new StdioClientTransport({...launch, env:{HOME:home}});
  try {
    await client.connect(transport);
    const status = await client.callTool({name:'site_status', arguments:{}});
    assert.equal(JSON.parse(status.content[0].text).connected, false);
    if (readOnly) {
      // Calling a write tool directly must fail before argument parsing or IPC.
      const denied = await client.callTool({name:'site_add_to_cart', arguments:{}});
      assert.equal(denied.isError, true);
      assert.match(denied.content[0].text, /Tool site_add_to_cart not found/);
    }
    return (await client.listTools()).tools;
  } finally {
    await client.close();
  }
}

test('ChatGPT marketplace ships a self-contained local stdio MCP', async t => {
  const home = tempHome(t);
  const dir = buildMarketplace(join(home, 'Local marketplace'));
  const catalog = readJson(join(dir, '.agents/plugins/marketplace.json'));
  const entry = catalog.plugins[0];
  assert.equal(entry.source.source, 'local');
  const plugin = join(dir, entry.source.path);
  const manifest = readJson(join(plugin, 'plugin.json'));
  assert.equal(manifest.name, entry.name);
  assert.equal(manifest.extensions['com.openai'].requires_local_executor, true);
  assert.equal(existsSync(join(plugin, 'src/native.mjs')), false);
  assert.equal(existsSync(join(plugin, 'node_modules/playwright-core')), false);
  const server = readJson(join(plugin, 'mcp.json')).mcpServers[entry.name];
  assert.equal(server.type, 'stdio');
  assert.ok(isAbsolute(server.command));
  const expand = name => name.replaceAll('${PLUGIN_ROOT}', () => plugin);
  const tools = await getTools({
    command:server.command, args:server.args.map(expand), cwd:expand(server.cwd)
  }, home);
  assert.deepEqual(tools.map(t => t.name).sort(), [
    'site_add_to_cart', 'site_follow', 'site_read', 'site_scroll',
    'site_search', 'site_status', 'site_tabs', 'site_variant'
  ]);
  assert.throws(() => buildMarketplace(home), /unrecognized/);
});

test('optional private tunnel wrapper lists only read tools and rejects extra flags', async t => {
  const home = tempHome(t);
  const tools = await getTools({command:wrapper, args:[], cwd:home}, home, {readOnly:true});
  assert.deepEqual(tools.map(t => t.name).sort(), ['site_read', 'site_status', 'site_tabs']);
  for (const tool of tools) assert.equal(tool.annotations?.readOnlyHint, true);
  const rejected = spawnSync(wrapper, ['--other-option'], {env:{HOME:home}});
  assert.equal(rejected.status, 64);
});
