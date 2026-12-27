#!/usr/bin/env node
// Proxy WebSocket mínimo (RFC 6455) para os testes do IRCraft no modo site.
// Aceita conexões ws:// locais e encaminha cada linha IRC para um servidor
// IRC TCP (test/localIrcServer.js). Não é servidor de produção nem tem
// dependências externas: só o suficiente para exercitar o navegador de ponta a ponta.

import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 1024 * 1024;

function encodeFrame(opcode, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload ?? ''), 'utf8');
  const length = body.length;
  let header;
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, body]);
}

export function createLocalIrcWsProxy(options = {}) {
  const host = options.host || '127.0.0.1';
  const port = options.port ?? 0;
  const ircHost = options.ircHost || '127.0.0.1';
  const ircPort = options.ircPort;
  if (!ircPort) throw new Error('ircPort é obrigatório');

  const sockets = new Set();

  const server = http.createServer((req, res) => {
    res.writeHead(426, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Use WebSocket (ws://) neste endereço.');
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const upgrade = String(req.headers.upgrade || '').toLowerCase();
    if (upgrade !== 'websocket' || !key) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    const offered = String(req.headers['sec-websocket-protocol'] || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    const chosen = offered.includes('text.ircv3.net') ? 'text.ircv3.net' : '';
    const accept = crypto.createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
    let handshake = 'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n`;
    if (chosen) handshake += `Sec-WebSocket-Protocol: ${chosen}\r\n`;
    handshake += '\r\n';
    socket.write(handshake);
    socket.setNoDelay(true);
    sockets.add(socket);

    const tcp = net.connect({ host: ircHost, port: ircPort });
    tcp.setEncoding('utf8');
    let wsBuffer = Buffer.alloc(0);
    let tcpBuffer = '';
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      sockets.delete(socket);
      try { tcp.destroy(); } catch { /* ignora */ }
      try { socket.destroy(); } catch { /* ignora */ }
    };

    const sendFrame = (opcode, payload) => {
      if (closed || socket.destroyed) return;
      try { socket.write(encodeFrame(opcode, payload)); } catch { cleanup(); }
    };

    const sendClose = (code = 1000) => {
      const payload = Buffer.alloc(2);
      payload.writeUInt16BE(code, 0);
      sendFrame(0x8, payload);
    };

    const sendText = (text) => sendFrame(0x1, text);

    tcp.on('connect', () => { /* pronto */ });
    tcp.on('data', (chunk) => {
      tcpBuffer += chunk;
      let newline;
      while ((newline = tcpBuffer.indexOf('\n')) !== -1) {
        let line = tcpBuffer.slice(0, newline);
        tcpBuffer = tcpBuffer.slice(newline + 1);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        if (line.length > 0) sendText(line);
      }
      if (tcpBuffer.length > 65536) tcpBuffer = '';
    });
    tcp.on('error', () => {
      if (!closed) sendClose(1011);
      cleanup();
    });
    tcp.on('close', () => {
      if (!closed) {
        sendClose(1000);
        cleanup();
      }
    });

    const handleText = (text) => {
      const lines = String(text ?? '').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.replace(/^\r+|\r+$/g, '');
        if (!line) continue;
        if (!tcp.destroyed) tcp.write(`${line}\r\n`);
      }
    };

    const handleFrame = (opcode, payload) => {
      if (opcode === 0x1) {
        handleText(payload.toString('utf8'));
      } else if (opcode === 0x8) {
        if (!closed) sendClose(1000);
        cleanup();
      } else if (opcode === 0x9) {
        sendFrame(0xA, payload);
      }
      // 0x0 (continuação) e 0xA (pong) são ignorados neste teste.
    };

    socket.on('data', (chunk) => {
      wsBuffer = Buffer.concat([wsBuffer, chunk]);
      while (!closed) {
        if (wsBuffer.length < 2) break;
        const first = wsBuffer[0];
        const second = wsBuffer[1];
        const opcode = first & 0x0f;
        const masked = (second & 0x80) !== 0;
        let length = second & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (wsBuffer.length < 4) break;
          length = wsBuffer.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (wsBuffer.length < 10) break;
          const big = wsBuffer.readBigUInt64BE(2);
          if (big > BigInt(MAX_FRAME_BYTES)) {
            sendClose(1009);
            cleanup();
            return;
          }
          length = Number(big);
          offset = 10;
        }
        if (length > MAX_FRAME_BYTES) {
          sendClose(1009);
          cleanup();
          return;
        }
        let mask = null;
        if (masked) {
          if (wsBuffer.length < offset + 4) break;
          mask = wsBuffer.subarray(offset, offset + 4);
          offset += 4;
        }
        if (wsBuffer.length < offset + length) break;
        const payload = Buffer.from(wsBuffer.subarray(offset, offset + length));
        if (mask) {
          for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
        }
        wsBuffer = wsBuffer.subarray(offset + length);
        handleFrame(opcode, payload);
      }
    });
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  return {
    server,
    host,
    port,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.removeListener('error', reject);
          resolve(server.address().port);
        });
      });
    },
    close() {
      for (const socket of [...sockets]) {
        try { socket.destroy(); } catch { /* ignora */ }
      }
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      return new Promise((resolve) => {
        server.close(() => resolve());
        const timer = setTimeout(resolve, 1000);
        if (typeof timer.unref === 'function') timer.unref();
      });
    },
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const args = process.argv.slice(2);
  let port = 0;
  let host = '127.0.0.1';
  let ircHost = '127.0.0.1';
  let ircPort = 0;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--port') port = Number(args[++i]);
    else if (args[i] === '--host') host = args[++i];
    else if (args[i] === '--irc-host') ircHost = args[++i];
    else if (args[i] === '--irc-port') ircPort = Number(args[++i]);
  }
  if (!ircPort) {
    console.error('Uso: node test/localIrcWsProxy.js --port 0 --irc-port 6667');
    process.exit(2);
  }
  const proxy = createLocalIrcWsProxy({ port, host, ircHost, ircPort });
  proxy.listen().then((actualPort) => {
    console.log(`IRCRAFT_WS_PROXY_READY ${actualPort}`);
  }).catch((error) => {
    console.error('Falha ao iniciar proxy WebSocket:', error);
    process.exit(1);
  });
  const shutdown = () => proxy.close().then(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
