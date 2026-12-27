// IRCraft — interface web (JavaScript sem dependências externas)
// No app local fala com o servidor Node via API JSON + SSE. No site estático
// (GitHub Pages) usa o mesmo núcleo IRC rodando no navegador via WebSocket.
// Nunca usa innerHTML com dados vindos do IRC: todo texto entra por textContent.

const STORAGE_KEY = 'ircraft.settings.v1';
const ACTIVE_KEY = 'ircraft.active.v1';
const MAX_MESSAGES = 800;
const MAX_CHANNEL_ROWS = 250;
const BROWSER_MODE = typeof window !== 'undefined' && window.IRCRAFT_MODE === 'browser';

const NICK_COLORS = [
  '#ffb27a', '#7dd3fc', '#86efac', '#fda4af', '#c4b5fd', '#fde68a',
  '#67e8f9', '#f0abfc', '#93c5fd', '#fca5a5', '#a7f3d0', '#fdba74',
];

const STATUS_LABELS = {
  connecting: 'Conectando…',
  registering: 'Registrando apelido…',
  connected: 'Conectado',
  disconnected: 'Desconectado',
};

const KIND_META = {
  join: { icon: '→', label: 'entrou' },
  part: { icon: '←', label: 'saiu' },
  quit: { icon: '×', label: 'saiu da rede' },
  kick: { icon: '✕', label: 'expulso' },
  nick: { icon: '↻', label: 'apelido' },
  topic: { icon: '#', label: 'tópico' },
  mode: { icon: '±', label: 'modo' },
  notice: { icon: 'i', label: 'aviso' },
  error: { icon: '!', label: 'erro' },
  system: { icon: '·', label: 'sistema' },
  motd: { icon: '·', label: 'motd' },
};

const $ = (id) => document.getElementById(id);

const dom = {};
let eventSource = null;
let browserClient = null;

const UI_EVENTS = new Set([
  'connection', 'message', 'buffer', 'buffer:remove', 'buffer:rename',
  'buffer:activate', 'buffer:clear', 'channelList', 'toast', 'nick',
]);

const state = {
  connection: { status: 'disconnected' },
  buffers: new Map(),
  activeBufferId: null,
  channelList: emptyChannelList(),
  commands: [],
  modal: null,
  palette: { open: false, items: [], index: 0 },
  channelFilter: '',
  memberFilter: '',
  pendingNew: 0,
  drawer: null,
  helloReceived: false,
  sseOpen: false,
  connectBusy: false,
  channelUpdateScheduled: false,
  membersPanelFor: null,
  cursor: emptyCursor(),
  lastFocusedBeforeModal: null,
};

function emptyChannelList() {
  return {
    items: [],
    listing: false,
    complete: false,
    count: 0,
    truncated: false,
    error: null,
    updatedAt: null,
    mask: '',
  };
}

function emptyCursor() {
  return { dateKey: null, groupEl: null, groupNick: null, groupKind: null, groupTs: 0 };
}

function normalizeChannelList(raw) {
  const base = emptyChannelList();
  if (!raw || typeof raw !== 'object') return base;
  return {
    ...base,
    ...raw,
    items: Array.isArray(raw.items) ? raw.items : [],
  };
}

// -----------------------------------------------------------------------------
// Utilidades de DOM e formatação
// -----------------------------------------------------------------------------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name, className = 'icon') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.appendChild(use);
  return svg;
}

function initials(nick) {
  const clean = String(nick || '').replace(/^[~&@%+]+/, '').replace(/[^A-Za-z0-9À-ÿ]/g, '');
  if (!clean) return '?';
  return clean.slice(0, 2).toUpperCase();
}

function avatarText(name) {
  const parts = String(name || '').split(/[.\s_-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return initials(name || 'IR');
}

function nickColor(nick) {
  const text = String(nick || '').toLowerCase();
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return NICK_COLORS[hash % NICK_COLORS.length];
}

const timeFormatter = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

function formatTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return timeFormatter.format(date);
}

function formatDateTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return dateTimeFormatter.format(date);
}

function dateKeyOf(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dateLabel(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((today - target) / 86400000);
  if (diffDays === 0) return 'Hoje';
  if (diffDays === 1) return 'Ontem';
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function isMention(text, nick) {
  if (!nick) return false;
  const escaped = String(nick).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_\\-])${escaped}($|[^A-Za-z0-9_\\-])`, 'i').test(String(text || ''));
}

/** Insere texto com links http(s) clicáveis usando apenas nós de texto. */
function appendTextWithLinks(container, text) {
  const value = String(text ?? '');
  const pattern = /(https?:\/\/[^\s<>"']+)/g;
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(value)) !== null) {
    if (match.index > lastIndex) {
      container.appendChild(document.createTextNode(value.slice(lastIndex, match.index)));
    }
    let url = match[0];
    let trailing = '';
    const trailMatch = /[.,;:!?)\]]+$/.exec(url);
    if (trailMatch) {
      trailing = trailMatch[0];
      url = url.slice(0, -trailing.length);
    }
    const link = document.createElement('a');
    link.href = url;
    link.textContent = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    container.appendChild(link);
    if (trailing) container.appendChild(document.createTextNode(trailing));
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < value.length) {
    container.appendChild(document.createTextNode(value.slice(lastIndex)));
  }
}

// -----------------------------------------------------------------------------
// Configurações da tela de conexão
// -----------------------------------------------------------------------------

function loadSettingsIntoForm() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
  } catch {
    saved = {};
  }
  const defaults = {
    host: 'irc.libera.chat',
    port: '6697',
    tls: true,
    wsUrl: 'wss://testnet.ergo.chat/webirc',
    nick: `ircraft_${Math.floor(1000 + Math.random() * 9000)}`,
    channel: '',
    username: '',
    realname: '',
  };
  const settings = { ...defaults, ...saved };
  dom.connectHost.value = settings.host || defaults.host;
  dom.connectPort.value = String(settings.port || defaults.port);
  dom.connectTls.checked = settings.tls !== false;
  dom.connectWs.value = settings.wsUrl || defaults.wsUrl;
  dom.connectNick.value = settings.nick || defaults.nick;
  dom.connectChannel.value = settings.channel || '';
  dom.connectUsername.value = settings.username || '';
  dom.connectRealname.value = settings.realname || '';
  dom.connectWsField.hidden = !BROWSER_MODE;
  dom.connectHostRow.hidden = BROWSER_MODE;
  dom.connectTlsRow.hidden = BROWSER_MODE;
  dom.presetRowLocal.hidden = BROWSER_MODE;
  dom.presetRowBrowser.hidden = !BROWSER_MODE;
  syncPresetActive();
}

function readFormSettings() {
  return {
    host: dom.connectHost.value.trim(),
    port: dom.connectPort.value.trim(),
    tls: dom.connectTls.checked,
    wsUrl: dom.connectWs.value.trim(),
    nick: dom.connectNick.value.trim(),
    channel: dom.connectChannel.value.trim(),
    username: dom.connectUsername.value.trim(),
    realname: dom.connectRealname.value.trim(),
  };
}

function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // armazenamento indisponível: segue sem persistir
  }
}

function syncPresetActive() {
  if (BROWSER_MODE) {
    const wsUrl = dom.connectWs.value.trim().toLowerCase();
    for (const chip of document.querySelectorAll('#preset-row-browser .preset-chip')) {
      chip.classList.toggle('active', chip.dataset.ws.toLowerCase() === wsUrl);
    }
    return;
  }
  const host = dom.connectHost.value.trim().toLowerCase();
  const port = dom.connectPort.value.trim();
  const tls = dom.connectTls.checked;
  for (const chip of document.querySelectorAll('#preset-row-local .preset-chip')) {
    const matches = chip.dataset.host.toLowerCase() === host
      && chip.dataset.port === port
      && (chip.dataset.tls === 'true') === tls;
    chip.classList.toggle('active', matches);
  }
}

function showConnectBanner(level, text) {
  dom.connectError.hidden = false;
  dom.connectError.className = `form-banner ${level === 'info' ? 'info' : 'error'}`;
  dom.connectError.querySelector('use').setAttribute('href', level === 'info' ? '#i-info' : '#i-alert');
  dom.connectErrorText.textContent = text;
}

function hideConnectBanner() {
  dom.connectError.hidden = true;
  dom.connectErrorText.textContent = '';
}

function setConnectBusy(busy) {
  dom.connectSubmit.disabled = busy;
  dom.connectSubmit.querySelector('.btn-connect-label').textContent = busy ? 'Conectando…' : 'Conectar';
}

function bindConnectForm() {
  dom.connectForm.addEventListener('submit', handleConnectSubmit);
  for (const chip of document.querySelectorAll('#preset-row-local .preset-chip')) {
    chip.addEventListener('click', () => {
      dom.connectHost.value = chip.dataset.host;
      dom.connectPort.value = chip.dataset.port;
      dom.connectTls.checked = chip.dataset.tls === 'true';
      hideConnectBanner();
      syncPresetActive();
    });
  }
  for (const chip of document.querySelectorAll('#preset-row-browser .preset-chip')) {
    chip.addEventListener('click', () => {
      dom.connectWs.value = chip.dataset.ws;
      hideConnectBanner();
      syncPresetActive();
    });
  }
  dom.connectTls.addEventListener('change', () => {
    const port = dom.connectPort.value.trim();
    if (dom.connectTls.checked && port === '6667') dom.connectPort.value = '6697';
    if (!dom.connectTls.checked && port === '6697') dom.connectPort.value = '6667';
    syncPresetActive();
  });
  for (const input of [dom.connectHost, dom.connectPort]) {
    input.addEventListener('input', syncPresetActive);
  }
  dom.connectWs.addEventListener('input', syncPresetActive);
  for (const input of [dom.connectHost, dom.connectPort, dom.connectWs, dom.connectNick, dom.connectChannel, dom.connectUsername, dom.connectRealname]) {
    input.addEventListener('input', () => hideConnectBanner());
  }
}

async function handleConnectSubmit(event) {
  event.preventDefault();
  if (state.connectBusy) return;
  hideConnectBanner();
  const s = readFormSettings();
  const port = Number(s.port);
  let error = '';
  let parsedWs = null;
  if (BROWSER_MODE) {
    if (!s.wsUrl) error = 'Informe a URL WebSocket do servidor (wss://…).';
    else {
      try {
        parsedWs = new URL(s.wsUrl);
        if (parsedWs.protocol !== 'wss:' && parsedWs.protocol !== 'ws:') {
          error = 'A URL WebSocket deve começar com wss:// ou ws://.';
        } else if (!parsedWs.hostname) {
          error = 'A URL WebSocket não tem servidor.';
        } else if (parsedWs.protocol === 'ws:' && window.location.protocol === 'https:') {
          error = 'Este site usa HTTPS: use uma URL wss:// para conectar.';
        }
      } catch {
        error = 'URL WebSocket inválida. Exemplo: wss://testnet.ergo.chat/webirc';
      }
    }
  } else {
    if (!s.host) error = 'Informe o endereço do servidor.';
    else if (/\s/.test(s.host)) error = 'O endereço do servidor não pode conter espaços.';
    else if (!Number.isInteger(port) || port < 1 || port > 65535) error = 'Porta inválida. Use um número entre 1 e 65535.';
  }
  if (!error && !s.nick) error = 'Informe um apelido (nick).';
  else if (!error && (/\s/.test(s.nick) || /[,*?!@:#&]/.test(s.nick))) {
    error = 'Apelido inválido: use letras, números, _ ou - sem espaços.';
  }
  if (error) {
    showConnectBanner('error', error);
    return;
  }
  const saved = BROWSER_MODE
    ? { ...s, wsUrl: s.wsUrl, nick: s.nick }
    : { ...s, host: s.host, port: String(port), nick: s.nick };
  saveSettings(saved);
  state.connectBusy = true;
  setConnectBusy(true);
  if (BROWSER_MODE) {
    try {
      browserClient.connect({
        wsUrl: s.wsUrl,
        nick: s.nick,
        channel: s.channel,
        username: s.username,
        realname: s.realname,
      });
    } catch (err) {
      showConnectBanner('error', err?.message || 'Não foi possível iniciar a conexão.');
      state.connectBusy = false;
      setConnectBusy(false);
    }
    return;
  }
  try {
    const response = await fetch('/api/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host: s.host,
        port,
        tls: s.tls,
        nick: s.nick,
        channel: s.channel,
        username: s.username,
        realname: s.realname,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
      showConnectBanner('error', data.error || 'Não foi possível iniciar a conexão.');
      state.connectBusy = false;
      setConnectBusy(false);
    }
  } catch {
    showConnectBanner('error', 'Não foi possível falar com o aplicativo local. Ele ainda está rodando?');
    state.connectBusy = false;
    setConnectBusy(false);
  }
}

// -----------------------------------------------------------------------------
// SSE e hidratação do estado
// -----------------------------------------------------------------------------

function dispatchUiEvent(name, payload) {
  switch (name) {
    case 'connection':
      handleConnection(payload);
      break;
    case 'buffer':
      if (payload && payload.buffer) upsertBuffer(payload.buffer);
      break;
    case 'message':
      handleMessage(payload);
      break;
    case 'buffer:remove':
      handleBufferRemove(payload);
      break;
    case 'buffer:rename':
      handleBufferRename(payload);
      break;
    case 'buffer:activate':
      handleBufferActivate(payload);
      break;
    case 'buffer:clear':
      handleBufferClear(payload);
      break;
    case 'channelList':
      handleChannelList(payload);
      break;
    case 'toast':
      handleToast(payload);
      break;
    case 'nick':
      handleNick(payload);
      break;
    default:
      break;
  }
}

function connectEventSource() {
  eventSource = new EventSource('/api/events');
  eventSource.onopen = () => {
    state.sseOpen = true;
  };
  eventSource.onerror = () => {
    if (state.sseOpen) {
      state.sseOpen = false;
      showToast('error', 'Conexão com o aplicativo local perdida. Tentando reconectar…');
    }
  };
  const bind = (name, handler) => {
    eventSource.addEventListener(name, (event) => {
      try {
        handler(JSON.parse(event.data));
      } catch (error) {
        console.error(`Evento SSE inválido (${name}):`, error);
      }
    });
  };
  bind('hello', (snapshot) => {
    state.helloReceived = true;
    state.sseOpen = true;
    hydrate(snapshot);
  });
  for (const name of UI_EVENTS) {
    bind(name, (payload) => dispatchUiEvent(name, payload));
  }
}

function hydrate(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return;
  state.connection = { ...(snapshot.connection || { status: 'disconnected' }) };
  state.channelList = normalizeChannelList(snapshot.channelList);
  state.buffers = new Map();
  for (const buffer of snapshot.buffers || []) {
    state.buffers.set(buffer.id, {
      ...buffer,
      messages: Array.isArray(buffer.messages) ? buffer.messages.slice(-MAX_MESSAGES) : [],
      users: Array.isArray(buffer.users) ? buffer.users : [],
      unread: 0,
    });
  }
  state.membersPanelFor = null;
  state.pendingNew = 0;
  state.connectBusy = false;
  setConnectBusy(false);
  updateConnectionUI();

  if (state.connection.status === 'disconnected') {
    showConnectScreen();
    return;
  }
  showWorkspace();
  if (!state.buffers.has('status')) {
    state.buffers.set('status', {
      id: 'status', type: 'status', name: 'Painel do servidor', topic: '', topicSetBy: '', topicSetAt: null,
      joined: false, users: [], messages: [], unread: 0,
    });
  }
  let target = state.activeBufferId;
  if (!target || !state.buffers.has(target)) {
    let stored = null;
    try {
      stored = sessionStorage.getItem(ACTIVE_KEY);
    } catch {
      stored = null;
    }
    const firstChannel = [...state.buffers.values()].find((b) => b.type === 'channel');
    target = stored && state.buffers.has(stored) ? stored : (firstChannel ? firstChannel.id : 'status');
  }
  if (!state.buffers.has(target)) target = 'status';
  setActiveBuffer(target, { initial: true });
  updateConnectionUI();
}

async function refreshSnapshot() {
  if (BROWSER_MODE) {
    if (browserClient) hydrate(browserClient.snapshot());
    return;
  }
  try {
    const response = await fetch('/api/state');
    const data = await response.json();
    if (data.ok && data.state) hydrate(data.state);
  } catch {
    // tenta de novo no próximo evento
  }
}

// -----------------------------------------------------------------------------
// Eventos de conexão e avisos
// -----------------------------------------------------------------------------

function resetWorkspaceState() {
  state.buffers = new Map();
  state.activeBufferId = 'status';
  state.channelList = emptyChannelList();
  state.pendingNew = 0;
  state.memberFilter = '';
  state.channelFilter = '';
  state.membersPanelFor = null;
  state.cursor = emptyCursor();
  dom.messages.replaceChildren();
  dom.bufferList.replaceChildren();
  dom.membersContent.replaceChildren();
  closeModal();
  hidePalette();
  setDrawer(null);
  state.channelUpdateScheduled = false;
}

function handleConnection(info) {
  const prev = state.connection || {};
  const prevStatus = prev.status || 'disconnected';
  state.connection = { ...prev, ...info };
  const status = state.connection.status || 'disconnected';

  if (status === 'disconnected') {
    updateConnectionUI();
    if (prevStatus !== 'disconnected') {
      closeModal();
      hidePalette();
      setDrawer(null);
      showConnectScreen();
      if (info.intentional) {
        const reason = info.reason && info.reason !== 'Saindo do IRCraft' && info.reason !== 'IRCraft v2.0'
          ? ` (${info.reason})`
          : '';
        showConnectBanner('info', `Você se desconectou do servidor${reason}.`);
      } else if (prevStatus === 'connecting' || prevStatus === 'registering') {
        showConnectBanner('error', `Não foi possível conectar: ${info.reason || 'erro desconhecido.'}`);
      } else {
        showConnectBanner('error', `Conexão encerrada: ${info.reason || 'o servidor fechou a conexão.'}`);
      }
    }
    state.connectBusy = false;
    setConnectBusy(false);
    dom.btnDisconnect.disabled = false;
    return;
  }

  if (prevStatus === 'disconnected') {
    resetWorkspaceState();
    showWorkspace();
  }
  state.connectBusy = false;
  setConnectBusy(false);
  dom.btnDisconnect.disabled = false;
  showWorkspace();
  updateConnectionUI();
  if (state.activeBufferId && state.buffers.has(state.activeBufferId)) {
    renderHeader();
    renderMembers();
  }
  if (status === 'connected' && prevStatus !== 'connected') {
    if (!state.buffers.has(state.activeBufferId)) {
      state.activeBufferId = state.buffers.has('status') ? 'status' : state.activeBufferId;
    }
    if (window.innerWidth > 820) {
      setTimeout(() => {
        if (state.connection.status === 'connected') dom.composerInput.focus();
      }, 80);
    }
  }
}

function updateConnectionUI() {
  const c = state.connection || {};
  const status = c.status || 'disconnected';
  const dotClass = status === 'connected' ? 'online' : (status === 'connecting' || status === 'registering' ? 'connecting' : 'offline');
  dom.connDot.className = `status-dot ${dotClass}`;
  dom.sidebarDot.className = `status-dot ${dotClass}`;
  const label = STATUS_LABELS[status] || status;
  dom.connStatusLabel.textContent = label;
  dom.sidebarStatus.textContent = label;
  const name = c.network || c.serverName || c.host || 'Servidor';
  dom.serverLabel.textContent = name;
  dom.serverCardName.textContent = name;
  dom.serverCardAddr.textContent = c.host ? `${c.host}:${c.port ?? ''}` : '—';
  dom.serverAvatar.textContent = avatarText(name);
  dom.tlsBadge.textContent = c.tls ? 'TLS' : 'Texto puro';
  dom.tlsBadge.classList.toggle('plain', !c.tls);
  dom.ownNick.textContent = c.nick || c.desiredNick || '—';
  dom.btnNick.disabled = status !== 'connected';
  dom.btnDisconnect.disabled = status === 'disconnected';
}

function handleNick(payload) {
  if (!payload || !payload.self) return;
  state.connection.nick = payload.newNick;
  state.connection.desiredNick = payload.newNick;
  updateConnectionUI();
  if (state.activeBufferId === 'status') renderMembers();
  showToast('success', `Agora você é ${payload.newNick}.`);
}

function handleToast(payload) {
  if (!payload || !payload.text) return;
  showToast(payload.level || 'info', payload.text);
}

function showToast(level, text) {
  const kind = ['info', 'success', 'error'].includes(level) ? level : 'info';
  const toast = el('div', `toast ${kind}`);
  toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  toast.appendChild(icon(kind === 'error' ? 'alert' : kind === 'success' ? 'check' : 'info'));
  toast.appendChild(el('span', 'toast-text', text));
  const close = el('button', 'toast-close');
  close.type = 'button';
  close.setAttribute('aria-label', 'Fechar aviso');
  close.appendChild(icon('x'));
  toast.appendChild(close);
  const remove = () => {
    if (!toast.isConnected || toast.classList.contains('leaving')) return;
    toast.classList.add('leaving');
    setTimeout(() => toast.remove(), 200);
  };
  close.addEventListener('click', remove);
  dom.toasts.appendChild(toast);
  while (dom.toasts.children.length > 4) dom.toasts.firstElementChild.remove();
  setTimeout(remove, kind === 'error' ? 6000 : 4200);
}

function showConnectScreen() {
  dom.workspace.hidden = true;
  dom.connectScreen.hidden = false;
  document.title = 'IRCraft — cliente IRC';
  setDrawer(null);
}

function showWorkspace() {
  dom.connectScreen.hidden = true;
  dom.workspace.hidden = false;
}

// Continua no próximo bloco: buffers, mensagens, cabeçalho, membros, modais...
// -----------------------------------------------------------------------------
// Buffers (status, canais, conversas privadas)
// -----------------------------------------------------------------------------

function activeBuffer() {
  return state.buffers.get(state.activeBufferId) || null;
}

function bufferDisplayName(buffer) {
  if (!buffer) return '';
  if (buffer.type === 'status') return 'Painel do servidor';
  return buffer.name;
}

function upsertBuffer(raw, options = {}) {
  if (!raw || !raw.id) return;
  const existing = state.buffers.get(raw.id);
  const buffer = {
    ...(existing || {}),
    ...raw,
    messages: existing ? existing.messages : [],
    users: Array.isArray(raw.users) ? raw.users : (existing ? existing.users : []),
    unread: existing ? existing.unread : 0,
  };
  state.buffers.set(raw.id, buffer);
  renderBufferList();
  if (!existing && state.activeBufferId === raw.id) {
    renderHeader();
    renderMessages();
    renderMembers();
    return;
  }
  if (state.activeBufferId === raw.id) {
    renderHeader();
    renderMembers();
  }
  if (options.activate) setActiveBuffer(raw.id);
}

function handleBufferActivate(payload) {
  if (!payload || !payload.id) return;
  if (state.buffers.has(payload.id)) {
    if (state.activeBufferId !== payload.id) setActiveBuffer(payload.id);
  } else {
    refreshSnapshot();
  }
}

function handleBufferRemove(payload) {
  if (!payload || !payload.id) return;
  state.buffers.delete(payload.id);
  if (state.activeBufferId === payload.id) {
    const channel = [...state.buffers.values()].find((b) => b.type === 'channel');
    const next = channel ? channel.id : (state.buffers.has('status') ? 'status' : null);
    if (next) setActiveBuffer(next);
    else {
      state.activeBufferId = null;
      renderBufferList();
      renderHeader();
      renderMessages();
      renderMembers();
    }
  } else {
    renderBufferList();
  }
  updateUnreadTitle();
}

function handleBufferRename(payload) {
  if (!payload || !payload.oldId || !payload.buffer) return;
  const existing = state.buffers.get(payload.oldId);
  state.buffers.delete(payload.oldId);
  const buffer = {
    ...(existing || {}),
    ...payload.buffer,
    messages: existing ? existing.messages : [],
    users: Array.isArray(payload.buffer.users) ? payload.buffer.users : (existing ? existing.users : []),
    unread: existing ? existing.unread : 0,
  };
  state.buffers.set(buffer.id, buffer);
  if (state.activeBufferId === payload.oldId) {
    state.activeBufferId = buffer.id;
    try { sessionStorage.setItem(ACTIVE_KEY, buffer.id); } catch { /* ignora */ }
  }
  renderBufferList();
  renderHeader();
  renderMessages();
  renderMembers();
}

function handleBufferClear(payload) {
  if (!payload || !payload.id) return;
  const buffer = state.buffers.get(payload.id);
  if (!buffer) return;
  buffer.messages = [];
  if (state.activeBufferId === payload.id) renderMessages();
}

function setActiveBuffer(id, options = {}) {
  if (!state.buffers.has(id)) return;
  state.activeBufferId = id;
  const buffer = state.buffers.get(id);
  buffer.unread = 0;
  try { sessionStorage.setItem(ACTIVE_KEY, id); } catch { /* ignora */ }
  renderBufferList();
  renderHeader();
  renderMessages();
  renderMembers();
  updateUnreadTitle();
  updateComposerTarget();
  hidePalette();
  if (window.innerWidth <= 1024) setDrawer(null);
  if (!options.initial) {
    dom.messages.scrollTop = dom.messages.scrollHeight;
    updateJumpButton();
  }
}

function renderBufferList() {
  const channels = [];
  const queries = [];
  const status = [];
  for (const buffer of state.buffers.values()) {
    if (buffer.type === 'channel') channels.push(buffer);
    else if (buffer.type === 'query') queries.push(buffer);
    else if (buffer.type === 'status') status.push(buffer);
  }
  queries.sort((a, b) => String(b.lastActivityAt || '').localeCompare(String(a.lastActivityAt || '')));
  const ordered = [...channels, ...queries, ...status];
  const fragment = document.createDocumentFragment();
  for (const buffer of ordered) {
    const item = el('div', 'buffer-item');
    item.setAttribute('role', 'button');
    item.tabIndex = 0;
    item.dataset.bufferId = buffer.id;
    if (buffer.id === state.activeBufferId) item.classList.add('active');
    if (buffer.unread > 0) item.classList.add('unread');
    item.setAttribute('aria-label', `${bufferDisplayName(buffer)}${buffer.unread ? `, ${buffer.unread} não lidas` : ''}`);
    const iconWrap = el('span', 'buf-icon');
    iconWrap.appendChild(icon(buffer.type === 'channel' ? 'hash' : buffer.type === 'query' ? 'at' : 'server'));
    item.appendChild(iconWrap);
    item.appendChild(el('span', 'buf-name', bufferDisplayName(buffer)));
    if (buffer.type === 'query' && buffer.online === false) {
      const offline = el('span', 'buf-offline');
      offline.title = 'Offline';
      item.appendChild(offline);
    }
    if (buffer.unread > 0) item.appendChild(el('span', 'buf-badge', String(buffer.unread > 99 ? '99+' : buffer.unread)));
    if (buffer.type === 'query') {
      const close = el('button', 'buf-close');
      close.type = 'button';
      close.title = 'Fechar conversa';
      close.setAttribute('aria-label', `Fechar conversa com ${buffer.name}`);
      close.appendChild(icon('x'));
      close.addEventListener('click', (event) => {
        event.stopPropagation();
        sendInput(`/close ${buffer.name}`);
      });
      item.appendChild(close);
    }
    item.addEventListener('click', () => setActiveBuffer(buffer.id));
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        setActiveBuffer(buffer.id);
      }
    });
    fragment.appendChild(item);
  }
  dom.bufferList.replaceChildren(fragment);
}

function updateUnreadTitle() {
  let total = 0;
  for (const buffer of state.buffers.values()) total += buffer.unread || 0;
  document.title = total > 0 ? `(${total}) IRCraft` : 'IRCraft — cliente IRC';
}

// -----------------------------------------------------------------------------
// Cabeçalho do buffer e painel de membros/detalhes
// -----------------------------------------------------------------------------

function renderHeader() {
  const buffer = activeBuffer();
  if (!buffer) {
    dom.bufferTitle.textContent = 'IRCraft';
    dom.bufferSubtitle.textContent = '';
    dom.bufferTopic.hidden = true;
    dom.btnPart.hidden = true;
    dom.btnCloseQuery.hidden = true;
    return;
  }
  const type = buffer.type;
  dom.bufferTitle.textContent = bufferDisplayName(buffer);
  dom.bufferIcon.replaceChildren(icon(type === 'channel' ? 'hash' : type === 'query' ? 'at' : 'server'));
  if (type === 'channel') {
    dom.bufferSubtitle.textContent = buffer.joined
      ? `${buffer.users.length} ${buffer.users.length === 1 ? 'membro' : 'membros'}`
      : 'entrando…';
  } else if (type === 'query') {
    dom.bufferSubtitle.textContent = buffer.online === false ? 'offline' : 'conversa privada';
  } else {
    dom.bufferSubtitle.textContent = state.connection.network || state.connection.host || '';
  }
  if (type === 'channel') {
    dom.bufferTopic.hidden = false;
    dom.bufferTopic.replaceChildren();
    dom.bufferTopic.appendChild(el('span', 'topic-label', 'Tópico'));
    const text = buffer.topic ? buffer.topic : 'Sem tópico definido.';
    dom.bufferTopic.appendChild(el('span', buffer.topic ? '' : 'topic-empty', text));
    dom.bufferTopic.classList.toggle('is-empty', !buffer.topic);
    dom.bufferTopic.title = buffer.topic
      ? `${buffer.topic}${buffer.topicSetBy ? ` — definido por ${buffer.topicSetBy}` : ''}`
      : 'Nenhum tópico definido neste canal.';
  } else {
    dom.bufferTopic.hidden = true;
    dom.bufferTopic.replaceChildren();
    dom.bufferTopic.classList.remove('is-empty');
  }
  dom.btnPart.hidden = !(type === 'channel' && buffer.joined);
  dom.btnCloseQuery.hidden = type !== 'query';
  dom.composerInput.placeholder = type === 'channel'
    ? `Mensagem para ${buffer.name}`
    : type === 'query'
      ? `Mensagem para ${buffer.name}`
      : 'Use /comando — ex.: /join #canal, /list, /help';
  dom.btnSend.disabled = type === 'status';
  updateComposerTarget();
}

function updateComposerTarget() {
  const buffer = activeBuffer();
  if (!buffer) {
    dom.composerTarget.textContent = '';
    return;
  }
  if (buffer.type === 'status') dom.composerTarget.textContent = 'Painel do servidor · apenas comandos';
  else if (buffer.type === 'channel') dom.composerTarget.textContent = `Canal ${buffer.name}`;
  else dom.composerTarget.textContent = `Conversa privada com ${buffer.name}`;
}

function prefixRank(prefix) {
  return { '~': 0, '&': 1, '@': 2, '%': 3, '+': 4 }[prefix] ?? 5;
}

const PREFIX_ROLE = { '~': 'fundador', '&': 'admin', '@': 'operador', '%': 'meio-op', '+': 'voz' };

function sortUsers(users) {
  return [...users].sort((a, b) => {
    const diff = prefixRank(a.prefix) - prefixRank(b.prefix);
    if (diff !== 0) return diff;
    return String(a.nick).localeCompare(String(b.nick), 'pt-BR', { sensitivity: 'base' });
  });
}

function infoRow(key, value, mono = false) {
  const row = el('div', 'info-row');
  row.appendChild(el('span', 'info-key', key));
  row.appendChild(el('span', `info-val${mono ? ' mono' : ''}`, value));
  return row;
}

function renderMembers() {
  const buffer = activeBuffer();
  const fragment = document.createDocumentFragment();
  state.membersPanelFor = buffer ? buffer.id : null;
  if (!buffer) {
    dom.membersContent.replaceChildren(fragment);
    return;
  }
  if (buffer.type === 'channel') {
    const card = el('div', 'panel-card');
    card.appendChild(el('div', 'panel-label', 'Tópico do canal'));
    card.appendChild(el('p', `topic-text${buffer.topic ? '' : ' empty'}`, buffer.topic || 'Nenhum tópico definido neste canal.'));
    let meta = 'Sem tópico definido.';
    if (buffer.topic) {
      meta = buffer.topicSetBy ? `Definido por ${buffer.topicSetBy}` : 'Tópico atual do canal';
      if (buffer.topicSetAt) meta += ` · ${formatDateTime(buffer.topicSetAt)}`;
    }
    card.appendChild(el('div', 'topic-meta', meta));
    fragment.appendChild(card);

    const section = el('div', 'members-section');
    const head = el('div', 'members-head');
    head.appendChild(el('h2', '', 'Membros'));
    head.appendChild(el('span', 'members-count', String(buffer.users.length)));
    section.appendChild(head);
    const search = el('label', 'member-search');
    search.appendChild(icon('search'));
    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = 'Filtrar membros';
    input.value = state.memberFilter;
    input.setAttribute('aria-label', 'Filtrar membros');
    input.addEventListener('input', () => {
      state.memberFilter = input.value;
      const list = dom.membersContent.querySelector('.members-list');
      if (list) fillMemberList(list, buffer);
    });
    search.appendChild(input);
    section.appendChild(search);
    const list = el('div', 'members-list');
    fillMemberList(list, buffer);
    section.appendChild(list);
    fragment.appendChild(section);
  } else if (buffer.type === 'query') {
    const hero = el('div', 'query-hero');
    const avatar = el('div', 'query-avatar', initials(buffer.name));
    avatar.style.setProperty('--nick-color', nickColor(buffer.name));
    hero.appendChild(avatar);
    hero.appendChild(el('h2', '', buffer.name));
    const online = buffer.online !== false;
    const status = el('span', `query-status ${online ? 'online' : 'offline'}`);
    status.textContent = online ? 'Disponível para conversa' : 'Offline no momento';
    status.appendChild(icon(online ? 'message' : 'x'));
    hero.appendChild(status);
    hero.appendChild(el('p', 'query-hint', online
      ? 'Mensagens enviadas aqui vão só para esta pessoa. Use /whois para ver mais detalhes.'
      : 'A pessoa saiu ou não está online. Você ainda pode enviar uma mensagem; ela será entregue se o apelido existir.'));
    fragment.appendChild(hero);
    const card = el('div', 'panel-card');
    card.appendChild(el('div', 'panel-label', 'Detalhes'));
    const list = el('div', 'info-list');
    list.appendChild(infoRow('Apelido', buffer.name));
    list.appendChild(infoRow('Conversa', 'privada'));
    list.appendChild(infoRow('Status', online ? 'online' : 'offline'));
    card.appendChild(list);
    fragment.appendChild(card);
  } else {
    const card = el('div', 'panel-card');
    card.appendChild(el('div', 'panel-label', 'Servidor'));
    const list = el('div', 'info-list');
    const c = state.connection || {};
    list.appendChild(infoRow('Rede', c.network || '—'));
    list.appendChild(infoRow('Endereço', c.host ? `${c.host}:${c.port}` : '—', true));
    list.appendChild(infoRow('Segurança', c.tls ? 'TLS' : 'Texto puro'));
    list.appendChild(infoRow('Seu apelido', c.nick || c.desiredNick || '—'));
    list.appendChild(infoRow('Servidor', c.serverName || c.serverVersion || '—'));
    card.appendChild(list);
    fragment.appendChild(card);
    const card2 = el('div', 'panel-card');
    card2.appendChild(el('div', 'panel-label', 'Atalhos'));
    const cheat = el('div', 'cheatsheet');
    for (const [cmd, desc] of [
      ['/join #canal', 'entrar em um canal'],
      ['/list', 'listar canais do servidor'],
      ['/msg nick texto', 'conversa privada'],
      ['/nick novo', 'trocar de apelido'],
      ['/topic [texto]', 'ver ou definir tópico'],
      ['/whois nick', 'detalhes de alguém'],
      ['/help', 'todos os comandos'],
    ]) {
      const row = el('div', 'cheat-row');
      row.appendChild(el('code', '', cmd));
      row.appendChild(el('span', '', desc));
      cheat.appendChild(row);
    }
    card2.appendChild(cheat);
    fragment.appendChild(card2);
  }
  dom.membersContent.replaceChildren(fragment);
}

function fillMemberList(list, buffer) {
  const filter = state.memberFilter.trim().toLowerCase();
  const ownNick = String(state.connection.nick || '').toLowerCase();
  const users = sortUsers(buffer.users).filter((u) => !filter || String(u.nick).toLowerCase().includes(filter));
  if (users.length === 0) {
    list.replaceChildren(el('div', 'members-empty', buffer.users.length === 0
      ? 'Nenhum membro listado ainda.'
      : 'Nenhum membro corresponde ao filtro.'));
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const user of users) {
    const item = el('button', 'member-item');
    item.type = 'button';
    const isSelf = String(user.nick).toLowerCase() === ownNick;
    if (isSelf) item.classList.add('self');
    item.title = isSelf ? 'Você' : `Inserir ${user.nick} na mensagem`;
    const avatar = el('span', 'member-avatar', initials(user.nick));
    avatar.style.setProperty('--nick-color', nickColor(user.nick));
    item.appendChild(avatar);
    item.appendChild(el('span', 'member-nick', user.nick));
    if (user.prefix) item.appendChild(el('span', 'member-prefix', user.prefix));
    if (isSelf) item.appendChild(el('span', 'member-role', 'você'));
    else if (user.prefix && PREFIX_ROLE[user.prefix]) item.appendChild(el('span', 'member-role', PREFIX_ROLE[user.prefix]));
    item.addEventListener('click', () => {
      if (isSelf) return;
      const input = dom.composerInput;
      const start = input.selectionStart ?? input.value.length;
      const before = input.value.slice(0, start);
      const prefix = before && !/\s$/.test(before) ? ' ' : '';
      const insertion = `${prefix}${user.nick}: `;
      input.value = before + insertion + input.value.slice(input.selectionEnd ?? start);
      const caret = before.length + insertion.length;
      input.focus();
      input.setSelectionRange(caret, caret);
      autoResizeComposer();
    });
    fragment.appendChild(item);
  }
  list.replaceChildren(fragment);
}

// Continua no próximo bloco: mensagens, composer, palette, modais e eventos.
// -----------------------------------------------------------------------------
// Mensagens: renderização agrupada, links, menções e rolagem
// -----------------------------------------------------------------------------

function isNearBottom() {
  const node = dom.messages;
  return node.scrollHeight - node.scrollTop - node.clientHeight < 90;
}

function updateJumpButton() {
  const buffer = activeBuffer();
  const near = isNearBottom();
  if (near || !buffer || buffer.messages.length === 0) {
    state.pendingNew = 0;
    dom.btnJumpBottom.hidden = true;
    return;
  }
  dom.btnJumpBottom.hidden = false;
  dom.jumpLabel.textContent = state.pendingNew > 0
    ? `${state.pendingNew} ${state.pendingNew === 1 ? 'nova mensagem' : 'novas mensagens'}`
    : 'Ir para o fim';
}

function scrollToBottom() {
  dom.messages.scrollTop = dom.messages.scrollHeight;
  state.pendingNew = 0;
  dom.btnJumpBottom.hidden = true;
}

function renderEmptyState(buffer) {
  const wrap = el('div', 'empty-state');
  const iconWrap = el('div', 'empty-icon');
  iconWrap.appendChild(icon(buffer.type === 'channel' ? 'hash' : buffer.type === 'query' ? 'at' : 'server'));
  wrap.appendChild(iconWrap);
  if (buffer.type === 'channel') {
    wrap.appendChild(el('h3', '', `Nada por aqui em ${buffer.name}`));
    wrap.appendChild(el('p', '', buffer.topic
      ? 'Ainda não há mensagens neste canal. Diga oi ou acompanhe a conversa.'
      : 'Ainda não há mensagens nem tópico definido. Envie uma mensagem para começar.'));
  } else if (buffer.type === 'query') {
    wrap.appendChild(el('h3', '', `Conversa particular com ${buffer.name}`));
    wrap.appendChild(el('p', '', 'As mensagens trocadas aqui ficam só entre vocês dois. Diga oi para começar.'));
  } else {
    wrap.appendChild(el('h3', '', 'Painel do servidor'));
    wrap.appendChild(el('p', '', 'Mensagens do servidor, erros e avisos do IRCraft aparecem aqui. Use /join #canal para entrar em um canal ou /list para ver os canais disponíveis.'));
  }
  dom.messages.appendChild(wrap);
}

function renderMessages() {
  const buffer = activeBuffer();
  dom.messages.replaceChildren();
  state.cursor = emptyCursor();
  if (!buffer) {
    updateJumpButton();
    return;
  }
  if (buffer.messages.length === 0) {
    renderEmptyState(buffer);
    updateJumpButton();
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const message of buffer.messages) appendMessageNode(fragment, buffer, message);
  dom.messages.appendChild(fragment);
  dom.messages.scrollTop = dom.messages.scrollHeight;
  state.pendingNew = 0;
  updateJumpButton();
}

function appendMessageNode(root, buffer, message) {
  const ts = message.ts || new Date().toISOString();
  const key = dateKeyOf(ts);
  if (key && key !== state.cursor.dateKey) {
    root.appendChild(el('div', 'date-divider', dateLabel(ts)));
    state.cursor.dateKey = key;
    state.cursor.groupEl = null;
    state.cursor.groupNick = null;
    state.cursor.groupKind = null;
    state.cursor.groupTs = 0;
  }
  if (message.kind === 'chat' || message.kind === 'action') {
    appendChatNode(root, buffer, message, ts);
  } else {
    state.cursor.groupEl = null;
    state.cursor.groupNick = null;
    state.cursor.groupKind = null;
    state.cursor.groupTs = 0;
    root.appendChild(buildEventRow(message, ts));
  }
}

function appendChatNode(root, buffer, message, ts) {
  const kind = message.kind;
  const nick = message.nick || (message.self ? (state.connection.nick || 'você') : '?');
  const nickKey = String(nick).toLowerCase();
  const tsMs = new Date(ts).getTime();
  const canContinue = kind === 'chat'
    && state.cursor.groupEl
    && state.cursor.groupKind === 'chat'
    && state.cursor.groupNick === nickKey
    && Number.isFinite(tsMs)
    && Number.isFinite(state.cursor.groupTs)
    && tsMs - state.cursor.groupTs <= 5 * 60 * 1000;
  if (canContinue) {
    const lines = state.cursor.groupEl.querySelector('.msg-lines');
    lines.appendChild(buildMessageLine(kind, message, nick, ts, true));
    state.cursor.groupTs = tsMs;
    return;
  }
  const self = Boolean(message.self);
  const mention = !self && buffer.type === 'channel' && isMention(message.text, state.connection.nick);
  const group = el('div', `msg-group${self ? ' self' : ''}${mention ? ' mention' : ''}`);
  group.style.setProperty('--nick-color', nickColor(nick));
  group.appendChild(el('div', 'avatar', initials(nick)));
  const body = el('div', 'msg-body');
  const head = el('div', 'msg-head');
  head.appendChild(el('span', 'msg-nick', nick));
  if (self) head.appendChild(el('span', 'msg-self-tag', 'você'));
  const time = el('span', 'msg-time', formatTime(ts));
  time.title = formatDateTime(ts);
  head.appendChild(time);
  body.appendChild(head);
  const lines = el('div', 'msg-lines');
  lines.appendChild(buildMessageLine(kind, message, nick, ts, false));
  body.appendChild(lines);
  group.appendChild(body);
  root.appendChild(group);
  state.cursor.groupEl = group;
  state.cursor.groupNick = nickKey;
  state.cursor.groupKind = kind;
  state.cursor.groupTs = tsMs;
}

function buildMessageLine(kind, message, nick, ts, inlineTime) {
  const line = el('div', `msg-line${kind === 'action' ? ' action' : ''}`);
  if (kind === 'action') {
    line.appendChild(el('span', 'action-mark', '*'));
    const label = el('span', '', `${nick} `);
    line.appendChild(label);
    appendTextWithLinks(line, message.text || '');
  } else {
    appendTextWithLinks(line, message.text || '');
  }
  if (inlineTime) {
    const time = el('span', 'msg-inline-time', formatTime(ts));
    time.title = formatDateTime(ts);
    line.appendChild(time);
  }
  return line;
}

function buildEventRow(message, ts) {
  const kind = KIND_META[message.kind] ? message.kind : 'system';
  const text = String(message.text ?? '');
  const row = el('div', `event-row kind-${kind}${text.includes('\n') ? ' multiline' : ''}`);
  const iconSpan = el('span', 'event-icon');
  if (kind === 'notice') iconSpan.appendChild(icon('info'));
  else if (kind === 'error') iconSpan.appendChild(icon('alert'));
  else if (kind === 'system' || kind === 'motd') iconSpan.appendChild(icon('terminal'));
  else iconSpan.textContent = KIND_META[kind].icon;
  row.appendChild(iconSpan);
  const textSpan = el('span', 'event-text');
  appendTextWithLinks(textSpan, text);
  row.appendChild(textSpan);
  const time = el('span', 'event-time', formatTime(ts));
  time.title = formatDateTime(ts);
  row.appendChild(time);
  return row;
}

function handleMessage(payload) {
  if (!payload || !payload.bufferId || !payload.message) return;
  let buffer = state.buffers.get(payload.bufferId);
  if (!buffer) {
    if (payload.bufferId === 'status') {
      upsertBuffer({ id: 'status', type: 'status', name: 'Painel do servidor', users: [] });
      buffer = state.buffers.get('status');
    } else {
      refreshSnapshot();
      return;
    }
  }
  const message = payload.message;
  const wasEmpty = buffer.messages.length === 0;
  buffer.messages.push(message);
  if (buffer.messages.length > MAX_MESSAGES) {
    buffer.messages.splice(0, buffer.messages.length - MAX_MESSAGES);
  }
  buffer.lastActivityAt = message.ts || new Date().toISOString();
  const isActive = state.activeBufferId === buffer.id;
  if (isActive) {
    if (wasEmpty) {
      renderMessages();
    } else {
      const near = isNearBottom();
      appendMessageNode(dom.messages, buffer, message);
      if (near) {
        scrollToBottom();
      } else {
        state.pendingNew += 1;
        updateJumpButton();
      }
    }
  } else if (['chat', 'action', 'notice', 'error'].includes(message.kind) && !message.self) {
    buffer.unread = (buffer.unread || 0) + 1;
    renderBufferList();
    updateUnreadTitle();
  }
}

// -----------------------------------------------------------------------------
// Composer, envio de entrada e paleta de comandos
// -----------------------------------------------------------------------------

function autoResizeComposer() {
  const input = dom.composerInput;
  input.style.height = 'auto';
  const next = Math.min(input.scrollHeight, 180);
  input.style.height = `${next}px`;
}

async function sendInput(text) {
  const value = String(text ?? '').trim();
  if (!value) return;
  if (BROWSER_MODE) {
    try {
      await browserClient.executeInput(state.activeBufferId || 'status', value);
    } catch (error) {
      showToast('error', error?.message || 'Não foi possível enviar. Verifique a conexão.');
    }
    return;
  }
  try {
    const response = await fetch('/api/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bufferId: state.activeBufferId || 'status', text: value }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
      showToast('error', data.error || 'Não foi possível enviar. Verifique a conexão.');
    }
  } catch {
    showToast('error', 'Não foi possível falar com o aplicativo local.');
  }
}

function submitComposer() {
  const value = dom.composerInput.value;
  if (!value.trim()) return;
  dom.composerInput.value = '';
  autoResizeComposer();
  hidePalette();
  sendInput(value);
}

function insertComposerText(text) {
  const input = dom.composerInput;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  input.value = input.value.slice(0, start) + text + input.value.slice(end);
  const caret = start + text.length;
  input.focus();
  input.setSelectionRange(caret, caret);
  autoResizeComposer();
}

function paletteQuery() {
  const value = dom.composerInput.value;
  if (!value.startsWith('/') || value.includes('\n')) return null;
  if (value.startsWith('//')) return null;
  const firstSpace = value.indexOf(' ');
  if (firstSpace !== -1) return null;
  return value.slice(1).toLowerCase();
}

function hidePalette() {
  state.palette.open = false;
  state.palette.items = [];
  state.palette.index = 0;
  dom.commandPalette.hidden = true;
  dom.commandPalette.replaceChildren();
  dom.composerInput.setAttribute('aria-expanded', 'false');
}

function updatePalette() {
  const query = paletteQuery();
  if (query === null) {
    hidePalette();
    return;
  }
  const items = state.commands.filter((cmd) => {
    const name = String(cmd.name || '').replace(/^\//, '').toLowerCase();
    return !query || name.startsWith(query) || name.includes(query);
  });
  state.palette.items = items;
  state.palette.open = true;
  state.palette.index = Math.min(state.palette.index, Math.max(items.length - 1, 0));
  renderPalette();
}

function renderPalette() {
  const { items, index } = state.palette;
  dom.commandPalette.hidden = false;
  dom.composerInput.setAttribute('aria-expanded', 'true');
  const fragment = document.createDocumentFragment();
  const head = el('div', 'palette-head');
  head.appendChild(el('span', '', 'Comandos'));
  head.appendChild(el('span', 'palette-hint', '↑↓ escolher · Enter usar · Esc fechar'));
  fragment.appendChild(head);
  if (items.length === 0) {
    fragment.appendChild(el('div', 'palette-empty', 'Nenhum comando combina com o que foi digitado.'));
  }
  items.forEach((cmd, i) => {
    const item = el('div', `palette-item${i === index ? ' active' : ''}`);
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', i === index ? 'true' : 'false');
    item.appendChild(el('span', 'palette-cmd', `/${cmd.name}`));
    if (cmd.usage) item.appendChild(el('span', 'palette-args', cmd.usage));
    item.appendChild(el('span', 'palette-desc', cmd.description || ''));
    item.addEventListener('mousedown', (event) => {
      event.preventDefault();
      applyPaletteItem(i);
    });
    item.addEventListener('mousemove', () => {
      if (state.palette.index !== i) {
        state.palette.index = i;
        for (const child of dom.commandPalette.querySelectorAll('.palette-item')) {
          child.classList.remove('active');
          child.setAttribute('aria-selected', 'false');
        }
        item.classList.add('active');
        item.setAttribute('aria-selected', 'true');
      }
    });
    fragment.appendChild(item);
  });
  dom.commandPalette.replaceChildren(fragment);
  const active = dom.commandPalette.querySelector('.palette-item.active');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

function applyPaletteItem(index) {
  const item = state.palette.items[index];
  if (!item) return;
  dom.composerInput.value = `/${item.name}${item.usage ? ' ' : ''}`;
  hidePalette();
  autoResizeComposer();
  dom.composerInput.focus();
  const pos = dom.composerInput.value.length;
  dom.composerInput.setSelectionRange(pos, pos);
}

function handleComposerKeydown(event) {
  if (state.palette.open) {
    const count = state.palette.items.length;
    if (event.key === 'ArrowDown' && count > 0) {
      event.preventDefault();
      state.palette.index = (state.palette.index + 1) % count;
      renderPalette();
      return;
    }
    if (event.key === 'ArrowUp' && count > 0) {
      event.preventDefault();
      state.palette.index = (state.palette.index - 1 + count) % count;
      renderPalette();
      return;
    }
    if ((event.key === 'Tab' || event.key === 'Enter') && count > 0) {
      event.preventDefault();
      applyPaletteItem(state.palette.index);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      hidePalette();
      return;
    }
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    submitComposer();
  }
}

// Continua no próximo bloco: lista de canais, modais, drawers e bindings.
// -----------------------------------------------------------------------------
// Lista de canais do servidor (modal)
// -----------------------------------------------------------------------------

function ircLower(value) {
  return String(value || '').replace(/[A-Z\[\]\\^]/g, (ch) => {
    if (ch === '[') return '{';
    if (ch === ']') return '}';
    if (ch === '\\') return '|';
    if (ch === '^') return '~';
    return ch.toLowerCase();
  });
}

function scheduleChannelsUpdate() {
  if (state.channelUpdateScheduled) return;
  state.channelUpdateScheduled = true;
  requestAnimationFrame(() => {
    state.channelUpdateScheduled = false;
    if (state.modal === 'channels') updateChannelsModalView();
  });
}

function handleChannelList(payload) {
  if (!payload || typeof payload !== 'object') return;
  const phase = payload.phase;
  if (phase === 'start') {
    state.channelList = {
      ...emptyChannelList(),
      listing: true,
      mask: payload.mask || '',
      updatedAt: new Date().toISOString(),
    };
  } else if (phase === 'chunk') {
    const list = state.channelList;
    if (Array.isArray(payload.items)) list.items.push(...payload.items);
    list.listing = true;
    if (typeof payload.total === 'number') list.count = payload.total;
    else list.count = list.items.length;
    if (payload.truncated) list.truncated = true;
    list.updatedAt = new Date().toISOString();
  } else if (phase === 'end') {
    const list = state.channelList;
    list.listing = false;
    list.complete = payload.complete !== false && !payload.error;
    list.truncated = Boolean(payload.truncated || list.truncated);
    if (typeof payload.total === 'number') list.count = payload.total;
    else list.count = list.items.length;
    list.error = payload.error || null;
    list.updatedAt = new Date().toISOString();
  } else {
    return;
  }
  scheduleChannelsUpdate();
}

function openChannelsModal() {
  state.channelFilter = '';
  const network = state.connection.network || state.connection.host || 'servidor';
  openModal('Canais do servidor', `Lista pública de ${network}. Escolha um canal para entrar.`, buildChannelsModalBody, { name: 'channels' });
  if (!state.channelList.listing) {
    state.channelList = emptyChannelList();
    updateChannelsModalView();
    sendInput('/list');
  } else {
    updateChannelsModalView();
  }
}

function buildChannelsModalBody() {
  const wrap = el('div', 'channels-modal');
  const toolbar = el('div', 'channels-toolbar');
  const search = el('label', 'search-box');
  search.appendChild(icon('search'));
  const input = document.createElement('input');
  input.type = 'search';
  input.id = 'channels-search';
  input.placeholder = 'Buscar por nome ou tópico';
  input.value = state.channelFilter;
  input.autocomplete = 'off';
  input.addEventListener('input', () => {
    state.channelFilter = input.value;
    updateChannelsModalView();
  });
  search.appendChild(input);
  toolbar.appendChild(search);
  const refresh = el('button', 'btn btn-ghost btn-sm btn-refresh');
  refresh.type = 'button';
  refresh.id = 'channels-refresh';
  refresh.appendChild(icon('refresh'));
  refresh.appendChild(el('span', '', 'Atualizar'));
  refresh.addEventListener('click', () => {
    if (state.channelList.listing) return;
    state.channelList = emptyChannelList();
    updateChannelsModalView();
    sendInput('/list');
  });
  toolbar.appendChild(refresh);
  wrap.appendChild(toolbar);
  const status = el('div', 'channels-status');
  status.id = 'channels-status';
  wrap.appendChild(status);
  const list = el('div', 'channels-list');
  list.id = 'channels-list';
  wrap.appendChild(list);
  const foot = el('p', 'channels-footnote');
  foot.id = 'channels-footnote';
  wrap.appendChild(foot);
  return wrap;
}

function updateChannelsModalView() {
  if (state.modal !== 'channels') return;
  const listState = state.channelList;
  const status = $('channels-status');
  const list = $('channels-list');
  const foot = $('channels-footnote');
  const refresh = $('channels-refresh');
  if (!status || !list || !foot) return;

  const refreshIcon = refresh ? refresh.querySelector('use') : null;
  if (refresh) refresh.disabled = listState.listing;
  if (refreshIcon) refreshIcon.classList.toggle('spinning', false);
  if (refresh && listState.listing) {
    const iconEl = refresh.querySelector('.icon');
    if (iconEl) iconEl.classList.add('spinning');
  }

  status.className = `channels-status${listState.error ? ' error' : ''}`;
  status.replaceChildren();
  if (listState.listing) {
    status.appendChild(el('span', 'spinner'));
    status.appendChild(el('span', '', `Recebendo canais… ${listState.count || listState.items.length} encontrados`));
  } else if (listState.error) {
    status.appendChild(icon('alert'));
    status.appendChild(el('span', '', listState.error));
  } else if (listState.complete) {
    status.appendChild(icon('check'));
    status.appendChild(el('span', '', `${listState.count} ${listState.count === 1 ? 'canal listado' : 'canais listados'}${listState.truncated ? ' (lista limitada pelo servidor)' : ''}`));
  } else {
    status.appendChild(el('span', '', 'Pronto para listar os canais do servidor.'));
  }

  const filter = state.channelFilter.trim().toLowerCase();
  const joinedIds = new Set([...state.buffers.values()].filter((b) => b.type === 'channel').map((b) => b.id));
  const filtered = listState.items
    .filter((item) => {
      if (!filter) return true;
      return String(item.name).toLowerCase().includes(filter)
        || String(item.topic || '').toLowerCase().includes(filter);
    })
    .sort((a, b) => (Number(b.users) || 0) - (Number(a.users) || 0)
      || String(a.name).localeCompare(String(b.name), 'pt-BR', { sensitivity: 'base' }));
  const visible = filtered.slice(0, MAX_CHANNEL_ROWS);

  if (visible.length === 0) {
    const empty = el('div', 'channels-empty');
    empty.appendChild(icon(listState.listing ? 'compass' : 'search'));
    let message = 'Nenhum canal para mostrar ainda.';
    if (listState.listing) message = 'Aguardando a lista de canais do servidor…';
    else if (filter) message = 'Nenhum canal corresponde à busca.';
    else if (listState.complete) message = 'O servidor não retornou canais.';
    empty.appendChild(el('span', '', message));
    list.replaceChildren(empty);
  } else {
    const fragment = document.createDocumentFragment();
    for (const item of visible) {
      const row = el('div', 'channel-row');
      row.appendChild(el('span', 'channel-hash', '#'));
      const info = el('div', 'channel-info');
      info.appendChild(el('span', 'channel-name', item.name));
      info.appendChild(el('span', `channel-topic${item.topic ? '' : ' empty'}`, item.topic || 'Sem tópico'));
      row.appendChild(info);
      const users = el('span', 'channel-users');
      users.appendChild(icon('users'));
      users.appendChild(el('span', '', String(Number(item.users) || 0)));
      users.title = `${Number(item.users) || 0} usuários no canal`;
      row.appendChild(users);
      const bufferId = ircLower(item.name);
      const joined = joinedIds.has(bufferId);
      const join = el('button', `btn btn-primary channel-join${joined ? ' joined' : ''}`);
      join.type = 'button';
      join.textContent = joined ? 'Aberto' : 'Entrar';
      join.addEventListener('click', () => {
        closeModal();
        if (joined && state.buffers.has(bufferId)) {
          setActiveBuffer(bufferId);
        } else {
          sendInput(`/join ${item.name}`);
        }
      });
      row.appendChild(join);
      fragment.appendChild(row);
    }
    list.replaceChildren(fragment);
  }

  let footnote = 'A lista vem do servidor. Mostrando até 250 canais; refine pela busca.';
  if (listState.truncated) footnote = 'A lista foi limitada para proteger a interface. Refine pela busca ou use /list com uma máscara.';
  else if (filtered.length > MAX_CHANNEL_ROWS) footnote = `Mostrando 250 de ${filtered.length} canais encontrados. Refine pela busca.`;
  foot.textContent = footnote;
}

// -----------------------------------------------------------------------------
// Modal genérico e troca de apelido
// -----------------------------------------------------------------------------

function openModal(title, subtitle, buildBody, options = {}) {
  const wasHidden = dom.modalRoot.hidden;
  if (wasHidden) state.lastFocusedBeforeModal = document.activeElement;
  state.modal = options.name || 'generic';
  dom.modalTitle.textContent = title;
  dom.modalSubtitle.textContent = subtitle || '';
  dom.modalSubtitle.hidden = !subtitle;
  const modal = dom.modalRoot.querySelector('.modal');
  if (modal) modal.classList.toggle('modal-sm', Boolean(options.small));
  const body = typeof buildBody === 'function' ? buildBody() : buildBody;
  dom.modalBody.replaceChildren(body || '');
  dom.modalRoot.hidden = false;
  requestAnimationFrame(() => {
    const target = dom.modalBody.querySelector('[autofocus], input, button:not([data-modal-close])')
      || dom.modalRoot.querySelector('.modal-close');
    if (target) target.focus();
  });
}

function closeModal() {
  if (dom.modalRoot.hidden) {
    state.modal = null;
    return;
  }
  dom.modalRoot.hidden = true;
  dom.modalBody.replaceChildren();
  const modal = dom.modalRoot.querySelector('.modal');
  if (modal) modal.classList.remove('modal-sm');
  state.modal = null;
  const previous = state.lastFocusedBeforeModal;
  state.lastFocusedBeforeModal = null;
  if (previous && typeof previous.focus === 'function' && previous.isConnected) previous.focus();
}

function openNickModal() {
  openModal('Trocar de apelido', 'O servidor confirma o novo apelido; se estiver em uso, o IRCraft tenta uma variação.', () => {
    const form = el('form', 'nick-form');
    form.id = 'nick-form';
    const field = el('label', 'form-field');
    field.appendChild(el('span', '', 'Novo apelido'));
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'nick-input';
    input.maxLength = 30;
    input.spellcheck = false;
    input.autocapitalize = 'off';
    input.autocomplete = 'off';
    input.value = state.connection.nick || state.connection.desiredNick || '';
    input.placeholder = 'seu_novo_nick';
    field.appendChild(input);
    form.appendChild(field);
    const hint = el('p', 'form-hint', 'Use letras, números, _ ou -. O apelido fica reservado enquanto você estiver conectado.');
    form.appendChild(hint);
    const actions = el('div', 'modal-actions');
    const cancel = el('button', 'btn btn-ghost');
    cancel.type = 'button';
    cancel.dataset.modalClose = '';
    cancel.textContent = 'Cancelar';
    actions.appendChild(cancel);
    const submit = el('button', 'btn btn-primary');
    submit.type = 'submit';
    submit.textContent = 'Trocar apelido';
    actions.appendChild(submit);
    form.appendChild(actions);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const nick = input.value.trim();
      if (!nick) {
        showToast('error', 'Informe um novo apelido.');
        input.focus();
        return;
      }
      if (/\s/.test(nick) || /[,*?!@:#&]/.test(nick)) {
        showToast('error', 'Apelido inválido: use letras, números, _ ou - sem espaços.');
        input.focus();
        return;
      }
      closeModal();
      if (nick !== state.connection.nick) sendInput(`/nick ${nick}`);
    });
    return form;
  }, { small: true, name: 'nick' });
}

function trapModalFocus(event) {
  if (event.key !== 'Tab' || dom.modalRoot.hidden) return;
  const modal = dom.modalRoot.querySelector('.modal');
  if (!modal) return;
  const focusable = [...modal.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])')]
    .filter((node) => !node.disabled && node.offsetParent !== null);
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function bindModalEvents() {
  dom.modalRoot.addEventListener('click', (event) => {
    if (event.target.closest('[data-modal-close]')) closeModal();
  });
}

// -----------------------------------------------------------------------------
// Drawers móveis, desconexão e bindings gerais
// -----------------------------------------------------------------------------

function setDrawer(name) {
  const target = name === 'sidebar' || name === 'members' ? name : null;
  state.drawer = target;
  dom.sidebar.classList.toggle('open', target === 'sidebar');
  dom.membersPanel.classList.toggle('open', target === 'members');
  dom.drawerBackdrop.hidden = !target;
}

async function handleDisconnect() {
  if (state.connection.status === 'disconnected') return;
  dom.btnDisconnect.disabled = true;
  if (BROWSER_MODE) {
    try {
      browserClient.disconnect('Saindo do IRCraft');
    } catch (error) {
      showToast('error', error?.message || 'Não foi possível desconectar agora.');
      dom.btnDisconnect.disabled = false;
    }
    return;
  }
  try {
    const response = await fetch('/api/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Saindo do IRCraft' }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
      showToast('error', data.error || 'Não foi possível desconectar agora.');
      dom.btnDisconnect.disabled = false;
    }
  } catch {
    showToast('error', 'Não foi possível falar com o aplicativo local.');
    dom.btnDisconnect.disabled = false;
  }
}

function bindWorkspaceEvents() {
  dom.btnSidebarToggle.addEventListener('click', () => setDrawer(state.drawer === 'sidebar' ? null : 'sidebar'));
  dom.btnMembersToggle.addEventListener('click', () => setDrawer(state.drawer === 'members' ? null : 'members'));
  dom.drawerBackdrop.addEventListener('click', () => setDrawer(null));
  dom.btnNick.addEventListener('click', openNickModal);
  dom.btnDisconnect.addEventListener('click', handleDisconnect);
  dom.btnListChannels.addEventListener('click', openChannelsModal);

  dom.joinForm.addEventListener('submit', (event) => {
    event.preventDefault();
    let channel = dom.joinInput.value.trim();
    if (!channel) {
      dom.joinInput.focus();
      return;
    }
    if (!/^[#&+!]/.test(channel)) channel = `#${channel}`;
    dom.joinInput.value = '';
    setDrawer(null);
    sendInput(`/join ${channel}`);
  });

  dom.btnHelp.addEventListener('click', () => {
    setDrawer(null);
    if (state.buffers.has('status')) setActiveBuffer('status');
    sendInput('/help');
  });

  dom.btnPart.addEventListener('click', () => {
    const buffer = activeBuffer();
    if (buffer && buffer.type === 'channel') sendInput(`/part ${buffer.name}`);
  });

  dom.btnCloseQuery.addEventListener('click', () => {
    const buffer = activeBuffer();
    if (buffer && buffer.type === 'query') sendInput(`/close ${buffer.name}`);
  });

  dom.composer.addEventListener('submit', (event) => {
    event.preventDefault();
    submitComposer();
  });
  dom.composerInput.addEventListener('input', () => {
    autoResizeComposer();
    updatePalette();
  });
  dom.composerInput.addEventListener('keydown', handleComposerKeydown);
  dom.composerInput.addEventListener('click', updatePalette);
  dom.composerInput.addEventListener('blur', () => {
    setTimeout(() => {
      if (!dom.commandPalette.matches(':hover')) hidePalette();
    }, 120);
  });
  dom.btnCommands.addEventListener('click', () => {
    if (state.palette.open) {
      hidePalette();
      dom.composerInput.focus();
      return;
    }
    if (!dom.composerInput.value.startsWith('/')) dom.composerInput.value = '/';
    dom.composerInput.focus();
    const pos = dom.composerInput.value.length;
    dom.composerInput.setSelectionRange(pos, pos);
    autoResizeComposer();
    updatePalette();
  });
  dom.btnSend.addEventListener('click', (event) => {
    event.preventDefault();
    submitComposer();
  });
  dom.messages.addEventListener('scroll', () => {
    if (isNearBottom()) state.pendingNew = 0;
    updateJumpButton();
  });
  dom.btnJumpBottom.addEventListener('click', scrollToBottom);

  window.addEventListener('resize', () => {
    if (window.innerWidth > 1024 && state.drawer) setDrawer(null);
    autoResizeComposer();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!dom.modalRoot.hidden) {
        event.preventDefault();
        closeModal();
        return;
      }
      if (state.palette.open) {
        event.preventDefault();
        hidePalette();
        return;
      }
      if (state.drawer) {
        event.preventDefault();
        setDrawer(null);
      }
      return;
    }
    trapModalFocus(event);
  });
}

// -----------------------------------------------------------------------------
// Inicialização
// -----------------------------------------------------------------------------

async function fetchCommands() {
  if (BROWSER_MODE) {
    state.commands = browserClient ? browserClient.router.list() : [];
    return;
  }
  try {
    const response = await fetch('/api/commands');
    const data = await response.json();
    if (data.ok && Array.isArray(data.commands)) state.commands = data.commands;
  } catch {
    state.commands = [];
  }
}

async function fallbackInitialState() {
  if (state.helloReceived) return;
  await refreshSnapshot();
  if (!state.helloReceived) {
    // SSE pode estar bloqueado por algum proxy; o app continua via API REST.
    state.sseOpen = false;
  }
}

function cacheDom() {
  const ids = [
    'connect-screen', 'connect-form', 'connect-error', 'connect-error-text', 'connect-host', 'connect-port',
    'connect-tls', 'connect-ws', 'connect-ws-field', 'connect-host-row', 'connect-tls-row',
    'preset-row-local', 'preset-row-browser',
    'connect-nick', 'connect-channel', 'connect-username', 'connect-realname', 'connect-submit',
    'workspace', 'btn-sidebar-toggle', 'conn-dot', 'server-label', 'conn-status-label', 'btn-nick', 'own-nick',
    'btn-disconnect', 'drawer-backdrop', 'sidebar', 'server-avatar', 'server-card-name', 'server-card-addr',
    'tls-badge', 'sidebar-dot', 'sidebar-status', 'btn-list-channels', 'buffer-list', 'join-form', 'join-input',
    'btn-help', 'btn-members-toggle', 'buffer-icon', 'buffer-title', 'buffer-subtitle', 'buffer-topic', 'btn-part',
    'btn-close-query', 'messages', 'btn-jump-bottom', 'jump-label', 'composer', 'btn-commands', 'composer-input',
    'btn-send', 'composer-target', 'command-palette', 'members-panel', 'members-content', 'modal-root',
    'modal-title', 'modal-subtitle', 'modal-body', 'toasts',
  ];
  const map = {
    'connect-screen': 'connectScreen', 'connect-form': 'connectForm', 'connect-error': 'connectError',
    'connect-error-text': 'connectErrorText', 'connect-host': 'connectHost', 'connect-port': 'connectPort',
    'connect-tls': 'connectTls', 'connect-ws': 'connectWs', 'connect-ws-field': 'connectWsField',
    'connect-host-row': 'connectHostRow', 'connect-tls-row': 'connectTlsRow',
    'preset-row-local': 'presetRowLocal', 'preset-row-browser': 'presetRowBrowser',
    'connect-nick': 'connectNick', 'connect-channel': 'connectChannel',
    'connect-username': 'connectUsername', 'connect-realname': 'connectRealname', 'connect-submit': 'connectSubmit',
    'workspace': 'workspace', 'btn-sidebar-toggle': 'btnSidebarToggle', 'conn-dot': 'connDot',
    'server-label': 'serverLabel', 'conn-status-label': 'connStatusLabel', 'btn-nick': 'btnNick',
    'own-nick': 'ownNick', 'btn-disconnect': 'btnDisconnect', 'drawer-backdrop': 'drawerBackdrop',
    'sidebar': 'sidebar', 'server-avatar': 'serverAvatar', 'server-card-name': 'serverCardName',
    'server-card-addr': 'serverCardAddr', 'tls-badge': 'tlsBadge', 'sidebar-dot': 'sidebarDot',
    'sidebar-status': 'sidebarStatus', 'btn-list-channels': 'btnListChannels', 'buffer-list': 'bufferList',
    'join-form': 'joinForm', 'join-input': 'joinInput', 'btn-help': 'btnHelp', 'btn-members-toggle': 'btnMembersToggle',
    'buffer-icon': 'bufferIcon', 'buffer-title': 'bufferTitle', 'buffer-subtitle': 'bufferSubtitle',
    'buffer-topic': 'bufferTopic', 'btn-part': 'btnPart', 'btn-close-query': 'btnCloseQuery', 'messages': 'messages',
    'btn-jump-bottom': 'btnJumpBottom', 'jump-label': 'jumpLabel', 'composer': 'composer',
    'btn-commands': 'btnCommands', 'composer-input': 'composerInput', 'btn-send': 'btnSend',
    'composer-target': 'composerTarget', 'command-palette': 'commandPalette', 'members-panel': 'membersPanel',
    'members-content': 'membersContent', 'modal-root': 'modalRoot', 'modal-title': 'modalTitle',
    'modal-subtitle': 'modalSubtitle', 'modal-body': 'modalBody', 'toasts': 'toasts',
  };
  for (const id of ids) dom[map[id]] = $(id);
}

async function initBrowserTransport() {
  const moduleUrl = new URL(
    window.IRCRAFT_BROWSER_MODULE || '/src/browser/browserClient.js',
    document.baseURI,
  ).href;
  const module = await import(moduleUrl);
  browserClient = new module.BrowserIrcClient();
  browserClient.bus.onAny((event, payload) => {
    if (UI_EVENTS.has(event)) dispatchUiEvent(event, payload);
  });
  state.commands = browserClient.router.list();
  state.helloReceived = true;
  state.sseOpen = true;
  hydrate(browserClient.snapshot());
}

async function init() {
  cacheDom();
  loadSettingsIntoForm();
  bindConnectForm();
  bindModalEvents();
  bindWorkspaceEvents();
  showConnectScreen();
  updateConnectionUI();
  if (BROWSER_MODE) {
    try {
      await initBrowserTransport();
    } catch (error) {
      console.error('Falha ao carregar o núcleo IRC no navegador:', error);
      showConnectBanner('error', 'Não foi possível carregar o núcleo IRC deste site.');
    }
    return;
  }
  fetchCommands();
  connectEventSource();
  setTimeout(fallbackInitialState, 2500);
}

init();
