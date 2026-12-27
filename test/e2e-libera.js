#!/usr/bin/env node
// Teste ponta a ponta real contra irc.libera.chat (TLS 6697).
// Usa apelidos descartáveis e um canal temporário, e sai limpo no final.
// Uso: node test/e2e-libera.js [--host irc.libera.chat] [--port 6697] [--plain]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IrcClient } from '../src/core/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const resultsDir = path.join(__dirname, 'results');
fs.mkdirSync(resultsDir, { recursive: true });

const args = process.argv.slice(2);
function argValue(flag, fallback) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const HOST = argValue('--host', 'irc.libera.chat');
const PLAIN = args.includes('--plain');
const PORT = Number(argValue('--port', PLAIN ? '6667' : '6697'));
const TLS = !PLAIN;
const RUN = Math.random().toString(16).slice(2, 8);
const NICK_A = `irf${RUN}a`;
const NICK_B = `irf${RUN}b`;
const NICK_B2 = `irf${RUN}c`;
const CHANNEL = `#ircraft-selftest-${RUN}`;
const TOPIC = `IRCraft v2.1 selftest ${RUN}`;
const PM1 = `pm alice->bob ${RUN}`;
const PM2 = `pm bob->alice ${RUN}`;
const MSG1 = `canal alice->bob ${RUN}`;
const MSG2 = `canal bob->alice ${RUN}`;

const logLines = [];
function log(...parts) {
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}`;
  logLines.push(line);
  console.log(line);
}
function flushLog(extra = []) {
  const file = path.join(resultsDir, PLAIN ? 'e2e-libera-plain.log' : 'e2e-libera-tls.log');
  fs.writeFileSync(file, [...logLines, ...extra].join('\n') + '\n');
  return file;
}

function waitEvent(client, name, predicate = () => true, timeout = 20000) {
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
function waitFor(fn, timeout = 20000, interval = 50) {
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
function connectClient(client, options, timeout = 25000) {
  const connected = waitEvent(client, 'connection', (info) => info.status === 'connected', timeout);
  client.connect(options);
  return connected;
}
function assert(cond, message) {
  if (!cond) throw new Error(`Falha: ${message}`);
  log('OK', message);
}

const alice = new IrcClient();
const bob = new IrcClient();
const trace = [];
alice.bus.onAny((name, payload) => {
  if (['connection', 'nick', 'toast'].includes(name)) trace.push(`A ${name} ${JSON.stringify(payload)}`);
});
bob.bus.onAny((name, payload) => {
  if (['connection', 'nick', 'toast'].includes(name)) trace.push(`B ${name} ${JSON.stringify(payload)}`);
});

let exitCode = 0;
try {
  log(`Iniciando E2E contra ${HOST}:${PORT} (${TLS ? 'TLS' : 'texto puro'})`);
  log(`Nicks: ${NICK_A}, ${NICK_B} -> ${NICK_B2}; canal: ${CHANNEL}`);

  // 1. Registro (nick/usuario) e entrada automática no canal de teste.
  const aInfo = await connectClient(alice, {
    host: HOST, port: PORT, tls: TLS, nick: NICK_A, realname: 'IRCraft selftest', channel: CHANNEL,
  });
  assert(aInfo.status === 'connected', `Alice registrada no servidor (nick=${aInfo.nick}, tls=${aInfo.tls})`);
  assert(aInfo.nick.toLowerCase() === NICK_A.toLowerCase(), `Alice recebeu o nick pedido (${aInfo.nick})`);
  log(`Servidor: ${aInfo.serverName || '?'} | rede: ${aInfo.network || '?'} | versão: ${aInfo.serverVersion || '?'}`);

  const aChannel = await waitFor(() => {
    const b = alice.session.buffers.get(CHANNEL);
    return b && b.joined ? b : null;
  });
  assert(aChannel.users.has(NICK_A), `Alice aparece na lista de usuários de ${CHANNEL} (${aChannel.users.size} membro(s))`);

  const bInfo = await connectClient(bob, {
    host: HOST, port: PORT, tls: TLS, nick: NICK_B, realname: 'IRCraft selftest', channel: CHANNEL,
  });
  assert(bInfo.status === 'connected', `Bob registrado no servidor (nick=${bInfo.nick}, tls=${bInfo.tls})`);
  assert(bInfo.nick.toLowerCase() === NICK_B.toLowerCase(), `Bob recebeu o nick pedido (${bInfo.nick})`);

  await waitFor(() => {
    const a = alice.session.buffers.get(CHANNEL);
    const b = bob.session.buffers.get(CHANNEL);
    return a && b && a.joined && b.joined && a.users.has(NICK_B) && b.users.has(NICK_A);
  });
  const aMembers = [...alice.session.buffers.get(CHANNEL).users.keys()].sort();
  const bMembers = [...bob.session.buffers.get(CHANNEL).users.keys()].sort();
  assert(aMembers.includes(NICK_A) && aMembers.includes(NICK_B), `NAMES de Alice contém os dois membros: ${aMembers.join(', ')}`);
  assert(bMembers.includes(NICK_A) && bMembers.includes(NICK_B), `NAMES de Bob contém os dois membros: ${bMembers.join(', ')}`);

  // 2. Tópico do canal.
  const bTopicMsg = waitEvent(bob, 'message', (p) => p.bufferId === CHANNEL && p.message.kind === 'topic');
  await alice.executeInput(CHANNEL, `/topic ${TOPIC}`);
  const gotTopic = await bTopicMsg;
  assert(gotTopic.message.text.includes(TOPIC), `Bob recebeu o evento de tópico: "${gotTopic.message.text}"`);
  await waitFor(() => bob.session.buffers.get(CHANNEL).topic === TOPIC);
  assert(bob.session.buffers.get(CHANNEL).topic === TOPIC, 'Tópico atualizado no estado de Bob');
  await waitFor(() => alice.session.buffers.get(CHANNEL).topic === TOPIC);
  assert(alice.session.buffers.get(CHANNEL).topic === TOPIC, 'Tópico atualizado no estado de Alice');

  // 3. Mensagens de canal nos dois sentidos.
  const bMsg = waitEvent(bob, 'message', (p) => p.bufferId === CHANNEL && p.message.kind === 'chat' && p.message.text === MSG1);
  await alice.executeInput(CHANNEL, MSG1);
  const gotB = await bMsg;
  assert(gotB.message.nick === NICK_A && gotB.message.self === false, `Bob recebeu mensagem de canal de ${gotB.message.nick}: "${gotB.message.text}"`);

  const aMsg = waitEvent(alice, 'message', (p) => p.bufferId === CHANNEL && p.message.kind === 'chat' && p.message.text === MSG2);
  await bob.executeInput(CHANNEL, MSG2);
  const gotA = await aMsg;
  assert(gotA.message.nick === NICK_B && gotA.message.self === false, `Alice recebeu mensagem de canal de ${gotA.message.nick}: "${gotA.message.text}"`);

  // 4. Mensagens privadas nos dois sentidos.
  const bPm = waitEvent(bob, 'message', (p) => p.bufferId === `q:${NICK_A}` && p.message.kind === 'chat' && p.message.text === PM1);
  await alice.executeInput(CHANNEL, `/msg ${NICK_B} ${PM1}`);
  const gotPmB = await bPm;
  assert(gotPmB.message.nick === NICK_A, `Bob recebeu PM de ${gotPmB.message.nick}: "${gotPmB.message.text}"`);

  const aPm = waitEvent(alice, 'message', (p) => p.bufferId === `q:${NICK_B}` && p.message.kind === 'chat' && p.message.text === PM2);
  await bob.executeInput(`q:${NICK_A}`, PM2);
  const gotPmA = await aPm;
  assert(gotPmA.message.nick === NICK_B, `Alice recebeu PM de ${gotPmA.message.nick}: "${gotPmA.message.text}"`);

  // 5. Troca de apelido do Bob (e a query de Alice deve acompanhar).
  const bNick = waitEvent(bob, 'nick', (p) => p.self && p.newNick === NICK_B2);
  const aSeesNick = waitEvent(alice, 'message', (p) => p.bufferId === CHANNEL && p.message.kind === 'nick' && p.message.text.includes(NICK_B2));
  await bob.executeInput(CHANNEL, `/nick ${NICK_B2}`);
  await bNick;
  assert(bob.snapshot().connection.nick === NICK_B2, `Bob trocou de apelido para ${NICK_B2}`);
  await aSeesNick;
  await waitFor(() => {
    const b = alice.session.buffers.get(CHANNEL);
    return b && b.users.has(NICK_B2) && !b.users.has(NICK_B);
  });
  assert(true, `Alice viu a troca de nick e atualizou a lista de membros (${[...alice.session.buffers.get(CHANNEL).users.keys()].sort().join(', ')})`);
  await waitFor(() => alice.session.buffers.has(`q:${NICK_B2}`));
  assert(alice.session.buffers.has(`q:${NICK_B2}`), 'Query privada de Alice foi renomeada para o novo nick');

  // 6. LIST do servidor com máscara (recebido em blocos até o numérico 323).
  const listEnd = waitEvent(alice, 'channelList', (p) => p.phase === 'end', 25000);
  alice.session.listChannels(`${CHANNEL}`);
  const listResult = await listEnd;
  assert(listResult.complete === true, `LIST concluído (${listResult.total} canal(is) retornado(s) para a máscara ${CHANNEL})`);
  const listed = alice.session.channelList.items.some((item) => String(item.channel || item.name).toLowerCase() === CHANNEL);
  assert(listed, `Canal de teste ${CHANNEL} apareceu na lista do servidor`);
  assert(alice.session.channelList.items.length > 0, `Itens da lista disponíveis (${alice.session.channelList.items.length})`);

  // 7. PART do Bob e saída de Alice.
  const aSeesPart = waitEvent(alice, 'message', (p) => p.bufferId === CHANNEL && p.message.kind === 'part' && p.message.nick === NICK_B2);
  const bPart = waitEvent(bob, 'buffer:remove', (p) => p.id === CHANNEL);
  await bob.executeInput(CHANNEL, '/part saindo do teste');
  await aSeesPart;
  await bPart;
  await waitFor(() => !alice.session.buffers.get(CHANNEL).users.has(NICK_B2));
  assert(!bob.session.buffers.has(CHANNEL), 'Bob saiu do canal (PART) e o buffer foi fechado');
  assert(!alice.session.buffers.get(CHANNEL).users.has(NICK_B2), 'Alice removeu Bob da lista de membros após o PART');

  const aDisconnected = waitEvent(alice, 'connection', (p) => p.status === 'disconnected');
  const bDisconnected = waitEvent(bob, 'connection', (p) => p.status === 'disconnected');
  alice.disconnect('IRCraft selftest fim');
  bob.disconnect('IRCraft selftest fim');
  await Promise.all([aDisconnected, bDisconnected]);
  assert(alice.snapshot().connection.status === 'disconnected', 'Alice desconectou (QUIT)');
  assert(bob.snapshot().connection.status === 'disconnected', 'Bob desconectou (QUIT)');

  log('RESULTADO: E2E Libera PASSOU');
} catch (error) {
  exitCode = 1;
  log('RESULTADO: E2E Libera FALHOU');
  log('ERRO:', error?.stack || String(error));
} finally {
  try { if (alice.snapshot().connection.status !== 'disconnected') alice.disconnect('limpeza'); } catch { /* ignora */ }
  try { if (bob.snapshot().connection.status !== 'disconnected') bob.disconnect('limpeza'); } catch { /* ignora */ }
  const file = flushLog(trace.map((t) => `  trace: ${t}`));
  console.log(`Log salvo em ${file}`);
  setTimeout(() => process.exit(exitCode), 300);
}
