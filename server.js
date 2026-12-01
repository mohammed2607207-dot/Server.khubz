// خادم "خبز العباس" للعب الأونلاين. بدون أي مكتبات خارجية: node server.js
'use strict';
const http = require('http');
const crypto = require('crypto');

const PORT = +process.env.PORT || 8080;
const MAX_CLIENTS = +process.env.MAX_CLIENTS || 40;
const ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const TICK_MS = 100;

const clients = new Map();
let nextId = 1;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('khobz-alabbas server ok · players: ' + clients.size + '\n');
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  const origin = req.headers.origin;
  if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket' ||
      (ORIGINS.length && !ORIGINS.includes(origin)) || clients.size >= MAX_CLIENTS) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);
  const c = { id: (nextId++).toString(36) + crypto.randomBytes(2).toString('hex'), socket, buf: Buffer.alloc(0), p: {}, dirty: false, msgs: 0, last: Date.now() };
  clients.set(c.id, c);
  socket.on('data', d => onData(c, d));
  socket.on('close', () => drop(c));
  socket.on('error', () => drop(c));
});

function drop(c) { clients.delete(c.id); try { c.socket.destroy(); } catch (e) {} }

function sendFrame(socket, op, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | op, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | op; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  try { socket.write(Buffer.concat([head, payload])); } catch (e) {}
}

function onData(c, d) {
  c.buf = Buffer.concat([c.buf, d]);
  if (c.buf.length > 16384) return drop(c);
  for (;;) {
    const b = c.buf;
    if (b.length < 2) return;
    const fin = (b[0] & 0x80) !== 0, op = b[0] & 0x0f, masked = (b[1] & 0x80) !== 0;
    let len = b[1] & 0x7f, off = 2;
    if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (b.length < 10) return; const big = b.readBigUInt64BE(2); if (big > 4096n) return drop(c); len = Number(big); off = 10; }
    if (!masked) return drop(c);
    if (len > 4096) return drop(c);
    if (b.length < off + 4 + len) return;
    const mask = b.subarray(off, off + 4);
    const payload = Buffer.from(b.subarray(off + 4, off + 4 + len));
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    c.buf = b.subarray(off + 4 + len);
    if (op === 8) { sendFrame(c.socket, 8, Buffer.alloc(0)); return drop(c); }
    if (op === 9) { sendFrame(c.socket, 10, payload); continue; }
    if (op === 1 && fin) onMessage(c, payload.toString('utf8'));
    else if (op !== 10 && op !== 1) return drop(c);
  }
}

const num = (v, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null; };
const str = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿<>]/g, '').slice(0, n) : '';

function clean(p) {
  const o = {};
  if (!p || typeof p !== 'object') return o;
  let v;
  if ((v = num(p.x, 0, 100000)) !== null) o.x = Math.round(v);
  if ((v = num(p.y, 0, 100000)) !== null) o.y = Math.round(v);
  if ((v = num(p.a, -20, 20)) !== null) o.a = +v.toFixed(2);
  if ((v = num(p.z, 0, 1000)) !== null) o.z = Math.round(v);
  o.f = p.f ? 1 : 0;
  o.pv = p.pv ? 1 : 0;
  o.k = p.k === 'tank' || p.k === 'heli' ? p.k : 'car';
  o.vt = ['sedan', 'sports', 'suv', 'pickup', 'van', 'taxi', 'bike'].includes(p.vt) ? p.vt : 'sedan';
  o.col = /^#[0-9a-f]{6}$/i.test(p.col) ? p.col : '#888888';
  o.w = ['pistol', 'smg', 'shotgun'].includes(p.w) ? p.w : null;
  o.n = str(p.n, 16);
  if (typeof p.rd === 'string' && /^[a-z0-9._-]{1,24}$/i.test(p.rd)) o.rd = p.rd;
  if (Array.isArray(p.sh) && p.sh.length === 7) {
    const s = p.sh.map(Number);
    if (s.every(Number.isFinite)) o.sh = [Math.round(s[0]), Math.round(s[1]), Math.round(s[2]), +s[3].toFixed(3), Math.min(450, Math.max(10, s[4])), Math.min(22, Math.max(0, s[5])), Math.min(8, Math.max(1, Math.round(s[6])))];
  }
  if (p.say && typeof p.say === 'object') {
    const t = str(p.say.t, 60), s = num(p.say.s, 0, 1e9);
    if (t && s !== null) o.say = { t, s: Math.round(s) };
  }
  return o;
}

function onMessage(c, text) {
  const now = Date.now();
  if (now - c.last > 1000) { c.last = now; c.msgs = 0; }
  if (++c.msgs > 40) return;
  let m;
  try { m = JSON.parse(text); } catch (e) { return; }
  if (m && m.t === 'p') { c.p = clean(m.p); c.dirty = true; }
}

setInterval(() => {
  const list = [];
  for (const c of clients.values()) if (c.p && c.p.x !== undefined) list.push(c);
  for (const c of clients.values()) {
    const peers = [];
    for (const o of list) if (o !== c) peers.push({ id: o.id, p: o.p });
    sendFrame(c.socket, 1, Buffer.from(JSON.stringify({ t: 's', me: c.id, peers })));
  }
}, TICK_MS);

server.listen(PORT, () => console.log('khobz-alabbas server on port ' + PORT));
