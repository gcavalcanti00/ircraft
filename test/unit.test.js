import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseIrcLine, formatIrcLine, parsePrefix, ircLower, ircEquals, isChannelName,
  splitMessage, truncateUtf8, EventBus, CommandRouter, IrcClient, ScriptHost,
} from '../src/core/index.js';

test('parseIrcLine: mensagem simples com prefixo e trailing', () => {
  const msg = parseIrcLine(':alice!u@host PRIVMSG #teste :olá, mundo!');
  assert.equal(msg.prefix, 'alice!u@host');
  assert.equal(msg.command, 'PRIVMSG');
  assert.deepEqual(msg.params, ['#teste', 'olá, mundo!']);
});

test('parseIrcLine: tags IRCv3 com escape e prefixo de servidor', () => {
  const msg = parseIrcLine('@time=2026-01-01T00:00:00.000Z;msg=a\\sb\\:c :irc.exemplo 001 nick :Bem-vindo');
  assert.equal(msg.tags.msg, 'a b;c');
  assert.equal(msg.prefix, 'irc.exemplo');
  assert.equal(msg.command, '001');
  assert.deepEqual(msg.params, ['nick', 'Bem-vindo']);
});

test('parseIrcLine: comandos sem prefixo e sem trailing', () => {
  const msg = parseIrcLine('PING :servidor');
  assert.equal(msg.command, 'PING');
  assert.deepEqual(msg.params, ['servidor']);
  const msg2 = parseIrcLine('JOIN #a,#b');
  assert.equal(msg2.command, 'JOIN');
  assert.deepEqual(msg2.params, ['#a,#b']);
});

test('formatIrcLine: monta linha com trailing quando necessário e escapa tags', () => {
  const line = formatIrcLine({ tags: { msg: 'a b;c' }, prefix: 'nick!u@h', command: 'privmsg', params: ['#c', 'olá mundo'] });
  assert.equal(line, '@msg=a\\sb\\:c :nick!u@h PRIVMSG #c :olá mundo');
  const line2 = formatIrcLine({ command: 'JOIN', params: ['#canal'] });
  assert.equal(line2, 'JOIN #canal');
  const line3 = formatIrcLine({ command: 'PRIVMSG', params: ['#c', ':começa com dois pontos'] });
  assert.equal(line3, 'PRIVMSG #c ::começa com dois pontos');
});

test('parsePrefix: nick, usuário, host e prefixo de servidor', () => {
  assert.deepEqual(parsePrefix('alice!~u@host.example'), { nick: 'alice', user: '~u', host: 'host.example' });
  assert.deepEqual(parsePrefix('irc.libera.chat'), { nick: 'irc.libera.chat', user: '', host: '' });
});

test('ircLower/ircEquals/isChannelName seguem RFC 1459', () => {
  assert.equal(ircLower('Nick[Teste]^'), 'nick{teste}~');
  assert.equal(ircEquals('Nick[1]', 'nick{1}'), true);
  assert.equal(ircEquals('Nick', 'NICK2'), false);
  assert.equal(isChannelName('#canal'), true);
  assert.equal(isChannelName('&local'), true);
  assert.equal(isChannelName('nick'), false);
});

test('truncateUtf8 não quebra caracteres multibyte', () => {
  const out = truncateUtf8('café☕', 5);
  assert.equal(out, 'café');
  assert.ok(Buffer.byteLength(out, 'utf8') <= 5);
  assert.equal(truncateUtf8('abc', 10), 'abc');
});

test('splitMessage: quebra por bytes, linhas e palavras', () => {
  assert.deepEqual(splitMessage('uma linha\noutra linha'), ['uma linha', 'outra linha']);
  assert.deepEqual(splitMessage('   \n\t\n'), []);
  const long = `${'palavra '.repeat(120)}fim`;
  const chunks = splitMessage(long, 100);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) assert.ok(Buffer.byteLength(chunk, 'utf8') <= 100);
  assert.equal(chunks.join(' ').replace(/\s+/g, ' ').trim(), long.replace(/\s+/g, ' ').trim());
  const emoji = splitMessage('😀'.repeat(30), 20);
  for (const chunk of emoji) assert.ok(Buffer.byteLength(chunk, 'utf8') <= 20);
  assert.equal(emoji.join(''), '😀'.repeat(30));
});

test('EventBus: on, once, off, onAny e isolamento de erro', () => {
  const bus = new EventBus();
  const seen = [];
  const off = bus.on('x', (v) => seen.push(`on:${v}`));
  bus.once('x', (v) => seen.push(`once:${v}`));
  bus.onAny((name, payload) => seen.push(`any:${name}:${payload}`));
  bus.on('x', () => { throw new Error('falha proposital'); });
  const originalError = console.error;
  console.error = () => {};
  try {
    bus.emit('x', 1);
    bus.emit('x', 2);
  } finally {
    console.error = originalError;
  }
  off();
  bus.emit('x', 3);
  assert.deepEqual(seen, ['on:1', 'once:1', 'any:x:1', 'on:2', 'any:x:2', 'any:x:3']);
});

test('CommandRouter: split de argumentos com aspas e alias de script', async () => {
  const router = new CommandRouter();
  let received = null;
  router.register('eco', (ctx) => { received = ctx; return 'ok'; }, { description: 'teste', usage: 'texto' });
  const fakeSession = {
    buffers: new Map([['status', { id: 'status', type: 'status', name: 'Painel' }]]),
    addLocalNotice() { throw new Error('não deveria chamar addLocalNotice'); },
  };
  const result = await router.execute(fakeSession, 'status', '/eco "olá mundo" segunda');
  assert.equal(result[0], 'ok');
  assert.equal(received.args, '"olá mundo" segunda');
  assert.deepEqual(received.argv, ['olá mundo', 'segunda']);
  assert.equal(router.get('ECO').name, 'eco');
  assert.ok(router.list().some((c) => c.name === 'eco' && c.usage === 'texto'));
});

test('CommandRouter: comando desconhecido gera aviso de erro e // envia texto literal', async () => {
  const client = new IrcClient();
  const notices = [];
  const toasts = [];
  client.bus.on('message', (payload) => { if (payload.message.kind === 'error') notices.push(payload.message.text); });
  client.bus.on('toast', (payload) => toasts.push(payload));
  client.session.addLocalNotice = (bufferId, text, kind) => {
    notices.push(text);
    client.bus.emit('message', { bufferId, message: { id: `n${notices.length}`, ts: new Date().toISOString(), kind: kind || 'notice', text } });
  };
  const result = await client.executeInput('status', '/inexistente');
  assert.equal(result[0], false);
  assert.match(notices[0], /Comando desconhecido/);
  assert.equal(toasts[0].level, 'error');
});

test('IrcClient: comandos embutidos essenciais estão registrados', () => {
  const client = new IrcClient();
  const names = client.router.list().map((c) => c.name);
  for (const name of ['join', 'part', 'msg', 'query', 'nick', 'list', 'topic', 'me', 'whois', 'quote', 'clear', 'close', 'help', 'quit', 'disconnect']) {
    assert.ok(names.includes(name), `falta comando /${name}`);
  }
  assert.ok(client.scriptHost instanceof ScriptHost);
});

test('ScriptHost: alias, gancho de entrada/saída e isolamento de erro', async () => {
  const bus = new EventBus();
  const router = new CommandRouter();
  const incoming = [];
  const outgoing = [];
  const connection = {
    addIncomingMiddleware(fn) { incoming.push(fn); return () => {}; },
    addOutgoingMiddleware(fn) { outgoing.push(fn); return () => {}; },
  };
  const host = new ScriptHost({ bus, router, connection });
  host.attach();
  const errors = [];
  bus.on('script:error', (e) => errors.push(e));
  const originalError = console.error;
  console.error = () => {};
  try {
    host.addIncomingHook((msg) => (msg.command === 'PING' ? null : { ...msg, tags: { ...msg.tags, visto: '1' } }));
    host.addIncomingHook(() => { throw new Error('gancho quebrado'); });
    host.addOutgoingHook((msg) => ({
      ...msg,
      params: msg.params.map((p) => p.replace('mundo', 'IRCraft')),
    }));
    const r1 = incoming[0]({ command: 'PING', tags: {} });
    assert.equal(r1, null);
    const r2 = incoming[0]({ command: 'PRIVMSG', tags: {} });
    assert.equal(r2.tags.visto, '1');
    assert.equal(errors.length, 1);
    assert.deepEqual(outgoing[0]({ command: 'PRIVMSG', params: ['#c', 'olá mundo'] }).params, ['#c', 'olá IRCraft']);
  } finally {
    console.error = originalError;
  }
  let ctxSeen = null;
  const unregister = host.registerAlias('/ola', (ctx) => { ctxSeen = ctx; return 'tchau'; }, { description: 'alias de teste' });
  const session = { buffers: new Map([['status', { id: 'status', type: 'status', name: 'Painel' }]]) };
  const res = await router.execute(session, 'status', '/ola amigo');
  assert.equal(res[0], 'tchau');
  assert.equal(ctxSeen.argv[0], 'amigo');
  assert.ok(router.list().some((c) => c.name === 'ola' && c.source === 'script'));
  unregister();
  assert.equal(router.get('ola'), null);
});
