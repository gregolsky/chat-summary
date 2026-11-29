import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { openStore } from './store.mjs';
import { parseGroups } from './config.mjs';

const MAX_BODY = 16 * 1024;
const sha = (s) => createHash('sha256').update(s).digest();
const str = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);

// Boundary validation: returns the message to store, or null. No side effects.
export function parseMessage(body, groups) {
  let m;
  try { m = JSON.parse(body); } catch { return null; }
  const grp = str(m?.group, 32), title = str(m?.title, 200), text = str(m?.text, 4000);
  return grp && groups.has(grp) && title && text ? { grp, title, text } : null;
}

// log gets status + group only, never message content or headers.
export function createServer({ store, token, groups, maxPerDay = 1000, log = console.log }) {
  if (!token || token.length < 32) throw new Error('INGEST_TOKEN must be at least 32 chars');
  const want = sha(`Bearer ${token}`);

  const server = http.createServer((req, res) => {
    const send = (code, grp = '-', extra = {}) => {
      if (code !== 200 && code !== 204) log(`${code} ${req.method} ${req.url.slice(0, 64)} ${grp}`);
      res.writeHead(code, { 'content-length': 0, ...extra }).end();
    };
    if (req.method === 'GET' && req.url === '/healthz') return send(200);
    // Same 404 for wrong path, method or token: nothing to learn by probing.
    if (req.method !== 'POST' || req.url !== '/api/v1/ingest' ||
        !timingSafeEqual(sha(req.headers.authorization || ''), want)) {
      req.resume();
      return send(404);
    }
    if (Number(req.headers['content-length']) > MAX_BODY) { req.resume(); return send(413, '-', { connection: 'close' }); }

    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size <= MAX_BODY) return chunks.push(c);
      // Chunked body over the cap: answer now, discard the rest; requestTimeout bounds a slow sender.
      req.removeAllListeners('data');
      req.resume();
      send(413, '-', { connection: 'close' });
    });
    req.on('end', () => {
      if (res.headersSent) return;
      const msg = parseMessage(Buffer.concat(chunks).toString('utf8'), groups);
      if (!msg) return send(400);
      try {
        // Caps what a leaked phone token can write; real groups stay far below it.
        if (store.countLastDay(msg.grp) >= maxPerDay) return send(429, msg.grp);
        store.add(msg.grp, msg.title, msg.text);
      } catch (e) {
        log(`store error ${e.code || e.name}`);
        return send(500, msg.grp);
      }
      send(204);
    });
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  return server;
}

if (import.meta.main) {
  const store = openStore();
  createServer({ store, token: process.env.INGEST_TOKEN, groups: parseGroups() }).listen(Number(process.env.PORT) || 8080);
  store.purge();
  setInterval(() => store.purge(), 3600e3).unref();
}
