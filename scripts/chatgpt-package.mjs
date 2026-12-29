import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('..', import.meta.url));
const read = file => JSON.parse(readFileSync(join(project, file), 'utf8'));
const write = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const marker = '.built-by-site-grants';
const pluginName = 'site-grants';

function copyRuntime(root) {
  // Copy only the explicit runtime and the pinned production dependency tree.
  // Never copy Chrome state, user config, logs, dotfiles or test fixtures.
  mkdirSync(join(root, 'src'), {recursive:true});
  for (const file of ['mcp.mjs', 'tools.mjs', 'bridge.mjs']) {
    const source = join(project, 'src', file);
    if (!lstatSync(source).isFile()) throw new Error('Missing MCP module: ' + file);
    cpSync(source, join(root, 'src', file));
  }
  const lock = read('package-lock.json');
  for (const [location, meta] of Object.entries(lock.packages)) {
    if (!location || meta.dev) continue;
    if (!/^(?:node_modules\/(?:@[\w-]+\/)?[\w.-]+\/)*node_modules\/(?:@[\w-]+\/)?[\w.-]+$/.test(location)
        || location.split('/').some(x => x === '.' || x === '..') || meta.link)
      throw new Error('Unexpected lockfile location: ' + location);
    const source = join(project, location);
    if (!lstatSync(source).isDirectory() || read(location + '/package.json').version !== meta.version)
      throw new Error('Run npm ci before packaging: ' + location);
    cpSync(source, join(root, location), {recursive:true, filter:path => {
      const name = basename(path);
      if (path !== source && (name === 'node_modules' || name.startsWith('.'))) return false;
      if (lstatSync(path).isSymbolicLink()) throw new Error('Unexpected dependency link: ' + path);
      return true;
    }});
  }
}

export function buildMarketplace(destination = join(project, 'dist/chatgpt')) {
  destination = resolve(destination);
  if (existsSync(destination) && (!lstatSync(destination).isDirectory()
    || !existsSync(join(destination, marker)))) {
    throw new Error('Refusing to overwrite an unrecognized directory: ' + destination);
  }
  mkdirSync(dirname(destination), {recursive:true});
  const temp = mkdtempSync(join(dirname(destination), '.chatgpt-build-'));
  const pluginRoot = join(temp, 'plugins', pluginName);
  try {
    copyRuntime(pluginRoot);
    const manifest = read('chatgpt/plugin.json');
    manifest.version = read('package.json').version;
    const mcp = read('chatgpt/mcp.json');
    // GUI applications may not inherit a shell PATH containing Homebrew.
    const whichNode = ['/opt/homebrew/bin/node','/usr/local/bin/node']
      .find(p => existsSync(p) && realpathSync(p) === realpathSync(process.execPath));
    mcp.mcpServers[pluginName].command = whichNode ?? process.execPath;
    write(join(pluginRoot, 'plugin.json'), manifest);
    write(join(pluginRoot, 'mcp.json'), mcp);
    mkdirSync(join(temp, '.agents/plugins'), {recursive:true});
    write(join(temp, '.agents/plugins/marketplace.json'), read('chatgpt/marketplace.json'));
    writeFileSync(join(temp, marker), 'Generated local marketplace. Rebuild with scripts/chatgpt-package.mjs.\n');
    if (existsSync(destination)) rmSync(destination, {recursive:true});
    renameSync(temp, destination);
  } finally {
    if (existsSync(temp)) rmSync(temp, {recursive:true});
  }
  return destination;
}

if (resolve(process.argv[1] ?? '.') === fileURLToPath(import.meta.url)) {
  console.log('Built local marketplace at', buildMarketplace());
}
