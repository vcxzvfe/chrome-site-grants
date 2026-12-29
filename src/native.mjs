// Launched by Chrome's native-messaging shim. stdout belongs entirely to Chrome.
import { randomUUID } from 'node:crypto';
import { chmodSync, unlinkSync, lstatSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import {
  socketPath, socketStat, validateHome, validateRequest, validateReply,
  frame, frameReader, TIMEOUT_MS,
} from './bridge.mjs';

const clients = new Set();
const pending = new Map();
const server = createServer(accept);
const limit = 32;
let path;
let bound;
let closing = false;

function sameFile(a, b) {
  return a && b && a.dev === b.dev && a.ino === b.ino;
}

async function removeStaleSocket() {
  const before = socketStat(path);
  if (!before) return;
  // Never disturb a live profile. Only ECONNREFUSED on the same private socket
  // counts as stale; a slow, overloaded, or inaccessible peer is not stale.
  const stale = await new Promise(resolve => {
    const probe = createConnection({ path });
    const done = stale => { probe.destroy(); resolve(stale); };
    probe.setTimeout(500, () => done(false));
    probe.on('connect', () => done(false));
    probe.on('error', error => done(error.code === 'ECONNREFUSED'));
  });
  if (!stale || !sameFile(before, socketStat(path))) throw new Error('busy');
  unlinkSync(path);
}

function stop(code) {
  if (closing) return;
  closing = true;
  for (const socket of clients) socket.destroy();
  try {
    if (bound && sameFile(bound, lstatSync(path, { throwIfNoEntry: false }))) {
      // All accepted clients have been destroyed. Let Node finish socket cleanup.
      server.close(() => process.exit(code));
      return;
    }
  } catch { /* Never unlink a path whose ownership cannot be established. */ }
  process.exit(code);
}

function accept(socket) {
  socket.on('error', () => socket.destroy());
  if (clients.size >= limit || closing) return socket.destroy();
  clients.add(socket);
  let id;
  const timer = setTimeout(() => socket.destroy(), TIMEOUT_MS);
  socket.once('close', () => {
    clearTimeout(timer);
    clients.delete(socket);
    if (id) pending.delete(id);
  });
  const read = frameReader(message => {
    validateRequest(message);
    // Assign the native correlation ID here, independent of the local peer.
    id = randomUUID();
    const packet = frame({ id, tool: message.tool, args: message.args });
    pending.set(id, { socket, clientId: message.id });
    process.stdout.write(packet);
    return false;
  });
  socket.on('data', chunk => {
    if (id) return;
    try { read(chunk); }
    catch { socket.destroy(); }
  });
}

const readChrome = frameReader(message => {
  const id = message?.id;
  const entry = pending.get(id);
  if (!entry) return;  // A late response to a disconnected caller.
  pending.delete(id);
  const { socket, clientId } = entry;
  try {
    const reply = validateReply(message, id);
    socket.end(frame({ ...reply, id: clientId }));
  } catch {
    socket.end(frame({ id: clientId, ok: false, error: '浏览器响应无效或过长。' }));
  }
});

process.umask(0o077);
process.stdout.on('error', () => stop(1));
process.stdin.on('error', () => stop(1));
process.stdin.on('end', () => stop(0));
process.once('SIGTERM', () => stop(0));
process.once('SIGINT', () => stop(0));
process.once('SIGHUP', () => stop(0));
server.on('error', () => stop(1));

try {
  path = socketPath();
  validateHome(path, true);
  await removeStaleSocket();
  process.umask(0o177);
  server.listen({ path }, () => {
    try {
      const file = lstatSync(path);
      if (!file.isSocket() || file.uid !== process.getuid()) return stop(1);
      chmodSync(path, 0o600);
      bound = socketStat(path);
      process.stdin.on('data', chunk => {
        try { readChrome(chunk); }
        catch { stop(1); }
      });
    } catch { stop(1); }
  });
} catch {
  // Do not print parser errors, URLs, payloads, or private paths to Chrome.
  stop(1);
}
