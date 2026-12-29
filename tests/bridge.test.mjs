import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { callExtension, frame, frameReader, MAX_BYTES, socketPath } from '../src/bridge.mjs';

const native = fileURLToPath(new URL('../src/native.mjs', import.meta.url));
const options = { timeout: 5000 };

function temp(t) {
  const old = process.env.SITE_GRANTS_HOME;
  const dir = mkdtempSync(join(tmpdir(), 'grants-'));
  process.env.SITE_GRANTS_HOME = join(dir, 'home');
  t.after(() => {
    if (old === undefined) delete process.env.SITE_GRANTS_HOME;
    else process.env.SITE_GRANTS_HOME = old;
    rmSync(dir, { recursive: true, force: true });
  });
  return process.env.SITE_GRANTS_HOME;
}

function launch(t) {
  const host = spawn(process.execPath, [native], { cwd: tmpdir(), stdio: 'pipe' });
  const exit = once(host, 'exit');
  const logs = [];
  const queue = [];
  const waiters = [];
  host.stderr.on('data', chunk => logs.push(chunk));
  host.stdout.on('data', frameReader(msg => {
    if (waiters.length) waiters.shift()(msg);
    else queue.push(msg);
  }));
  host.stdin.on('error', () => {});
  t.after(async () => {
    if (host.exitCode === null && !host.signalCode) host.kill();
    await exit;
  });
  return {
    host, exit, queue,
    logs: () => Buffer.concat(logs).toString(),
    next: async () => queue.length ? queue.shift() : new Promise(resolve => waiters.push(resolve)),
  };
}

async function start(t) {
  const bridge = launch(t);
  for (let i = 0; i < 150; i++) {
    if (bridge.host.exitCode !== null) assert.fail('Native bridge exited before listen. ' + bridge.logs());
    if (existsSync(socketPath()) && (lstatSync(socketPath()).mode & 0o777) === 0o600) break;
    await delay(10);
  }
  assert.ok(existsSync(socketPath()));
  return bridge;
}

test('UTF-8 fragments and adjacent frames decode; malformed input is bounded', () => {
  const seen = [];
  const read = frameReader(msg => seen.push(msg));
  const data = [{ query: '授权✅' }, { x: true }];
  for (const byte of Buffer.concat(data.map(frame))) read(Buffer.from([byte]));
  assert.deepEqual(seen, data);
  const tooLarge = Buffer.alloc(4);
  tooLarge.writeUInt32LE(MAX_BYTES + 1);
  for (const value of [Buffer.alloc(4), tooLarge, Buffer.from([1, 0, 0, 0, 255]), Buffer.from([1, 0, 0, 0, 123])]) {
    assert.throws(() => frameReader(() => assert.fail())(value));
  }
});

test('concurrent clients receive only their own responses; clean exit removes socket', options, async t => {
  const home = temp(t);
  await assert.rejects(callExtension('site_status'), /未连接/);
  const { host, next, logs, exit } = await start(t);
  assert.equal(lstatSync(home).mode & 0o777, 0o700);
  assert.equal(lstatSync(socketPath()).mode & 0o777, 0o600);
  const first = callExtension('site_read', { tabId: 15 });
  const second = callExtension('site_tabs');
  const requests = [await next(), await next()];
  const a = requests.find(m => m.tool === 'site_read');
  const b = requests.find(m => m.tool === 'site_tabs');
  assert.notEqual(a.id, b.id);
  assert.deepEqual(a.args, { tabId: 15 });
  const reply = Buffer.concat([
    frame({ id: randomUUID(), ok: true, data: 'stale' }),
    frame({ id: b.id, ok: false, error: '已撤销' }),
    frame({ id: a.id, ok: true, data: { text: '仅限测试' }, ignored: 42 }),
  ]);
  host.stdin.write(reply.subarray(0, 2));
  await delay(5);
  host.stdin.write(reply.subarray(2));
  const [ra, rb] = await Promise.all([first, second]);
  assert.deepEqual(ra, { id: ra.id, ok: true, data: { text: '仅限测试' } });
  assert.deepEqual(rb, { id: rb.id, ok: false, error: '已撤销' });
  assert.notEqual(ra.id, rb.id);
  host.stdin.end();
  assert.equal((await exit)[0], 0);
  assert.equal(logs(), '');
  assert.equal(existsSync(socketPath()), false);
});

test('no grant, script or unknown calls through either side of the socket', options, async t => {
  temp(t);
  const { queue } = await start(t);
  for (const tool of ['grant', 'site_revoke', 'javascript', 'constructor', 'site_read ']) {
    await assert.rejects(callExtension(tool), /已登记/);
    const peer = createConnection({ path: socketPath() });
    const closed = once(peer, 'close');
    peer.write(frame({ tool, id: randomUUID(), args: {} }));
    await closed;
  }
  await assert.rejects(callExtension('site_search', []), /已登记/);
  await assert.rejects(callExtension('site_search', { query: 'x'.repeat(MAX_BYTES) }), /512/);
  assert.deepEqual(queue, []);
});

test('connection timeout, then valid call, then Chrome exits during a call', options, async t => {
  temp(t);
  const { host, next, exit } = await start(t);
  const expired = assert.rejects(callExtension('site_scroll', {}, { timeoutMs: 100 }), /超时/);
  const old = await next();
  await expired;
  const pending = callExtension('site_status');
  const fresh = await next();
  host.stdin.write(frame({ id: old.id, ok: true, data: 'late response' }));
  host.stdin.write(frame({ id: fresh.id, ok: true, data: 1 }));
  assert.equal((await pending).data, 1);
  const last = assert.rejects(callExtension('site_status'), /已关闭|未连接/);
  await next();
  host.stdin.end();
  await last;
  await exit;
});

test('refuses linked, unprotected, and non-socket paths without modifying files', options, async t => {
  const home = temp(t);
  const target = home + '-elsewhere';
  mkdirSync(target, { mode: 0o700 });
  symlinkSync(target, home);
  assert.equal((await launch(t).exit)[0], 1);
  await assert.rejects(callExtension('site_tabs'), /符号链接/);
  rmSync(home);
  mkdirSync(home);
  chmodSync(home, 0o755);
  assert.equal((await launch(t).exit)[0], 1);
  assert.equal(lstatSync(home).mode & 0o777, 0o755);
  chmodSync(home, 0o700);
  const marker = join(target, 'marker');
  writeFileSync(marker, 'unchanged');
  symlinkSync(marker, socketPath());
  assert.equal((await launch(t).exit)[0], 1);
  await assert.rejects(callExtension('site_status'), /不安全/);
  assert.equal(readFileSync(marker, 'utf8'), 'unchanged');
  rmSync(socketPath());
  writeFileSync(socketPath(), 'unchanged');
  assert.equal((await launch(t).exit)[0], 1);
  assert.equal(readFileSync(socketPath(), 'utf8'), 'unchanged');
  process.env.SITE_GRANTS_HOME = 'relative';
  assert.throws(socketPath, /绝对路径/);
});

test('second profile cannot replace a live socket; stale socket recovers after crash', options, async t => {
  temp(t);
  const active = await start(t);
  const before = lstatSync(socketPath()).ino;
  const duplicate = launch(t);
  assert.equal((await duplicate.exit)[0], 1);
  assert.equal(lstatSync(socketPath()).ino, before);
  const query = callExtension('site_status');
  const { id } = await active.next();
  active.host.stdin.write(frame({ id, ok: true, data: 'first' }));
  assert.equal((await query).data, 'first');
  active.host.kill('SIGKILL');
  await active.exit;
  assert.equal(existsSync(socketPath()), true);
  const fresh = launch(t);
  // Wait for the new process before making a call against its socket.
  for (let i = 0; i < 150; i++) {
    const next = lstatSync(socketPath(), { throwIfNoEntry: false });
    if (next && next.ino !== before) break;
    await delay(10);
  }
  const check = callExtension('site_status');
  const msg = await fresh.next();
  fresh.host.stdin.write(frame({ id: msg.id, ok: true, data: 'second' }));
  assert.equal((await check).data, 'second');
});

test('malformed native frame stops host without logging payloads', options, async t => {
  temp(t);
  const bridge = await start(t);
  bridge.host.stdin.write(Buffer.from([8, 0, 0, 0, ...Buffer.from('bad data')]));
  assert.equal((await bridge.exit)[0], 1);
  assert.equal(bridge.logs(), '');
  assert.equal(existsSync(socketPath()), false);
});
