// Transporte IRC sobre WebSocket para o navegador (sem APIs do Node).
// Mesmo contrato do IrcConnection local: middlewares, PING/PONG, limite de
// 512 bytes, eventos transport/open/line/raw/socket:error/close.
//
// Segue a extensão IRCv3 WebSocket: cada mensagem WebSocket carrega uma única
// linha IRC, sem CR/LF no final. O subprotocolo text.ircv3.net é solicitado
// primeiro; se o servidor legado não aceitar, a conexão é refeita sem ele.

import { formatIrcLine, parseIrcLine, truncateUtf8 } from './ircMessage.js';

const MAX_LINE_BYTES = 510; // 512 incluindo CRLF no TCP
const MAX_RX_BUFFER = 64 * 1024;
const WS_OPEN = 1;
const IRCV3_SUBPROTOCOL = 'text.ircv3.net';

function makeWsError(message) {
  const error = new Error(message);
  error.code = 'WS_ERROR';
  return error;
}

function buildWebSocketUrl({ wsUrl, host, port, tls }) {
  const explicit = String(wsUrl ?? '').trim();
  if (explicit) return explicit;
  const scheme = tls ? 'wss' : 'ws';
  const hostPart = String(host || '').includes(':') && !String(host || '').startsWith('[')
    ? `[${host}]`
    : String(host || '');
  return `${scheme}://${hostPart}:${port}`;
}

export class IrcWebSocketConnection {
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
    this._url = '';
    this._triedProtocols = false;
    this._attemptOpened = false;
  }

  get isOpen() {
    return Boolean(
      this.socket
      && this.socket.readyState === WS_OPEN
      && this.state === 'open',
    );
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

  connect({ host, port, tls = true, wsUrl = '', timeoutMs = 15000 } = {}) {
    if (this.socket) throw new Error('Já existe uma conexão em andamento.');
    this._lastError = null;
    this._closing = false;
    this._rxBuffer = '';
    this._url = buildWebSocketUrl({ wsUrl, host, port, tls });

    let parsed;
    try {
      parsed = new URL(this._url);
    } catch {
      const error = makeWsError('URL WebSocket inválida. Use wss://servidor/caminho.');
      this._lastError = error;
      this._setState('disconnected');
      this.bus.emit('socket:error', error);
      this.bus.emit('close', { intentional: false, error });
      return;
    }
    if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
      const error = makeWsError('A URL WebSocket deve começar com wss:// ou ws://.');
      this._lastError = error;
      this._setState('disconnected');
      this.bus.emit('socket:error', error);
      this.bus.emit('close', { intentional: false, error });
      return;
    }

    this._setState('connecting');
    this._triedProtocols = true;
    this._openAttempt(true);

    this._connectTimer = setTimeout(() => {
      if (this.state === 'connecting') {
        const error = new Error('Tempo limite de conexão esgotado.');
        error.code = 'ETIMEDOUT';
        this._lastError = error;
        this.bus.emit('socket:error', error);
        const ws = this.socket;
        if (ws) {
          try { ws.close(); } catch { /* ignora */ }
          this._finalizeClose(ws, null);
        } else {
          this._setState('disconnected');
          this.bus.emit('close', { intentional: false, error });
        }
      }
    }, timeoutMs);
  }

  _openAttempt(withProtocols) {
    let ws;
    try {
      ws = withProtocols
        ? new WebSocket(this._url, [IRCV3_SUBPROTOCOL])
        : new WebSocket(this._url);
    } catch (error) {
      const failure = makeWsError(`Não foi possível abrir a conexão WebSocket: ${error?.message || 'endereço inválido.'}`);
      this._lastError = failure;
      this._setState('disconnected');
      this.bus.emit('socket:error', failure);
      this.bus.emit('close', { intentional: false, error: failure });
      return;
    }
    this.socket = ws;
    this._attemptOpened = false;
    try { ws.binaryType = 'arraybuffer'; } catch { /* ignora */ }

    ws.onopen = () => this._onOpen(ws);
    ws.onmessage = (event) => this._onMessage(ws, event.data);
    ws.onerror = () => this._onSocketError(ws);
    ws.onclose = (event) => this._onClose(ws, event);
  }

  _onOpen(ws) {
    if (this.socket !== ws) return;
    clearTimeout(this._connectTimer);
    this._connectTimer = null;
    this._lastError = null;
    this._attemptOpened = true;
    this._setState('open');
    this.bus.emit('open');
  }

  _onSocketError(ws) {
    if (this.socket !== ws) return;
    const error = makeWsError(
      'Não foi possível abrir a conexão WebSocket. Verifique a URL, a rede e se o servidor aceita WebSocket.',
    );
    this._lastError = error;
    // Se a primeira tentativa usou subprotocolo e falhou antes de abrir,
    // aguarda o close para tentar de novo sem subprotocolo, sem assustar a UI.
    if (!this._attemptOpened && this._triedProtocols) return;
    this.bus.emit('socket:error', error);
  }

  _onMessage(ws, data) {
    if (this.socket !== ws) return;
    if (typeof data === 'string') {
      this._feedText(data);
      return;
    }
    if (data instanceof ArrayBuffer) {
      this._feedText(new TextDecoder('utf-8').decode(new Uint8Array(data)));
      return;
    }
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      data.text().then((text) => {
        if (this.socket === ws) this._feedText(text);
      }).catch(() => { /* ignora frame inválido */ });
    }
  }

  _feedText(text) {
    this._rxBuffer += String(text ?? '');
    if (this._rxBuffer.length > MAX_RX_BUFFER && !this._rxBuffer.includes('\n')) {
      const error = makeWsError('Mensagem recebida do servidor excede o limite de segurança.');
      error.code = 'EMSGSIZE';
      this._lastError = error;
      this.bus.emit('socket:error', error);
      const ws = this.socket;
      if (ws) {
        try { ws.close(); } catch { /* ignora */ }
        this._finalizeClose(ws, null);
      }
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
    // Conforme IRCv3 WebSocket, cada mensagem já é uma linha completa, sem CRLF.
    if (this._rxBuffer.length > 0) {
      let line = this._rxBuffer;
      this._rxBuffer = '';
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line.length > 0) this._handleLine(line);
    }
  }

  _handleLine(line) {
    this.bus.emit('raw:in', { line });
    const parsed = parseIrcLine(line);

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
        console.error('[ircWebSocketConnection] erro em gancho de entrada:', error);
        this.bus.emit('script:error', { stage: 'incoming', error });
      }
    }
    if (message) this.bus.emit('line', message);
  }

  _onClose(ws, event) {
    if (this.socket !== ws) return;
    // Servidor legado sem text.ircv3.net: tenta uma vez sem subprotocolo.
    if (!this._attemptOpened && this._triedProtocols && !this._closing) {
      this.socket = null;
      this._triedProtocols = false;
      this._openAttempt(false);
      return;
    }
    const code = event?.code;
    if (!this._closing && !this._lastError && code && code !== 1000) {
      this._lastError = makeWsError(
        `A conexão WebSocket foi recusada ou encerrada (código ${code}). Verifique a URL e se o servidor aceita WebSocket.`,
      );
      this.bus.emit('socket:error', this._lastError);
    }
    this._finalizeClose(ws, event);
  }

  _finalizeClose(ws, event) {
    if (this.socket !== ws) return;
    clearTimeout(this._connectTimer);
    clearTimeout(this._quitTimer);
    this._connectTimer = null;
    this._quitTimer = null;
    this.socket = null;
    this._rxBuffer = '';
    const info = {
      intentional: this._closing,
      error: this._closing ? null : this._lastError,
    };
    this._closing = false;
    this._setState('closed');
    this.bus.emit('close', info);
  }

  send(command, ...params) {
    if (!this.isOpen) return false;
    let message = { command: String(command).toUpperCase(), params: params.map((p) => String(p ?? '')) };
    for (const middleware of [...this.outgoingMiddleware]) {
      try {
        const result = middleware(message);
        if (result === null || result === false) return false;
        if (result && typeof result === 'object') message = result;
      } catch (error) {
        console.error('[ircWebSocketConnection] erro em gancho de saída:', error);
        this.bus.emit('script:error', { stage: 'outgoing', error });
      }
    }
    let line = formatIrcLine(message);
    if (utf8Bytes(line) > MAX_LINE_BYTES) {
      const trimmed = [...message.params];
      while (trimmed.length > 0 && utf8Bytes(line) > MAX_LINE_BYTES) {
        const overflow = utf8Bytes(line) - MAX_LINE_BYTES;
        const last = trimmed[trimmed.length - 1];
        const remaining = utf8Bytes(last) - overflow;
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

  sendRaw(line) {
    if (!this.isOpen) return false;
    const clean = String(line ?? '').replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return false;
    return this._writeLine(truncateUtf8(clean, MAX_LINE_BYTES));
  }

  _writeLine(line) {
    const ws = this.socket;
    if (!ws || ws.readyState !== WS_OPEN) return false;
    try {
      ws.send(String(line));
    } catch (error) {
      this._lastError = error;
      this.bus.emit('socket:error', error);
      return false;
    }
    this.bus.emit('raw:out', { line });
    return true;
  }

  disconnect(reason = 'IRCraft v2.0', { graceMs = 1000 } = {}) {
    const ws = this.socket;
    if (!ws) return;
    this._closing = true;
    if (this.isOpen) {
      const clean = String(reason ?? '').replace(/[\r\n]+/g, ' ').trim() || 'IRCraft v2.0';
      this._writeLine(formatIrcLine({ command: 'QUIT', params: [clean] }));
      try { ws.close(1000); } catch { /* ignora */ }
      clearTimeout(this._quitTimer);
      this._quitTimer = setTimeout(() => {
        if (this.socket === ws) this._finalizeClose(ws, null);
      }, graceMs);
    } else {
      try { ws.close(); } catch { /* ignora */ }
      this._finalizeClose(ws, null);
    }
  }

  destroy() {
    clearTimeout(this._connectTimer);
    clearTimeout(this._quitTimer);
    this._closing = true;
    const ws = this.socket;
    if (ws) {
      try { ws.close(); } catch { /* ignora */ }
      this._finalizeClose(ws, null);
    }
  }
}

function utf8Bytes(value) {
  return new TextEncoder().encode(String(value ?? '')).length;
}
