import test from 'node:test';
import assert from 'node:assert/strict';
import { IrcClient } from '../src/core/index.js';
import { createAppServer as createHttpServer } from '../src/server/httpServer.js';
import { createLocalIrcServer } from './localIrcServer.js';

function waitEvent(client, name, predicate = () => true, timeout = 6000) {
  return new Promise((resolve, reject) => {
    let off = null;
    const timer = setTimeout(() => {
      if (off) off();
      reject(new Error(`Tempo esgotado aguardando evento "${name}"`));
    }, timeout);
    off = client.bus.on(name, (payload) => {
      let ok = false;
      try { ok = predicate(payload); } catch { ok = false; }
      if (!ok) return;
      clearTimeout(timer);
      if (off) off();
      resolve(payload);
    });
  });
}

function waitFor(fn, timeout = 6000, interval = 20) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      let value;
      try { value = fn(); } catch { value = false; }
      if (value) return resolve(value);
      if (Date.now() - started > timeout) return reject(new Error('Tempo esgotado em waitFor'));
      setTimeout(tick, interval);
    };
    tick();
  });
}

function connectClient(client, options) {
  const connected = waitEvent(client, 'connection', (info) => info.status === 'connected');
  client.connect(options);
  return connected;
}

test('IRC local: registro, canais, mensagens, tópico, membros, privado, nick, lista, whois e saída', async (t) => {
  const irc = createLocalIrcServer({ bot: false });
  const port = await irc.listen();
  t.after(() => irc.close());

  const alice = new IrcClient();
  const bob = new IrcClient();
  const seenAlice = [];
  const seenBob = [];
  alice.bus.onAny((name, payload) => seenAlice.push({ name, payload }));
  bob.bus.onAny((name, payload) => seenBob.push({ name, payload }));

  const aliceConnected = await connectClient(alice, {
    host: '127.0.0.1', port, tls: false, nick: 'alice_ir', channel: '#teste',
  });
  assert.equal(aliceConnected.nick, 'alice_ir');
  assert.equal(aliceConnected.tls, false);
  await waitFor(() => alice.snapshot().connection.network === 'IRCraftTest');
  assert.equal(alice.snapshot().connection.network, 'IRCraftTest');
  const aliceState = alice.snapshot();
  assert.equal(aliceState.connection.status, 'connected');
  assert.ok(aliceState.buffers.some((b) => b.type === 'status' && b.messages.length > 0));

  const channelBuffer = await waitFor(() => {
    const b = alice.session.buffers.get('#teste');
    return b && b.joined && b.users.size > 0 ? b : null;
  });
  assert.equal(channelBuffer.name, '#teste');
  assert.ok(channelBuffer.users.has('alice_ir'));
  assert.ok(seenAlice.some((e) => e.name === 'buffer' && e.payload.buffer.id === '#teste'));

  const bobConnected = await connectClient(bob, {
    host: '127.0.0.1', port, tls: false, nick: 'bob_ir', channel: '#teste',
  });
  assert.equal(bobConnected.nick, 'bob_ir');
  await waitFor(() => {
    const b = alice.session.buffers.get('#teste');
    return b && b.users.has('bob_ir');
  });

  const topicMessagePromise = waitEvent(bob, 'message', (p) => p.bufferId === '#teste' && p.message.kind === 'topic');
  await alice.executeInput('#teste', '/topic Bem-vindos ao IRCraft');
  const topicMessage = await topicMessagePromise;
  assert.match(topicMessage.message.text, /Bem-vindos ao IRCraft/);
  await waitFor(() => bob.session.buffers.get('#teste').topic === 'Bem-vindos ao IRCraft');
  await waitFor(() => alice.session.buffers.get('#teste').topicSetBy === 'alice_ir');
  assert.equal(alice.session.buffers.get('#teste').topicSetBy, 'alice_ir');

  const toBob = waitEvent(bob, 'message', (p) => p.bufferId === '#teste' && p.message.kind === 'chat' && /olá bob/.test(p.message.text));
  await alice.executeInput('#teste', 'olá bob, mensagem de canal');
  const gotByBob = await toBob;
  assert.equal(gotByBob.message.nick, 'alice_ir');
  assert.equal(gotByBob.message.self, false);

  const toAlice = waitEvent(alice, 'message', (p) => p.bufferId === '#teste' && p.message.kind === 'chat' && /oi alice/.test(p.message.text));
  await bob.executeInput('#teste', 'oi alice, respondendo');
  const gotByAlice = await toAlice;
  assert.equal(gotByAlice.message.nick, 'bob_ir');

  const actionPromise = waitEvent(bob, 'message', (p) => p.bufferId === '#teste' && p.message.kind === 'action');
  await alice.executeInput('#teste', '/me acena para todos');
  const action = await actionPromise;
  assert.match(action.message.text, /acena para todos/);

  // Mensagem privada: Bob abre query e envia para Alice.
  const queryPromise = waitEvent(alice, 'message', (p) => p.bufferId === 'q:bob_ir' && p.message.kind === 'chat' && /segredo/.test(p.message.text));
  await bob.executeInput('#teste', '/msg alice_ir mensagem privada segredo');
  const privateMsg = await queryPromise;
  assert.equal(privateMsg.message.nick, 'bob_ir');
  const aliceQuery = alice.session.buffers.get('q:bob_ir');
  assert.ok(aliceQuery);
  assert.equal(aliceQuery.type, 'query');

  const privateBack = waitEvent(bob, 'message', (p) => p.bufferId === 'q:alice_ir' && p.message.kind === 'chat' && /recebido/.test(p.message.text));
  await alice.executeInput('q:bob_ir', 'recebido em privado');
  const backMsg = await privateBack;
  assert.equal(backMsg.message.nick, 'alice_ir');

  // Troca de apelido: Bob muda; Alice vê o evento de nick.
  const bobNickPromise = waitEvent(bob, 'nick', (p) => p.self && p.newNick === 'bob_novo');
  const aliceSeesNick = waitEvent(alice, 'message', (p) => p.bufferId === '#teste' && p.message.kind === 'nick');
  await bob.executeInput('#teste', '/nick bob_novo');
  const bobNick = await bobNickPromise;
  assert.equal(bobNick.oldNick, 'bob_ir');
  const nickEvent = await aliceSeesNick;
  assert.match(nickEvent.message.text, /bob_novo/);
  await waitFor(() => alice.session.buffers.get('#teste').users.has('bob_novo'));
  assert.ok(!alice.session.buffers.get('#teste').users.has('bob_ir'));

  // Lista de canais com máscara.
  const listEvents = [];
  alice.bus.on('channelList', (p) => listEvents.push(p));
  const listEnd = waitEvent(alice, 'channelList', (p) => p.phase === 'end');
  await alice.executeInput('status', '/list #teste*');
  const end = await listEnd;
  assert.equal(end.complete, true);
  const chunk = listEvents.find((e) => e.phase === 'chunk');
  assert.ok(chunk && chunk.items.some((c) => c.name === '#teste' && c.users >= 2));
  assert.equal(alice.snapshot().channelList.complete, true);

  // WHOIS.
  const whoisNotice = waitEvent(alice, 'message', (p) => p.bufferId === 'status' && /bob_novo/.test(p.message.text) && /IRCraft local test server|address|host/i.test(p.message.text));
  await alice.executeInput('status', '/whois bob_novo');
  const whoisMsg = await whoisNotice;
  assert.match(whoisMsg.message.text, /bob_novo/);

  // PART: Bob sai; Alice recebe part e atualiza membros.
  const partEvent = waitEvent(alice, 'message', (p) => p.bufferId === '#teste' && p.message.kind === 'part' && /bob_novo/.test(p.message.text));
  await bob.executeInput('#teste', '/part #teste saindo');
  await partEvent;
  await waitFor(() => !alice.session.buffers.get('#teste').users.has('bob_novo'));
  assert.equal(bob.session.buffers.has('#teste'), false);

  // Colisão de apelido: terceiro cliente pede um nick em uso e recebe fallback.
  const carol = new IrcClient();
  const carolConnected = await connectClient(carol, {
    host: '127.0.0.1', port, tls: false, nick: 'alice_ir',
  });
  assert.notEqual(carolConnected.nick.toLowerCase(), 'alice_ir');
  assert.match(carolConnected.nick, /^alice_ir/i);
  assert.equal(carolConnected.status, 'connected');

  // Desconexão explícita.
  const disconnected = waitEvent(alice, 'connection', (info) => info.status === 'disconnected');
  alice.disconnect('fim do teste');
  const discInfo = await disconnected;
  assert.equal(discInfo.intentional, true);
  assert.equal(alice.snapshot().connection.status, 'disconnected');

  const bobDisconnected = waitEvent(bob, 'connection', (info) => info.status === 'disconnected');
  const carolDisconnected = waitEvent(carol, 'connection', (info) => info.status === 'disconnected');
  bob.disconnect('fim do teste');
  carol.disconnect('fim do teste');
  await Promise.all([bobDisconnected, carolDisconnected]);
});

test('HTTP + SSE: health, state, commands, conectar, enviar entrada e receber eventos', async (t) => {
  const irc = createLocalIrcServer({ bot: true });
  const ircPort = await irc.listen();
  const client = new IrcClient();
  const server = createHttpServer({ client });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const httpPort = server.address().port;
  const base = `http://127.0.0.1:${httpPort}`;
  t.after(async () => {
    try { client.disconnect('fim do teste http'); } catch { /* ignora */ }
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await irc.close();
  });

  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.name, 'IRCraft');
  assert.equal(health.version, '2.1.0');

  const commands = await (await fetch(`${base}/api/commands`)).json();
  assert.equal(commands.ok, true);
  assert.ok(commands.commands.some((c) => c.name === 'join' && c.description));

  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /id="connect-form"/);
  assert.match(html, /IRCraft/);

  const controller = new AbortController();
  const sseResponse = await fetch(`${base}/api/events`, { signal: controller.signal, headers: { Accept: 'text/event-stream' } });
  assert.equal(sseResponse.status, 200);
  assert.match(sseResponse.headers.get('content-type') || '', /text\/event-stream/);
  const reader = sseResponse.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = '';
  const sseEvents = [];
  const readPump = (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = sseBuffer.indexOf('\n\n')) !== -1) {
          const block = sseBuffer.slice(0, index);
          sseBuffer = sseBuffer.slice(index + 2);
          let eventName = 'message';
          let data = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (data) {
            try { sseEvents.push({ event: eventName, data: JSON.parse(data) }); } catch { /* ignora */ }
          }
        }
      }
    } catch {
      // abortado no final do teste
    }
  })();

  await waitFor(() => sseEvents.some((e) => e.event === 'hello'), 4000);
  const hello = sseEvents.find((e) => e.event === 'hello');
  assert.equal(hello.data.connection.status, 'disconnected');
  assert.equal(hello.data.version, '2.1.0');

  const badConnect = await fetch(`${base}/api/connect`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host: '', port: 0, nick: '' }),
  });
  assert.equal(badConnect.status, 400);

  const connectRes = await fetch(`${base}/api/connect`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ host: '127.0.0.1', port: ircPort, tls: false, nick: 'http_user', channel: '#http' }),
  });
  assert.equal(connectRes.status, 200);
  await waitFor(() => sseEvents.some((e) => e.event === 'connection' && e.data.status === 'connected'), 6000);
  await waitFor(() => sseEvents.some((e) => e.event === 'buffer' && e.data.buffer.id === '#http' && e.data.buffer.joined), 6000);

  const stateRes = await (await fetch(`${base}/api/state`)).json();
  assert.equal(stateRes.ok, true);
  assert.equal(stateRes.state.connection.nick, 'http_user');
  assert.ok(stateRes.state.buffers.some((b) => b.id === '#http'));

  const inputRes = await fetch(`${base}/api/input`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bufferId: '#http', text: 'olá via http' }),
  });
  assert.equal(inputRes.status, 200);
  await waitFor(() => sseEvents.some((e) => e.event === 'message' && e.data.bufferId === '#http' && e.data.message.kind === 'chat' && /olá via http/.test(e.data.message.text)), 6000);
  await waitFor(() => sseEvents.some((e) => e.event === 'message' && e.data.bufferId === '#http' && e.data.message.kind === 'chat' && /received: olá via http/.test(e.data.message.text)), 6000);

  const disconnectRes = await fetch(`${base}/api/disconnect`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'teste encerrado' }),
  });
  assert.equal(disconnectRes.status, 200);
  await waitFor(() => sseEvents.some((e) => e.event === 'connection' && e.data.status === 'disconnected'), 6000);

  controller.abort();
  await readPump;
});
