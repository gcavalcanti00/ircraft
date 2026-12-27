// Motor de transporte IRC: socket TCP ou TLS, quebra de linhas, PING/PONG,
// ganchos de entrada/saída e escrita respeitando o limite de 512 bytes.
// Não conhece canais, usuários nem interface — só protocolo e conexão.

import net from 'node:net';
import tls from 'node:tls';
import { formatIrcLine, parseIrcLine, truncateUtf8 } from './ircMessage.js';

const MAX_LINE_BYTES = 510; // 512 incluindo CRLF
const MAX_RX_BUFFER = 64 * 1024;

export class IrcConnection {
  constructor(bus) {
    this.bus = bus;
    this.socket = null;
    this.state = 'disconnected';
    this.incomingMiddleware = [];
    this.outgoingMiddleware = [];
    this._rxBuffer = '';
    this._connectTimer = null;
    this._quitTimer = null;
    this._lastError = null;
    this._closing = false;
  }

  get isOpen() {
    return Boolean(this.socket && !this.socket.destroyed && this.state === 'open');
  }

  addIncomingMiddleware(fn) {
    if (typeof fn !== 'function') throw new TypeError('Middleware precisa ser função');
    this.incomingMiddleware.push(fn);
    return () => {
      const index = this.incomingMiddleware.indexOf(fn);
      if (index !== -1) this.incomingMiddleware.splice(index, 1);
    };
  }

  addOutgoingMiddleware(fn) {
    if (typeof fn !== 'function') throw new TypeError('Middleware precisa ser função');
    this.outgoingMiddleware.push(fn);
    return () => {
      const index = this.outgoingMiddleware.indexOf(fn);
      if (index !== -1) this.outgoingMiddleware.splice(index, 1);
    };
  }

  _setState(state) {
    this.state = state;
    this.bus.emit('transport', { state });
  }

  connect({ host, port, tls: useTls = true, timeoutMs = 15000 }) {
    if (this.socket) throw new Error('Já existe uma conexão em andamento.');
    this._lastError = null;
    this._closing = false;
    this._rxBuffer = '';
    this._setState('connecting');

    let socket;
    try {
      if (useTls) {
        const options = { host, port, rejectUnauthorized: true };
        if (!net.isIP(host)) options.servername = host;
        socket = tls.connect(options);
        socket.once('secureConnect', () => this._onConnected(socket));
      } else {
        socket = net.connect({ host, port });
        socket.once('connect', () => this._onConnected(socket));
      }
    } catch (error) {
      this._lastError = error;
      this._setState('disconnected');
      this.bus.emit('socket:error', error);
      this.bus.emit('close', { intentional: false, error });
      return;
    }

    this.socket = socket;
    socket.setEncoding('utf8');
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 60000);

    this._connectTimer = setTimeout(() => {
      if (this.state === 'connecting') {
        const error = new Error('Tempo limite de conexão esgotado.');
        error.code = 'ETIMEDOUT';
        this._lastError = error;
        this.bus.emit('socket:error', error);
        socket.destroy();
      }
    }, timeoutMs);
    if (typeof this._connectTimer.unref === 'function') this._connectTimer.unref();

    socket.on('data', (chunk) => this._onData(socket, chunk));
    socket.on('error', (error) => {
      if (this.socket !== socket) return;
      this._lastError = error;
      this.bus.emit('socket:error', error);
    });
    socket.on('close', (hadError) => this._onClose(socket, hadError));
  }

  _onConnected(socket) {
    if (this.socket !== socket) return;
    clearTimeout(this._connectTimer);
    this._connectTimer = null;
    this._lastError = null;
    this._setState('open');
    this.bus.emit('open');
  }

  _onData(socket, chunk) {
    if (this.socket !== socket) return;
    this._rxBuffer += chunk;
    if (this._rxBuffer.length > MAX_RX_BUFFER && !this._rxBuffer.includes('\n')) {
      const error = new Error('Linha recebida do servidor excede o limite de segurança.');
      error.code = 'EMSGSIZE';
      this._lastError = error;
      this.bus.emit('socket:error', error);
      socket.destroy();
      return;
    }
    let newline;
    while ((newline = this._rxBuffer.indexOf('\n')) !== -1) {
      let line = this._rxBuffer.slice(0, newline);
      this._rxBuffer = this._rxBuffer.slice(newline + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line.length === 0) continue;
      this._handleLine(line);
    }
  }

  _handleLine(line) {
    this.bus.emit('raw:in', { line });
    const parsed = parseIrcLine(line);

    // PING/PONG é transporte: responde mesmo que um script descarte a linha.
    if (parsed.command === 'PING') {
      const token = parsed.params[0] ?? '';
      this._writeLine(formatIrcLine({ command: 'PONG', params: [token] }));
      this.bus.emit('ping', { token });
    }

    let message = parsed;
    for (const middleware of [...this.incomingMiddleware]) {
      try {
        const result = middleware(message);
        if (result === null || result === false) {
          message = null;
          break;
        }
        if (result && typeof result === 'object') message = result;
      } catch (error) {
        console.error('[ircConnection] erro em gancho de entrada:', error);
        this.bus.emit('script:error', { stage: 'incoming', error });
      }
    }
    if (message) this.bus.emit('line', message);
  }

  _onClose(socket, hadError) {
    if (this.socket !== socket) return;
    clearTimeout(this._connectTimer);
    clearTimeout(this._quitTimer);
    this._connectTimer = null;
    this._quitTimer = null;
    this.socket = null;
    this._rxBuffer = '';
    const info = {
      intentional: this._closing,
      error: hadError ? this._lastError : null,
    };
    this._closing = false;
    this._setState('closed');
    this.bus.emit('close', info);
  }

  /** Envia um comando IRC, passando pelos ganchos de saída. */
  send(command, ...params) {
    if (!this.isOpen) return false;
    let message = { command: String(command).toUpperCase(), params: params.map((p) => String(p ?? '')) };
    for (const middleware of [...this.outgoingMiddleware]) {
      try {
        const result = middleware(message);
        if (result === null || result === false) return false;
        if (result && typeof result === 'object') message = result;
      } catch (error) {
        console.error('[ircConnection] erro em gancho de saída:', error);
        this.bus.emit('script:error', { stage: 'outgoing', error });
      }
    }
    let line = formatIrcLine(message);
    if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) {
      const trimmed = [...message.params];
      while (trimmed.length > 0 && Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) {
        const overflow = Buffer.byteLength(line, 'utf8') - MAX_LINE_BYTES;
        const last = trimmed[trimmed.length - 1];
        const remaining = Buffer.byteLength(last, 'utf8') - overflow;
        if (remaining <= 0) {
          if (trimmed.length > 1) trimmed.pop();
          else trimmed[0] = '';
        } else {
          trimmed[trimmed.length - 1] = truncateUtf8(last, remaining);
        }
        line = formatIrcLine({ ...message, params: trimmed });
      }
    }
    return this._writeLine(line);
  }

  /** Envia uma linha crua (sem interpretar como comando). Remove CR/LF por segurança. */
  sendRaw(line) {
    if (!this.isOpen) return false;
    const clean = String(line ?? '').replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return false;
    return this._writeLine(truncateUtf8(clean, MAX_LINE_BYTES));
  }

  _writeLine(line) {
    const socket = this.socket;
    if (!socket || socket.destroyed || !socket.writable) return false;
    try {
      socket.write(`${line}\r\n`);
    } catch (error) {
      this._lastError = error;
      this.bus.emit('socket:error', error);
      return false;
    }
    this.bus.emit('raw:out', { line });
    return true;
  }

  /** Encerra com QUIT e garante o fechamento do socket mesmo se o servidor demorar. */
  disconnect(reason = 'IRCraft v2.1', { graceMs = 1000 } = {}) {
    const socket = this.socket;
    if (!socket) return;
    this._closing = true;
    if (this.isOpen) {
      const clean = String(reason ?? '').replace(/[\r\n]+/g, ' ').trim() || 'IRCraft v2.1';
      this._writeLine(formatIrcLine({ command: 'QUIT', params: [clean] }));
      socket.end();
      clearTimeout(this._quitTimer);
      this._quitTimer = setTimeout(() => {
        if (this.socket === socket) socket.destroy();
      }, graceMs);
      if (typeof this._quitTimer.unref === 'function') this._quitTimer.unref();
    } else {
      socket.destroy();
    }
  }

  destroy() {
    clearTimeout(this._connectTimer);
    clearTimeout(this._quitTimer);
    this._closing = true;
    if (this.socket) this.socket.destroy();
  }
}
