import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export const TIMEOUT_MS = 12_000;
export const MAX_BYTES = 512 * 1024;
const tools = new Set([
  'site_status', 'site_tabs', 'site_read', 'site_scroll', 'site_search',
  'site_follow', 'site_variant', 'site_add_to_cart',
]);
const offline = 'Chrome 扩展未连接，请在 Chrome 中打开「时窗」并重新连接。';
const timedOut = 'Chrome 操作超时。页面可能已经变化，请先核对结果，避免重复操作。';

export function socketPath() {
  let home = process.env.SITE_GRANTS_HOME ?? join(homedir(), '.chrome-site-grants');
  if (!isAbsolute(home)) throw new Error('SITE_GRANTS_HOME 必须是绝对路径。');
  home = resolve(home);
  // macOS aliases shared by os.tmpdir() and local development tools.
  if (process.platform === 'darwin' && /^\/(tmp|var)\//.test(home)) home = '/private' + home;
  const path = join(home, 'bridge.sock');
  if (Buffer.byteLength(path) > 103) throw new Error('本地连接路径过长，请缩短 SITE_GRANTS_HOME。');
  return path;
}

// Never chmod a directory supplied by a caller. Reject links in its ancestry too.
export function validateHome(path, create = false) {
  const home = dirname(path);
  if (realpathSync.native(dirname(home)) !== dirname(home)) throw new Error('本地连接目录的父路径含符号链接。');
  if (create) {
    try { mkdirSync(home, { mode: 0o700 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const stat = lstatSync(home);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700) {
    throw new Error('本地连接目录须由当前用户独占，权限为 0700，且不能是符号链接。');
  }
}

export function socketStat(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && (!stat.isSocket() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600)) {
    throw new Error('本地连接文件不安全，已拒绝访问。');
  }
  return stat;
}

export function validateRequest(msg) {
  if (!msg || typeof msg.id !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(msg.id) ||
      Object.keys(msg).length !== 3 || !tools.has(msg.tool) ||
      !msg.args || typeof msg.args !== 'object' || Array.isArray(msg.args)) {
    throw new Error('只支持已登记的站点工具与对象参数。');
  }
}

export function validateReply(msg, expected) {
  if (msg && msg.id === expected) {
    if (msg.ok === true && Object.hasOwn(msg, 'data')) return { id: expected, ok: true, data: msg.data };
    if (msg.ok === false && typeof msg.error === 'string') return { id: expected, ok: false, error: msg.error };
  }
  throw new Error('浏览器返回了无效响应。');
}

// Same wire format on both sides. macOS is little-endian on all supported CPUs.
export function frame(message) {
  const json = JSON.stringify(message);
  const n = Buffer.byteLength(json);
  if (n > MAX_BYTES) throw new Error('单条消息不能超过 512 KiB。');
  const bytes = Buffer.allocUnsafe(n + 4);
  bytes.writeUInt32LE(n);
  bytes.write(json, 4);
  return bytes;
}

// No repeated concatenation when a long message arrives in many small chunks.
export function frameReader(onMessage) {
  const header = Buffer.alloc(4);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let body = null;
  let used = 0;
  return chunk => {
    let pos = 0;
    while (pos < chunk.length) {
      const buffer = body ?? header;
      const n = chunk.copy(buffer, used, pos, pos + buffer.length - used);
      used += n;
      pos += n;
      if (used !== buffer.length) continue;
      used = 0;
      if (body === null) {
        const size = header.readUInt32LE();
        if (!size || size > MAX_BYTES) throw new Error('消息长度无效。');
        body = Buffer.allocUnsafe(size);
      } else {
        body = null;
        const msg = JSON.parse(decoder.decode(buffer));
        if (onMessage(msg) === false) return;
      }
    }
  };
}

export async function callExtension(tool, args = {}, { timeoutMs = TIMEOUT_MS } = {}) {
  const request = { id: randomUUID(), tool, args };
  validateRequest(request);
  const packet = frame(request);
  const path = socketPath();
  try {
    validateHome(path);
    if (!socketStat(path)) throw new Error(offline);
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(offline);
    throw error;
  }

  return new Promise((resolve, reject) => {
    const client = createConnection({ path });
    const timer = setTimeout(() => finish(new Error(timedOut)), timeoutMs);
    let finished = false;
    function finish(error, response) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      client.destroy();
      if (error) reject(error);
      else resolve(response);
    }
    const read = frameReader(message => {
      finish(null, validateReply(message, request.id));
      return false;
    });
    client.once('connect', () => client.write(packet));
    client.on('data', chunk => {
      try { read(chunk); }
      catch { finish(new Error('本地连接返回了无效消息。')); }
    });
    client.once('error', () => finish(new Error(offline)));
    client.once('close', () => finish(new Error('Chrome 连接已关闭，请确认页面状态后再操作。')));
  });
}
