// Camada de transporte da interface: arquivos estáticos + API JSON + SSE.
// Não contém regra de IRC: apenas valida a requisição e chama o IrcClient.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_NAME, APP_VERSION } from '../core/version.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../../public');
const MAX_BODY_BYTES = 64 * 1024;
const MAX_INPUT_CHARS = 16 * 1024;

// Eventos que o navegador deve receber via SSE. Eventos de transporte (linhas
// cruas, PING, socket) ficam só no servidor e nos ganchos de script.
const UI_EVENTS = new Set([
  'connection',
  'message',
  'buffer',
  'buffer:remove',
  'buffer:rename',
  'buffer:activate',
  'buffer:clear',
  'channelList',
  'toast',
  'nick',
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function securityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'SAMEORIGIN',
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...securityHeaders(),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        const error = new Error('Corpo da requisição grande demais.');
        error.statusCode = 413;
        reject(error);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const error = new Error('JSON inválido: esperado um objeto.');
          error.statusCode = 400;
          reject(error);
          return;
        }
        resolve(parsed);
      } catch {
        const error = new Error('JSON inválido.');
        error.statusCode = 400;
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function handleSse(req, res, client) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...securityHeaders(),
  });
  res.write('retry: 1500\n\n');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  let closed = false;
  const send = (event, payload) => {
    if (closed || res.writableEnded) return;
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    } catch {
      cleanup();
    }
  };

  const snapshot = client.snapshot();
  const off = client.bus.onAny((event, payload) => {
    if (UI_EVENTS.has(event)) send(event, payload);
  });
  send('hello', snapshot);

  const heartbeat = setInterval(() => {
    if (closed || res.writableEnded) return;
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      cleanup();
    }
  }, 15000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  function cleanup() {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    off();
  }
  req.on('close', cleanup);
  res.on('error', cleanup);
}

async function serveStatic(req, res, pathname, baseDir = PUBLIC_DIR) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Caminho inválido');
    return;
  }
  if (decoded.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Caminho inválido');
    return;
  }
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const filePath = path.resolve(baseDir, relative);
  if (filePath !== baseDir && !filePath.startsWith(`${baseDir}${path.sep}`)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Acesso negado');
    return;
  }
  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Não encontrado');
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Não encontrado');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const headers = {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600',
    ...securityHeaders(),
  };
  if (ext === '.html') {
    headers['Content-Security-Policy'] =
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; font-src 'self'; base-uri 'none'; form-action 'self'";
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Erro ao ler o arquivo');
  });
  stream.pipe(res);
}

export function createAppServer({ client, publicDir = PUBLIC_DIR } = {}) {
  if (!client) throw new Error('createAppServer precisa de um client');
  const baseDir = path.resolve(publicDir);

  const server = http.createServer(async (req, res) => {
    const method = req.method || 'GET';
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      sendJson(res, 400, { ok: false, error: 'URL inválida.' });
      return;
    }
    const pathname = url.pathname;

    try {
      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          name: APP_NAME,
          version: APP_VERSION,
          uptime: Math.round(process.uptime()),
        });
        return;
      }

      if (pathname === '/api/state' && method === 'GET') {
        sendJson(res, 200, { ok: true, state: client.snapshot() });
        return;
      }

      if (pathname === '/api/commands' && method === 'GET') {
        sendJson(res, 200, { ok: true, commands: client.router.list() });
        return;
      }

      if (pathname === '/api/events' && method === 'GET') {
        handleSse(req, res, client);
        return;
      }

      if (pathname === '/api/connect' && method === 'POST') {
        const body = await readJsonBody(req);
        try {
          client.connect({
            host: String(body.host ?? ''),
            port: Number(body.port),
            tls: body.tls !== false,
            nick: String(body.nick ?? ''),
            username: String(body.username ?? ''),
            realname: String(body.realname ?? ''),
            channel: String(body.channel ?? ''),
          });
        } catch (error) {
          const status = /conexão ativa/i.test(error.message) ? 409 : 400;
          sendJson(res, status, { ok: false, error: error.message });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === '/api/input' && method === 'POST') {
        const body = await readJsonBody(req);
        const bufferId = typeof body.bufferId === 'string' ? body.bufferId : 'status';
        const text = typeof body.text === 'string' ? body.text : '';
        if (text.length > MAX_INPUT_CHARS) {
          sendJson(res, 413, { ok: false, error: 'Texto grande demais.' });
          return;
        }
        await client.executeInput(bufferId, text);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === '/api/disconnect' && method === 'POST') {
        const body = await readJsonBody(req);
        const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'Saindo do IRCraft';
        client.disconnect(reason);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { ok: false, error: 'Endpoint não encontrado.' });
        return;
      }

      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
        res.end('Método não permitido');
        return;
      }

      await serveStatic(req, res, pathname, baseDir);
    } catch (error) {
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          // ignora
        }
        return;
      }
      const status = Number(error.statusCode) || 500;
      if (status >= 500) console.error('[httpServer] erro interno:', error);
      sendJson(res, status, { ok: false, error: error.message || 'Erro interno.' });
    }
  });

  server.on('clientError', (error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });

  return server;
}
