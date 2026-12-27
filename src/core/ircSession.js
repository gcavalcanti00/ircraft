// Camada de sessão/eventos: transforma mensagens IRC em estado utilizável
// (buffers, usuários, tópicos, lista de canais) e emite eventos semânticos
// para a interface e para scripts. Também expõe as operações do cliente.

import {
  ircEquals,
  ircLower,
  isChannelName,
  parsePrefix,
  splitMessage,
} from './ircMessage.js';
import { APP_VERSION } from './version.js';

const MAX_BUFFER_MESSAGES = 800;
const MAX_CHANNEL_LIST = 50000;
const LIST_CHUNK_SIZE = 200;
const REGISTRATION_TIMEOUT_MS = 25000;
const DEFAULT_PREFIX = '(qaohv)~&@%+';
const DEFAULT_CHANTYPES = '#&';

const STATUS_ID = 'status';
const queryId = (nick) => `q:${ircLower(nick)}`;
const nowIso = () => new Date().toISOString();
const unixToIso = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : null;
};

export function translateConnectionError(error) {
  const code = error?.code || '';
  switch (code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'Servidor não encontrado (DNS). Verifique o endereço.';
    case 'ECONNREFUSED':
      return 'Conexão recusada pelo servidor. Verifique host e porta.';
    case 'ETIMEDOUT':
      return 'Tempo limite de conexão esgotado.';
    case 'ECONNRESET':
      return 'A conexão foi redefinida pelo servidor.';
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Servidor inalcançável a partir desta rede.';
    case 'CERT_HAS_EXPIRED':
      return 'Certificado TLS expirado.';
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
      return 'Certificado TLS não confiável.';
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
      return 'O certificado TLS não corresponde ao endereço do servidor.';
    case 'EMSGSIZE':
      return error.message || 'Mensagem grande demais.';
    case 'WS_ERROR':
      return error.message || 'Não foi possível conectar por WebSocket.';
    default:
      return error?.message ? `Erro de rede: ${error.message}` : 'Erro de conexão desconhecido.';
  }
}

function parsePrefixSymbols() {
  // Preenchido dinamicamente quando o servidor envia ISUPPORT PREFIX.
  return { bySymbol: {}, byMode: {}, symbols: [] };
}

export class IrcSession {
  constructor({ bus, connection }) {
    this.bus = bus;
    this.connection = connection;
    this._resetState();
    this.connection.bus.on('open', () => this._onOpen());
    this.connection.bus.on('line', (message) => this._onLine(message));
    this.connection.bus.on('socket:error', (error) => this._onSocketError(error));
    this.connection.bus.on('close', (info) => this._onClose(info));
  }

  _resetState() {
    this.status = 'disconnected';
    this.options = null;
    this.desiredNick = '';
    this.nick = '';
    this.username = '';
    this.realname = '';
    this.serverName = '';
    this.network = '';
    this.serverVersion = '';
    this.welcome = '';
    this.isupport = {};
    this.chantypes = DEFAULT_CHANTYPES;
    this.prefix = parsePrefixSymbols();
    this._applyPrefix(DEFAULT_PREFIX);
    this.buffers = new Map();
    this.channelList = {
      items: [],
      listing: false,
      complete: false,
      count: 0,
      truncated: false,
      updatedAt: null,
      error: null,
      mask: '',
    };
    this._listChunk = [];
    this._listFlushTimer = null;
    this._registrationTimer = null;
    this._nickAttempts = 0;
    this._nickBase = '';
    this._connectedAt = null;
    this._msgSeq = 0;
    this._disconnectRequested = false;
    this._disconnectReason = null;
    this._errorMessageShown = false;
    this._serverErrorText = null;
    this.lastDisconnect = null;
  }

  // ---------------------------------------------------------------------------
  // Utilidades de estado
  // ---------------------------------------------------------------------------

  _applyPrefix(prefixString) {
    const parsed = parsePrefixSymbols();
    const match = /^\(([^)]*)\)(.*)$/.exec(String(prefixString || ''));
    if (!match) {
      this.prefix = parsed;
      return;
    }
    const modes = match[1];
    const symbols = match[2];
    for (let i = 0; i < modes.length && i < symbols.length; i += 1) {
      const mode = modes[i];
      const symbol = symbols[i];
      parsed.byMode[mode] = symbol;
      parsed.bySymbol[symbol] = mode;
      parsed.symbols.push(symbol);
    }
    this.prefix = parsed;
  }

  _connectionInfo() {
    const opts = this.options || {};
    return {
      status: this.status,
      host: opts.host || '',
      port: opts.port || null,
      tls: Boolean(opts.tls),
      wsUrl: opts.wsUrl || '',
      nick: this.nick || this.desiredNick || opts.nick || '',
      desiredNick: this.desiredNick || opts.nick || '',
      username: this.username || opts.username || '',
      realname: this.realname || opts.realname || '',
      serverName: this.serverName || '',
      network: this.network || '',
      serverVersion: this.serverVersion || '',
      connectedAt: this._connectedAt,
      lastDisconnect: this.lastDisconnect,
    };
  }

  _emitConnection(extra = {}) {
    this.bus.emit('connection', { ...this._connectionInfo(), ...extra });
  }

  _toast(level, text) {
    this.bus.emit('toast', { level, text, ts: nowIso() });
  }

  _nextId() {
    this._msgSeq += 1;
    return `m${this._msgSeq}`;
  }

  _createStatusBuffer() {
    const ts = nowIso();
    const buffer = {
      id: STATUS_ID,
      type: 'status',
      name: 'Painel do servidor',
      topic: '',
      topicSetBy: '',
      topicSetAt: null,
      joined: false,
      createdAt: ts,
      lastActivityAt: ts,
      users: new Map(),
      messages: [],
    };
    this.buffers.set(STATUS_ID, buffer);
    return buffer;
  }

  _ensureStatusBuffer() {
    return this.buffers.get(STATUS_ID) || this._createStatusBuffer();
  }

  _getChannel(name) {
    const buffer = this.buffers.get(ircLower(name));
    return buffer && buffer.type === 'channel' ? buffer : null;
  }

  _ensureChannel(name) {
    const id = ircLower(name);
    let buffer = this.buffers.get(id);
    if (!buffer) {
      const ts = nowIso();
      buffer = {
        id,
        type: 'channel',
        name,
        topic: '',
        topicSetBy: '',
        topicSetAt: null,
        joined: true,
        createdAt: ts,
        lastActivityAt: ts,
        users: new Map(),
        messages: [],
      };
      this.buffers.set(id, buffer);
      this._emitBuffer(buffer);
    } else {
      buffer.joined = true;
      if (buffer.name !== name) buffer.name = name;
    }
    return buffer;
  }

  _ensureQuery(nick) {
    const id = queryId(nick);
    let buffer = this.buffers.get(id);
    if (!buffer) {
      const ts = nowIso();
      buffer = {
        id,
        type: 'query',
        name: nick,
        topic: '',
        topicSetBy: '',
        topicSetAt: null,
        joined: false,
        online: true,
        createdAt: ts,
        lastActivityAt: ts,
        users: new Map(),
        messages: [],
      };
      this.buffers.set(id, buffer);
      this._emitBuffer(buffer);
    }
    return buffer;
  }

  _serializeBuffer(buffer, includeMessages = false) {
    const data = {
      id: buffer.id,
      type: buffer.type,
      name: buffer.name,
      topic: buffer.topic,
      topicSetBy: buffer.topicSetBy,
      topicSetAt: buffer.topicSetAt,
      joined: buffer.joined,
      createdAt: buffer.createdAt,
      lastActivityAt: buffer.lastActivityAt,
      users: buffer.type === 'channel' ? this._sortedUsers(buffer) : [],
    };
    if (buffer.type === 'query') data.online = buffer.online !== false;
    if (includeMessages) data.messages = buffer.messages;
    return data;
  }

  _emitBuffer(buffer) {
    this.bus.emit('buffer', { buffer: this._serializeBuffer(buffer, false) });
  }

  _sortedUsers(buffer) {
    const rankOf = (user) => {
      for (let i = 0; i < this.prefix.symbols.length; i += 1) {
        const symbol = this.prefix.symbols[i];
        const mode = this.prefix.bySymbol[symbol];
        if (user.modes.has(mode)) return i;
      }
      return this.prefix.symbols.length;
    };
    return [...buffer.users.values()]
      .map((user) => {
        const modes = [...user.modes];
        const prefix = this.prefix.symbols
          .filter((symbol) => user.modes.has(this.prefix.bySymbol[symbol]))
          .join('');
        return { nick: user.nick, modes, prefix };
      })
      .sort((a, b) => {
        const diff = rankOf({ modes: new Set(a.modes) }) - rankOf({ modes: new Set(b.modes) });
        if (diff !== 0) return diff;
        return a.nick.localeCompare(b.nick, 'pt-BR', { sensitivity: 'base' });
      });
  }

  _addUser(channel, nick, modes = []) {
    const key = ircLower(nick);
    let user = channel.users.get(key);
    if (!user) {
      user = { nick, modes: new Set() };
      channel.users.set(key, user);
    }
    user.nick = nick;
    for (const mode of modes) user.modes.add(mode);
    return user;
  }

  _addMessage(bufferId, data) {
    const buffer = this.buffers.get(bufferId);
    if (!buffer) return null;
    const message = {
      id: this._nextId(),
      ts: nowIso(),
      kind: 'chat',
      text: '',
      ...data,
    };
    buffer.messages.push(message);
    if (buffer.messages.length > MAX_BUFFER_MESSAGES) {
      buffer.messages.splice(0, buffer.messages.length - MAX_BUFFER_MESSAGES);
    }
    buffer.lastActivityAt = message.ts;
    this.bus.emit('message', { bufferId, message });
    return message;
  }

  _addStatus(kind, text, extra = {}) {
    const buffer = this._ensureStatusBuffer();
    return this._addMessage(STATUS_ID, { kind, text, ...extra });
  }

  _localError(bufferId, text, { toast = true } = {}) {
    const id = this.buffers.has(bufferId) ? bufferId : STATUS_ID;
    this._addMessage(id, { kind: 'error', text });
    if (toast) this._toast('error', text);
  }

  _requireConnected() {
    if (this.status !== 'connected') {
      const message =
        this.status === 'registering' || this.status === 'connecting'
          ? 'Aguarde o registro no servidor terminar.'
          : 'Você não está conectado.';
      this._toast('error', message);
      return false;
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // Ciclo de vida da conexão
  // ---------------------------------------------------------------------------

  connect(params = {}) {
    if (this.status !== 'disconnected') {
      throw new Error('Já existe uma conexão ativa.');
    }
    const wsUrl = String(params.wsUrl ?? '').trim();
    let host = String(params.host ?? '').trim();
    let port = Number(params.port);
    let tls = params.tls !== false;
    if (wsUrl) {
      let parsed;
      try {
        parsed = new URL(wsUrl);
      } catch {
        throw new Error('URL WebSocket inválida. Use wss://servidor/caminho.');
      }
      if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
        throw new Error('A URL WebSocket deve começar com wss:// ou ws://.');
      }
      if (!parsed.hostname) throw new Error('A URL WebSocket não tem servidor.');
      host = parsed.hostname;
      port = parsed.port ? Number(parsed.port) : (parsed.protocol === 'wss:' ? 443 : 80);
      tls = parsed.protocol === 'wss:';
    }
    let nick = String(params.nick ?? '').trim();
    const username = String(params.username ?? '').trim() || nick;
    const realname = String(params.realname ?? '').trim() || nick;
    const channelInput = String(params.channel ?? '').trim();

    if (!host) throw new Error('Informe o servidor.');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Porta inválida.');
    if (!nick) throw new Error('Informe um apelido (nick).');
    if (/\s/.test(nick) || /[,*?!@:#&]/.test(nick)) {
      throw new Error('Apelido inválido: use letras, números, _ ou - sem espaços.');
    }
    if (nick.length > 30) nick = nick.slice(0, 30);
    if (/\s/.test(username)) throw new Error('Usuário inválido: não use espaços.');
    if (/[\r\n]/.test(realname)) throw new Error('Nome real inválido.');

    const autoJoin = channelInput
      .split(/[\s,]+/)
      .map((name) => name.trim())
      .filter(Boolean)
      .map((name) => (isChannelName(name) ? name : `#${name}`));

    this._resetState();
    this.options = { host, port, tls, wsUrl, username, realname, autoJoin };
    this.status = 'connecting';
    this.desiredNick = nick;
    this.nick = nick;
    this.username = username;
    this.realname = realname;
    this._nickBase = nick;

    const statusBuffer = this._createStatusBuffer();
    this._emitConnection();
    this._emitBuffer(statusBuffer);
    const targetLabel = wsUrl || `${host}:${port}`;
    const transportLabel = wsUrl ? 'WebSocket' : (tls ? 'TLS' : 'texto puro');
    this._addStatus('system', `Conectando a ${targetLabel} (${transportLabel})…`);

    try {
      this.connection.connect({ host, port, tls, wsUrl });
    } catch (error) {
      this._onSocketError(error);
      this._onClose({ intentional: false, error });
    }
  }

  disconnect(reason = 'IRCraft v2.0') {
    if (this.status === 'disconnected') return false;
    this._disconnectRequested = true;
    this._disconnectReason = reason;
    if (this.connection.socket) {
      this.connection.disconnect(reason);
    } else {
      this._onClose({ intentional: true, error: null });
    }
    return true;
  }

  _onOpen() {
    if (this.status !== 'connecting') return;
    this.status = 'registering';
    this._errorMessageShown = false;
    this._serverErrorText = null;
    this._emitConnection();
    this._addStatus('system', `Conectado. Registrando como ${this.desiredNick}…`);
    this.connection.send('NICK', this.desiredNick);
    this.connection.send('USER', this.username, '0', '*', this.realname);
    clearTimeout(this._registrationTimer);
    this._registrationTimer = setTimeout(() => {
      if (this.status === 'registering') {
        const text = 'Tempo esgotado aguardando o registro do apelido.';
        this._addStatus('error', text);
        this._toast('error', text);
        this._disconnectReason = text;
        this._disconnectRequested = true;
        this.connection.disconnect('Registration timeout');
      }
    }, REGISTRATION_TIMEOUT_MS);
    if (typeof this._registrationTimer.unref === 'function') this._registrationTimer.unref();
  }

  _onSocketError(error) {
    const text = translateConnectionError(error);
    this._errorMessageShown = true;
    this._addStatus('error', `Erro de conexão: ${text}`);
  }

  _onClose(info) {
    clearTimeout(this._registrationTimer);
    this._registrationTimer = null;
    const wasStatus = this.status;
    const intentional = Boolean(info.intentional || this._disconnectRequested);
    const errorText = intentional
      ? null
      : info.error
        ? translateConnectionError(info.error)
        : this._serverErrorText || null;
    const reason = intentional
      ? this._disconnectReason || 'Desconectado.'
      : errorText || 'Conexão encerrada pelo servidor.';

    if (wasStatus !== 'disconnected') {
      if (intentional) {
        this._addStatus('system', `Desconectado de ${this.options?.host || 'servidor'}.`);
      } else if (info.error) {
        if (!this._errorMessageShown) this._addStatus('error', `Erro de conexão: ${errorText}`);
        else this._addStatus('system', 'Conexão encerrada.');
      } else if (this._serverErrorText) {
        if (!this._errorMessageShown) this._addStatus('error', `O servidor encerrou a conexão: ${this._serverErrorText}`);
        else this._addStatus('system', 'Conexão encerrada.');
      } else {
        this._addStatus('error', 'Conexão encerrada pelo servidor.');
      }
      if (this.channelList.listing) {
        this._endChannelListError('Conexão encerrada durante a lista de canais.');
      }
    }

    this.status = 'disconnected';
    this._disconnectRequested = false;
    const disconnectReason = this._disconnectReason;
    this._disconnectReason = null;
    this.lastDisconnect = {
      reason,
      wasError: !intentional && wasStatus !== 'disconnected',
      intentional,
      at: nowIso(),
    };
    this._emitConnection({
      reason: disconnectReason || reason,
      error: !intentional ? errorText : null,
      intentional,
    });
  }

  // ---------------------------------------------------------------------------
  // Recebimento e roteamento de mensagens
  // ---------------------------------------------------------------------------

  _onLine(message) {
    const { command, params, prefix } = message;
    if (!command) return;
    if (/^\d{3}$/.test(command)) {
      this._handleNumeric(command, params, prefix, message);
      return;
    }
    switch (command) {
      case 'PING':
        break; // respondido no transporte
      case 'PRIVMSG':
        this._handlePrivmsg(prefix, params);
        break;
      case 'NOTICE':
        this._handleNotice(prefix, params);
        break;
      case 'JOIN':
        this._handleJoin(prefix, params);
        break;
      case 'PART':
        this._handlePart(prefix, params);
        break;
      case 'KICK':
        this._handleKick(prefix, params);
        break;
      case 'QUIT':
        this._handleQuit(prefix, params);
        break;
      case 'NICK':
        this._handleNick(prefix, params);
        break;
      case 'TOPIC':
        this._handleTopic(prefix, params);
        break;
      case 'MODE':
        this._handleMode(prefix, params);
        break;
      case 'ERROR':
        this._serverErrorText = params[0] || 'Erro enviado pelo servidor.';
        this._errorMessageShown = true;
        this._addStatus('error', `O servidor informou: ${this._serverErrorText}`);
        break;
      case 'WALLOPS':
        this._addStatus('notice', `[WALLOPS] ${params[0] || ''}`.trim());
        break;
      default:
        break;
    }
  }

  _handleNumeric(num, params, prefix, message) {
    switch (num) {
      case '001': {
        clearTimeout(this._registrationTimer);
        this._registrationTimer = null;
        const wasRegistered = this.status === 'connected';
        this.status = 'connected';
        this.nick = params[0] || this.desiredNick;
        this.desiredNick = this.nick;
        this.welcome = params[1] || '';
        this.serverName = prefix || this.serverName || this.options?.host || '';
        this._connectedAt = nowIso();
        this._nickAttempts = 0;
        this._errorMessageShown = false;
        if (!wasRegistered) {
          this._addStatus('system', `Registrado com sucesso como ${this.nick} em ${this.serverName}.`);
          this._emitConnection();
          const autoJoin = this.options?.autoJoin || [];
          for (const channel of autoJoin) {
            this._sendJoin(channel);
          }
        }
        break;
      }
      case '002':
        break;
      case '003':
        break;
      case '004': {
        const version = params[2] || '';
        if (version && version !== this.serverVersion) {
          this.serverVersion = version;
          this._emitConnection();
        }
        break;
      }
      case '005': {
        let networkChanged = false;
        for (const token of params.slice(1, -1)) {
          if (!token || !token.includes('=')) {
            this.isupport[token] = '1';
            continue;
          }
          const eq = token.indexOf('=');
          const key = token.slice(0, eq).toUpperCase();
          const value = token.slice(eq + 1);
          this.isupport[key] = value;
          if (key === 'CHANTYPES' && value) this.chantypes = value;
          if (key === 'PREFIX') this._applyPrefix(value);
          if (key === 'NETWORK' && value && value !== this.network) {
            this.network = value;
            networkChanged = true;
          }
        }
        if (networkChanged) this._emitConnection();
        break;
      }
      case '250':
      case '251':
      case '252':
      case '253':
      case '254':
      case '255':
      case '265':
      case '266': {
        const text = params[params.length - 1] || '';
        if (text) this._addStatus('notice', text, { meta: { numeric: num } });
        break;
      }
      case '375':
        this._addStatus('system', params[1] || 'Início do MOTD');
        break;
      case '372': {
        const text = (params[1] || '').replace(/^- /, '');
        this._addStatus('motd', text);
        break;
      }
      case '376':
        this._addStatus('system', params[1] || 'Fim do MOTD');
        break;
      case '422':
        this._addStatus('notice', params[1] || 'O servidor não tem MOTD.');
        break;
      case '331': {
        const channel = this._getChannel(params[1] || '');
        if (channel) {
          channel.topic = '';
          channel.topicSetBy = '';
          channel.topicSetAt = null;
          this._emitBuffer(channel);
        }
        break;
      }
      case '332': {
        const channel = this._getChannel(params[1] || '');
        if (channel) {
          channel.topic = params[2] || '';
          this._emitBuffer(channel);
          this._addMessage(channel.id, {
            kind: 'topic',
            text: `Tópico do canal: ${channel.topic || '(vazio)'}`,
            meta: { topic: true },
          });
        }
        break;
      }
      case '333': {
        const channel = this._getChannel(params[1] || '');
        if (channel) {
          channel.topicSetBy = params[2] || '';
          channel.topicSetAt = unixToIso(params[3]);
          this._emitBuffer(channel);
        }
        break;
      }
      case '353': {
        const channel = this._getChannel(params[2] || '');
        if (!channel) break;
        const names = (params[3] || '').split(/\s+/).filter(Boolean);
        for (const raw of names) {
          let token = raw;
          const modes = [];
          while (token.length > 1 && this.prefix.bySymbol[token[0]]) {
            modes.push(this.prefix.bySymbol[token[0]]);
            token = token.slice(1);
          }
          if (token) this._addUser(channel, token, modes);
        }
        break;
      }
      case '366': {
        const channel = this._getChannel(params[1] || '');
        if (channel) this._emitBuffer(channel);
        break;
      }
      case '321': {
        this._startChannelList(params[1] || '');
        break;
      }
      case '322': {
        if (!this.channelList.listing) this._startChannelList('');
        const name = params[1] || '';
        if (!name) break;
        if (this.channelList.items.length >= MAX_CHANNEL_LIST) {
          this.channelList.truncated = true;
          break;
        }
        const item = {
          name,
          users: Number.parseInt(params[2], 10) || 0,
          topic: params[3] || '',
        };
        this.channelList.items.push(item);
        this.channelList.count = this.channelList.items.length;
        this._listChunk.push(item);
        this._scheduleListFlush();
        break;
      }
      case '323': {
        this._flushListChunk();
        if (!this.channelList.listing) this._startChannelList('');
        this.channelList.listing = false;
        this.channelList.complete = true;
        this.channelList.count = this.channelList.items.length;
        this.channelList.updatedAt = nowIso();
        this.bus.emit('channelList', {
          phase: 'end',
          complete: true,
          total: this.channelList.count,
          truncated: this.channelList.truncated,
          mask: this.channelList.mask,
        });
        this._addStatus(
          'system',
          `Lista de canais recebida: ${this.channelList.count} canais${this.channelList.truncated ? ' (limite atingido)' : ''}.`,
        );
        break;
      }
      case '263':
      case '416': {
        const text = params[params.length - 1] || 'Não foi possível listar os canais agora.';
        if (this.channelList.listing) this._endChannelListError(text);
        else this._addStatus('error', text, { meta: { numeric: num } });
        break;
      }
      case '432':
      case '437':
      case '433': {
        const text = params[params.length - 1] || 'Apelido indisponível.';
        if (this.status === 'registering') {
          this._tryNextNick(text);
        } else {
          this._addStatus('error', text, { meta: { numeric: num } });
          this._toast('error', text);
        }
        break;
      }
      case '311': {
        const nick = params[1] || '';
        const user = params[2] || '';
        const host = params[3] || '';
        const real = params[5] || '';
        this._addStatus('notice', `WHOIS ${nick}: ${user}@${host}${real ? ` — ${real}` : ''}`, {
          meta: { numeric: num, nick },
        });
        break;
      }
      case '312': {
        this._addStatus('notice', `WHOIS servidor: ${params[2] || ''}${params[3] ? ` (${params[3]})` : ''}`, {
          meta: { numeric: num, nick: params[1] },
        });
        break;
      }
      case '313':
        this._addStatus('notice', `WHOIS ${params[1] || ''}: operador da rede.`, { meta: { numeric: num } });
        break;
      case '317': {
        const idle = Number(params[2] || 0);
        const signon = unixToIso(params[3]);
        this._addStatus(
          'notice',
          `WHOIS ${params[1] || ''}: ${idle}s ocioso${signon ? `, conectado desde ${signon}` : ''}.`,
          { meta: { numeric: num } },
        );
        break;
      }
      case '318':
        this._addStatus('notice', `WHOIS ${params[1] || ''}: fim da consulta.`, { meta: { numeric: num } });
        break;
      case '319':
        this._addStatus('notice', `WHOIS ${params[1] || ''} canais: ${params[2] || '(nenhum)'}`, { meta: { numeric: num } });
        break;
      case '330':
        this._addStatus('notice', `WHOIS ${params[1] || ''}: conta ${params[2] || ''}.`, { meta: { numeric: num } });
        break;
      case '671':
        this._addStatus('notice', `WHOIS ${params[1] || ''}: ${params[2] || 'conexão segura'}.`, { meta: { numeric: num } });
        break;
      case '301':
        this._addStatus('notice', `WHOIS ${params[1] || ''}: ausente — ${params[2] || ''}`, { meta: { numeric: num } });
        break;
      default: {
        const text = params[params.length - 1] || `Resposta numérica ${num}`;
        const isError = Number(num) >= 400;
        this._addStatus(isError ? 'error' : 'notice', text, { meta: { numeric: num } });
        break;
      }
    }
  }

  _tryNextNick(reason) {
    this._nickAttempts += 1;
    if (this._nickAttempts > 6) {
      const text = `Não foi possível registrar um apelido: ${reason}`;
      this._addStatus('error', text);
      this._toast('error', text);
      this._disconnectReason = text;
      this._disconnectRequested = true;
      this.connection.disconnect('Nickname unavailable');
      return;
    }
    const base = (this._nickBase || this.desiredNick || 'ircraft').replace(
      /[^A-Za-z0-9_\-\[\]\\`^{}|]/g,
      '',
    ) || 'ircraft';
    let candidate;
    if (this._nickAttempts <= 4) {
      candidate = `${base.slice(0, 24)}${'_'.repeat(this._nickAttempts)}`;
    } else {
      candidate = `${base.slice(0, 16)}${Math.floor(100 + Math.random() * 900)}`;
    }
    this.desiredNick = candidate;
    this.nick = candidate;
    this.connection.send('NICK', candidate);
    this._addStatus('notice', `${reason} Tentando o apelido "${candidate}"…`);
  }

  _handlePrivmsg(prefix, params) {
    const sender = parsePrefix(prefix).nick;
    const target = params[0] || '';
    const rawText = params[1] ?? '';
    if (!sender || !target) return;
    let kind = 'chat';
    let text = rawText;
    if (rawText.startsWith('\u0001')) {
      const inner = rawText.replace(/^\u0001/, '').replace(/\u0001$/, '');
      const space = inner.indexOf(' ');
      const ctcp = (space === -1 ? inner : inner.slice(0, space)).toUpperCase();
      const arg = space === -1 ? '' : inner.slice(space + 1);
      if (ctcp === 'ACTION') {
        kind = 'action';
        text = arg;
      } else {
        kind = 'notice';
        text = `[CTCP ${ctcp}]${arg ? ` ${arg}` : ''}`;
      }
    }

    if (isChannelName(target, this.chantypes)) {
      const channel = this._getChannel(target);
      if (!channel) return;
      this._addMessage(channel.id, {
        kind,
        nick: sender,
        text,
        self: ircEquals(sender, this.nick),
      });
      return;
    }

    if (!ircEquals(target, this.nick)) return;
    const query = this._ensureQuery(sender);
    query.online = true;
    if (query.name !== sender) {
      query.name = sender;
      this._emitBuffer(query);
    }
    this._addMessage(query.id, {
      kind,
      nick: sender,
      text,
      self: ircEquals(sender, this.nick),
    });
  }

  _handleNotice(prefix, params) {
    const sender = parsePrefix(prefix).nick;
    const target = params[0] || '';
    const text = params[1] ?? '';
    if (isChannelName(target, this.chantypes)) {
      const channel = this._getChannel(target);
      if (channel) this._addMessage(channel.id, { kind: 'notice', nick: sender, text });
      return;
    }
    const query = this.buffers.get(queryId(sender));
    if (query && query.type === 'query') {
      this._addMessage(query.id, { kind: 'notice', nick: sender, text });
      return;
    }
    const label = sender && !ircEquals(sender, this.nick) ? `${sender}: ` : '';
    this._addStatus('notice', `${label}${text}`, { nick: sender || undefined });
  }

  _handleJoin(prefix, params) {
    const nick = parsePrefix(prefix).nick;
    if (!nick) return;
    const channels = (params[0] || '').split(',').filter(Boolean);
    for (const name of channels) {
      if (ircEquals(nick, this.nick)) {
        const channel = this._ensureChannel(name);
        channel.joined = true;
        this._addUser(channel, this.nick, []);
        this._emitBuffer(channel);
        this._addMessage(channel.id, {
          kind: 'join',
          nick: this.nick,
          self: true,
          text: `Você entrou em ${channel.name}.`,
        });
        this.bus.emit('buffer:activate', { id: channel.id });
      } else {
        const channel = this._getChannel(name);
        if (!channel) continue;
        this._addUser(channel, nick, []);
        this._emitBuffer(channel);
        this._addMessage(channel.id, { kind: 'join', nick, text: `${nick} entrou no canal.` });
      }
    }
  }

  _handlePart(prefix, params) {
    const nick = parsePrefix(prefix).nick;
    const reason = params[1] || '';
    const channels = (params[0] || '').split(',').filter(Boolean);
    for (const name of channels) {
      const channel = this._getChannel(name);
      if (!channel) continue;
      if (ircEquals(nick, this.nick)) {
        this._addMessage(channel.id, {
          kind: 'part',
          nick,
          self: true,
          text: `Você saiu de ${channel.name}${reason ? ` (${reason})` : ''}.`,
        });
        this.buffers.delete(channel.id);
        this.bus.emit('buffer:remove', { id: channel.id, reason: 'part', name: channel.name });
        this._addStatus('system', `Você saiu de ${channel.name}${reason ? ` (${reason})` : ''}.`);
      } else {
        channel.users.delete(ircLower(nick));
        this._emitBuffer(channel);
        this._addMessage(channel.id, {
          kind: 'part',
          nick,
          text: `${nick} saiu do canal${reason ? ` (${reason})` : ''}.`,
        });
      }
    }
  }

  _handleKick(prefix, params) {
    const by = parsePrefix(prefix).nick;
    const name = params[0] || '';
    const victim = params[1] || '';
    const reason = params[2] || '';
    const channel = this._getChannel(name);
    if (!channel) return;
    if (ircEquals(victim, this.nick)) {
      this._addMessage(channel.id, {
        kind: 'kick',
        nick: by,
        self: true,
        text: `Você foi expulso de ${channel.name} por ${by}${reason ? `: ${reason}` : ''}.`,
      });
      this.buffers.delete(channel.id);
      this.bus.emit('buffer:remove', { id: channel.id, reason: 'kick', name: channel.name });
      this._addStatus('system', `Você foi expulso de ${channel.name} por ${by}${reason ? `: ${reason}` : ''}.`);
    } else {
      channel.users.delete(ircLower(victim));
      this._emitBuffer(channel);
      this._addMessage(channel.id, {
        kind: 'kick',
        nick: by,
        text: `${victim} foi expulso por ${by}${reason ? `: ${reason}` : ''}.`,
      });
    }
  }

  _handleQuit(prefix, params) {
    const nick = parsePrefix(prefix).nick;
    if (!nick) return;
    const reason = params[0] || '';
    for (const buffer of [...this.buffers.values()]) {
      if (buffer.type === 'channel' && buffer.users.has(ircLower(nick))) {
        buffer.users.delete(ircLower(nick));
        this._emitBuffer(buffer);
        this._addMessage(buffer.id, {
          kind: 'quit',
          nick,
          text: `${nick} saiu da rede${reason ? ` (${reason})` : ''}.`,
        });
      } else if (buffer.type === 'query' && ircEquals(buffer.name, nick)) {
        buffer.online = false;
        this._emitBuffer(buffer);
        this._addMessage(buffer.id, {
          kind: 'quit',
          nick,
          text: `${nick} saiu da rede${reason ? ` (${reason})` : ''}.`,
        });
      }
    }
  }

  _handleNick(prefix, params) {
    const oldNick = parsePrefix(prefix).nick;
    const newNick = params[0] || '';
    if (!oldNick || !newNick) return;
    const self = ircEquals(oldNick, this.nick);

    for (const buffer of [...this.buffers.values()]) {
      if (buffer.type !== 'channel') continue;
      const key = ircLower(oldNick);
      const user = buffer.users.get(key);
      if (!user) continue;
      buffer.users.delete(key);
      user.nick = newNick;
      buffer.users.set(ircLower(newNick), user);
      this._emitBuffer(buffer);
      this._addMessage(buffer.id, {
        kind: 'nick',
        nick: oldNick,
        text: `${oldNick} agora é ${newNick}.`,
      });
    }

    if (self) {
      const previous = this.nick;
      this.nick = newNick;
      this.desiredNick = newNick;
      this._addStatus('nick', `Você agora é conhecido como ${newNick}.`);
      this.bus.emit('nick', { oldNick: previous, newNick, self: true });
    } else {
      this._renameQueryBuffer(oldNick, newNick);
      this.bus.emit('nick', { oldNick, newNick, self: false });
    }
  }

  _renameQueryBuffer(oldNick, newNick) {
    const oldId = queryId(oldNick);
    const buffer = this.buffers.get(oldId);
    if (!buffer || buffer.type !== 'query') return;
    const newId = queryId(newNick);
    const target = this.buffers.get(newId);
    if (target && target !== buffer) {
      target.messages = [...buffer.messages, ...target.messages].slice(-MAX_BUFFER_MESSAGES);
      target.name = newNick;
      target.online = buffer.online !== false || target.online !== false;
      target.lastActivityAt = nowIso();
      this.buffers.delete(oldId);
      this.bus.emit('buffer:rename', {
        oldId,
        newId,
        buffer: this._serializeBuffer(target, false),
      });
    } else {
      this.buffers.delete(oldId);
      buffer.id = newId;
      buffer.name = newNick;
      this.buffers.set(newId, buffer);
      this.bus.emit('buffer:rename', {
        oldId,
        newId,
        buffer: this._serializeBuffer(buffer, false),
      });
    }
  }

  _handleTopic(prefix, params) {
    const setter = parsePrefix(prefix).nick;
    const channel = this._getChannel(params[0] || '');
    if (!channel) return;
    const topic = params[1] ?? '';
    channel.topic = topic;
    channel.topicSetBy = setter;
    channel.topicSetAt = nowIso();
    this._emitBuffer(channel);
    this._addMessage(channel.id, {
      kind: 'topic',
      nick: setter,
      text: topic ? `${setter} definiu o tópico: ${topic}` : `${setter} removeu o tópico.`,
    });
  }

  _handleMode(prefix, params) {
    const setter = parsePrefix(prefix).nick;
    const target = params[0] || '';
    const modes = params[1] || '';
    const args = params.slice(2);
    if (isChannelName(target, this.chantypes)) {
      const channel = this._getChannel(target);
      if (!channel) return;
      let changedUsers = false;
      let sign = '+';
      let argIndex = 0;
      for (const mode of modes) {
        if (mode === '+' || mode === '-') {
          sign = mode;
          continue;
        }
        const prefixMode = this.prefix.byMode[mode] ? mode : null;
        if (prefixMode) {
          const nick = args[argIndex];
          argIndex += 1;
          if (!nick) continue;
          const user = channel.users.get(ircLower(nick));
          if (user) {
            if (sign === '+') user.modes.add(mode);
            else user.modes.delete(mode);
            changedUsers = true;
          }
        }
      }
      if (changedUsers) this._emitBuffer(channel);
      if (modes) {
        const text = `${modes}${args.length ? ` ${args.join(' ')}` : ''}`;
        this._addMessage(channel.id, {
          kind: 'mode',
          nick: setter,
          text: `${setter} definiu o modo ${text} em ${channel.name}.`,
        });
      }
    } else if (ircEquals(target, this.nick)) {
      this._addStatus('notice', `Seu modo de usuário agora é ${modes || '(vazio)'}.`);
    }
  }

  // ---------------------------------------------------------------------------
  // Lista de canais
  // ---------------------------------------------------------------------------

  _startChannelList(mask = '') {
    clearTimeout(this._listFlushTimer);
    this._listFlushTimer = null;
    this._listChunk = [];
    this.channelList = {
      items: [],
      listing: true,
      complete: false,
      count: 0,
      truncated: false,
      updatedAt: nowIso(),
      error: null,
      mask: mask || '',
    };
    this.bus.emit('channelList', { phase: 'start', mask: this.channelList.mask });
  }

  _scheduleListFlush() {
    if (this._listChunk.length >= LIST_CHUNK_SIZE) {
      this._flushListChunk();
      return;
    }
    if (this._listFlushTimer) return;
    this._listFlushTimer = setTimeout(() => {
      this._listFlushTimer = null;
      this._flushListChunk();
    }, 120);
    if (typeof this._listFlushTimer.unref === 'function') this._listFlushTimer.unref();
  }

  _flushListChunk() {
    clearTimeout(this._listFlushTimer);
    this._listFlushTimer = null;
    if (this._listChunk.length === 0) return;
    const items = this._listChunk;
    this._listChunk = [];
    this.bus.emit('channelList', {
      phase: 'chunk',
      items,
      total: this.channelList.items.length,
    });
  }

  _endChannelListError(text) {
    clearTimeout(this._listFlushTimer);
    this._listFlushTimer = null;
    this._listChunk = [];
    this.channelList.listing = false;
    this.channelList.complete = false;
    this.channelList.error = text;
    this.channelList.updatedAt = nowIso();
    this.bus.emit('channelList', {
      phase: 'end',
      complete: false,
      error: text,
      total: this.channelList.items.length,
      truncated: this.channelList.truncated,
      mask: this.channelList.mask,
    });
    this._addStatus('error', text);
    this._toast('error', text);
  }

  // ---------------------------------------------------------------------------
  // Operações do cliente (chamadas por comandos e pela API)
  // ---------------------------------------------------------------------------

  _sendJoin(channel, key = '') {
    if (!this.connection.isOpen) return false;
    if (key) return this.connection.send('JOIN', channel, key);
    return this.connection.send('JOIN', channel);
  }

  joinChannel(channel, key = '') {
    if (!this._requireConnected()) return false;
    let name = String(channel ?? '').trim();
    if (!name) {
      this._toast('error', 'Informe o canal. Exemplo: /join #ircraft');
      return false;
    }
    if (/[\s,]/.test(name)) {
      this._toast('error', 'Nome de canal inválido.');
      return false;
    }
    if (!isChannelName(name, this.chantypes)) name = `#${name}`;
    if (name.length > 64) {
      this._toast('error', 'Nome de canal longo demais.');
      return false;
    }
    const existing = this._getChannel(name);
    if (existing && existing.joined) {
      this.bus.emit('buffer:activate', { id: existing.id });
      this._toast('info', `Você já está em ${existing.name}.`);
      return true;
    }
    this._sendJoin(name, key);
    return true;
  }

  partChannel(channel, reason = '') {
    if (!this._requireConnected()) return false;
    const buffer = this._getChannel(channel);
    if (!buffer) {
      this._toast('error', `Você não está no canal ${channel}.`);
      return false;
    }
    const cleanReason = String(reason ?? '').replace(/[\r\n]+/g, ' ').trim();
    if (cleanReason) this.connection.send('PART', buffer.name, cleanReason);
    else this.connection.send('PART', buffer.name);
    return true;
  }

  changeNick(newNick) {
    if (!this._requireConnected()) return false;
    const nick = String(newNick ?? '').trim();
    if (!nick) {
      this._toast('error', 'Informe o novo apelido. Exemplo: /nick novo_nick');
      return false;
    }
    if (/\s/.test(nick) || /[,*?!@:#&]/.test(nick)) {
      this._toast('error', 'Apelido inválido: use letras, números, _ ou - sem espaços.');
      return false;
    }
    if (nick.length > 30) {
      this._toast('error', 'O apelido deve ter no máximo 30 caracteres.');
      return false;
    }
    if (ircEquals(nick, this.nick)) {
      this._toast('info', `Você já é ${this.nick}.`);
      return false;
    }
    this.connection.send('NICK', nick);
    return true;
  }

  sendMessage(target, text, { action = false } = {}) {
    if (!this._requireConnected()) return null;
    const cleanTarget = String(target ?? '').trim();
    let body = String(text ?? '').replace(/\r\n?/g, '\n').trim();
    if (!cleanTarget) {
      this._toast('error', 'Destinatário vazio.');
      return null;
    }
    if (!body) return null;

    const isChannel = isChannelName(cleanTarget, this.chantypes);
    let buffer;
    let sendTarget;
    if (isChannel) {
      buffer = this._getChannel(cleanTarget);
      if (!buffer) {
        this._toast('error', `Você não está em ${cleanTarget}. Use /join ${cleanTarget} primeiro.`);
        return null;
      }
      sendTarget = buffer.name;
    } else {
      if (ircEquals(cleanTarget, this.nick)) {
        this._toast('error', 'Você não pode enviar mensagem para si mesmo.');
        return null;
      }
      const existing = this.buffers.get(queryId(cleanTarget));
      const wasNew = !existing;
      buffer = this._ensureQuery(cleanTarget);
      if (wasNew) {
        this._addMessage(buffer.id, { kind: 'system', text: `Conversa privada com ${cleanTarget}.` });
      }
      buffer.online = buffer.online !== false;
      sendTarget = buffer.name;
    }

    const chunks = splitMessage(body, action ? 380 : 400);
    if (chunks.length === 0) return null;
    for (const chunk of chunks) {
      const payload = action ? `\u0001ACTION ${chunk}\u0001` : chunk;
      this.connection.send('PRIVMSG', sendTarget, payload);
      this._addMessage(buffer.id, {
        kind: action ? 'action' : 'chat',
        nick: this.nick,
        text: chunk,
        self: true,
        target: sendTarget,
      });
    }
    return buffer.id;
  }

  openQuery(nick, { activate = true } = {}) {
    if (!this._requireConnected()) return null;
    const clean = String(nick ?? '').trim();
    if (!clean || /[\s,]/.test(clean) || isChannelName(clean, this.chantypes)) {
      this._toast('error', 'Apelido inválido para conversa privada.');
      return null;
    }
    if (ircEquals(clean, this.nick)) {
      this._toast('error', 'Você não pode abrir uma conversa consigo mesmo.');
      return null;
    }
    const existing = this.buffers.get(queryId(clean));
    const buffer = this._ensureQuery(clean);
    if (!existing) {
      this._addMessage(buffer.id, { kind: 'system', text: `Conversa privada com ${clean}.` });
    }
    if (activate) this.bus.emit('buffer:activate', { id: buffer.id });
    return buffer.id;
  }

  setTopic(channel, text) {
    if (!this._requireConnected()) return false;
    const buffer = this._getChannel(channel);
    if (!buffer) {
      this._toast('error', `Você não está no canal ${channel}.`);
      return false;
    }
    this.connection.send('TOPIC', buffer.name, String(text ?? ''));
    return true;
  }

  whois(nick) {
    if (!this._requireConnected()) return false;
    const clean = String(nick ?? '').trim();
    if (!clean || /[\s,]/.test(clean)) {
      this._toast('error', 'Informe um apelido para /whois.');
      return false;
    }
    this.connection.send('WHOIS', clean);
    this._addStatus('system', `Consultando WHOIS de ${clean}…`);
    return true;
  }

  listChannels(mask = '') {
    if (!this._requireConnected()) return false;
    if (this.channelList.listing) {
      this._toast('info', 'A lista de canais já está sendo recebida.');
      return true;
    }
    const cleanMask = String(mask ?? '').trim().split(/\s+/)[0] || '';
    if (cleanMask) this.connection.send('LIST', cleanMask);
    else this.connection.send('LIST');
    return true;
  }

  sendRaw(line) {
    if (!this._requireConnected()) return false;
    const clean = String(line ?? '').replace(/[\r\n]+/g, ' ').trim();
    if (!clean) {
      this._toast('error', 'Use /quote seguido de uma linha IRC.');
      return false;
    }
    return this.connection.sendRaw(clean);
  }

  clearBuffer(bufferId) {
    const buffer = this.buffers.get(bufferId);
    if (!buffer) return false;
    buffer.messages = [];
    this.bus.emit('buffer:clear', { id: bufferId });
    return true;
  }

  addLocalNotice(bufferId, text, kind = 'system') {
    const id = this.buffers.has(bufferId) ? bufferId : STATUS_ID;
    return this._addMessage(id, { kind, text });
  }

  snapshot() {
    return {
      version: APP_VERSION,
      connection: this._connectionInfo(),
      buffers: [...this.buffers.values()].map((buffer) => this._serializeBuffer(buffer, true)),
      channelList: {
        items: this.channelList.items,
        listing: this.channelList.listing,
        complete: this.channelList.complete,
        count: this.channelList.count,
        truncated: this.channelList.truncated,
        updatedAt: this.channelList.updatedAt,
        error: this.channelList.error,
        mask: this.channelList.mask,
      },
    };
  }
}
