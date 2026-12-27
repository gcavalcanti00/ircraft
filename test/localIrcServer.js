#!/usr/bin/env node
// Servidor IRC local mínimo para testes do IRCraft (texto puro, sem TLS).
// Não é um servidor de produção: cobre registro, canais, mensagens, tópico,
// lista de canais, troca de apelido, WHOIS e um bot opcional para testes de UI.

import net from 'node:net';
import { fileURLToPath } from 'node:url';

const SERVER_NAME = 'local.ircraft.test';
const NETWORK = 'IRCraftTest';
const BOT_NICK = 'EcoBot';

function wildcardToRegExp(mask) {
  const escaped = mask.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

function parseClientLine(line) {
  let rest = line.trim();
  let trailing = null;
  const trailingIndex = rest.indexOf(' :');
  if (trailingIndex !== -1) {
    trailing = rest.slice(trailingIndex + 2);
    rest = rest.slice(0, trailingIndex);
  } else if (rest.startsWith(':')) {
    trailing = rest.slice(1);
    rest = '';
  }
  const parts = rest.split(/\s+/).filter(Boolean);
  const command = (parts.shift() || '').toUpperCase();
  if (trailing !== null) parts.push(trailing);
  return { command, params: parts };
}

export function createLocalIrcServer(options = {}) {
  const host = options.host || '127.0.0.1';
  const port = options.port ?? 0;
  const botEnabled = options.bot !== false;
  const clients = new Set();
  const nicks = new Map();
  const channels = new Map();

  function lower(nick) {
    return String(nick || '').toLowerCase();
  }

  function makeMask(nick, user = 'u') {
    return `${nick}!${user}@localhost`;
  }

  const bot = {
    isBot: true,
    nick: BOT_NICK,
    user: 'eco',
    realname: 'Bot local de testes',
    channels: new Set(),
    sendRaw(line) {
      for (const channelName of this.channels) {
        const members = channels.get(channelName);
        if (!members) continue;
        for (const client of members) {
          if (!client.isBot) client.send(line);
        }
      }
    },
  };
  // O bot também é um nick válido no servidor: permite /msg EcoBot e WHOIS.
  if (botEnabled) nicks.set(lower(BOT_NICK), bot);

  function ensureChannel(name) {
    if (!channels.has(name)) channels.set(name, new Set());
    return channels.get(name);
  }

  function membersOf(name) {
    return [...(channels.get(name) || [])];
  }

  function sendNumeric(client, code, params, text) {
    client.send(`:${SERVER_NAME} ${code} ${client.nick || '*'} ${params} :${text}`);
  }

  function sendNames(client, channelName) {
    const members = membersOf(channelName);
    const names = members.map((member) => {
      if (member.isBot) return member.nick;
      const channel = channels.get(channelName);
      const firstHuman = [...channel].find((m) => !m.isBot);
      return firstHuman === member && members.filter((m) => !m.isBot).length >= 1
        ? `@${member.nick}`
        : member.nick;
    });
    const chunks = [];
    for (let i = 0; i < names.length; i += 12) chunks.push(names.slice(i, i + 12));
    if (chunks.length === 0) chunks.push([]);
    for (const chunk of chunks) {
      sendNumeric(client, '353', `= ${channelName}`, chunk.join(' '));
    }
    sendNumeric(client, '366', `${channelName}`, 'End of /NAMES list.');
  }

  function broadcast(channelName, line, except = null) {
    for (const member of membersOf(channelName)) {
      if (member === except) continue;
      if (member.isBot) continue;
      member.send(line);
    }
  }

  function sharedChannels(a, b) {
    const result = [];
    for (const name of a.channels) {
      const members = channels.get(name);
      if (members && members.has(b)) result.push(name);
    }
    return result;
  }

  function botReply(target, text, fromNick) {
    if (!botEnabled) return;
    const trimmed = String(text || '').trim();
    if (!trimmed) return;
    const reply = /^ping\b/i.test(trimmed)
      ? 'pong'
      : `recebi: ${trimmed}`;
    setTimeout(() => {
      if (target.startsWith('#') || target.startsWith('&')) {
        if (!bot.channels.has(target)) return;
        bot.sendRaw(`:${makeMask(BOT_NICK, 'eco')} PRIVMSG ${target} :${reply}`);
      } else if (fromNick) {
        const client = nicks.get(lower(fromNick));
        if (client && !client.isBot) {
          client.send(`:${makeMask(BOT_NICK, 'eco')} PRIVMSG ${fromNick} :${reply}`);
        }
      }
    }, 60);
  }

  function joinChannel(client, channelName) {
    if (!channelName || !/^[#&]/.test(channelName)) {
      sendNumeric(client, '403', `${channelName || '*'}`, 'No such channel');
      return;
    }
    const members = ensureChannel(channelName);
    if (members.has(client)) return;
    const isNew = members.size === 0;
    members.add(client);
    client.channels.add(channelName);
    client.send(`:${makeMask(client.nick, client.user)} JOIN :${channelName}`);
    if (isNew && botEnabled) {
      members.add(bot);
      bot.channels.add(channelName);
      client.send(`:${makeMask(BOT_NICK, 'eco')} JOIN :${channelName}`);
    }
    broadcast(channelName, `:${makeMask(client.nick, client.user)} JOIN :${channelName}`, client);
    const meta = channelMeta.get(channelName);
    if (meta && meta.topic) {
      sendNumeric(client, '332', `${channelName}`, meta.topic);
      sendNumeric(client, '333', `${channelName} ${meta.setBy} ${meta.setAt}`);
    } else {
      sendNumeric(client, '331', `${channelName}`, 'No topic is set');
    }
    sendNames(client, channelName);
  }

  const channelMeta = new Map();

  function partChannel(client, channelName, reason) {
    const members = channels.get(channelName);
    if (!members || !members.has(client)) {
      sendNumeric(client, '403', `${channelName}`, 'No such channel');
      return;
    }
    broadcast(channelName, `:${makeMask(client.nick, client.user)} PART ${channelName} :${reason || ''}`, client);
    client.send(`:${makeMask(client.nick, client.user)} PART ${channelName} :${reason || ''}`);
    members.delete(client);
    client.channels.delete(channelName);
    if (members.size === 0) {
      channels.delete(channelName);
      channelMeta.delete(channelName);
    }
  }

  function registerClient(client) {
    if (client.registered) return;
    if (!client.nick || !client.user) return;
    client.registered = true;
    sendNumeric(client, '001', '', `Welcome to the ${NETWORK} IRC Network ${makeMask(client.nick, client.user)}`);
    sendNumeric(client, '002', '', `Your host is ${SERVER_NAME}, running version local-1.0`);
    sendNumeric(client, '003', '', 'This server was created for IRCraft tests');
    sendNumeric(client, '004', `${SERVER_NAME} local-1.0 o o`, 'IRCraft local test server');
    sendNumeric(client, '005', 'CHANTYPES=# PREFIX=(ov)@+ NETWORK=' + NETWORK, 'are supported by this server');
    sendNumeric(client, '251', '', `There are ${clients.size} users and 0 invisible on 1 servers`);
    sendNumeric(client, '255', '', `I have ${clients.size} clients and 1 servers`);
    sendNumeric(client, '375', '', `- ${SERVER_NAME} Message of the day -`);
    sendNumeric(client, '372', '', '- Servidor IRC local do IRCraft, só para testes.');
    sendNumeric(client, '372', '', '- Entre em um canal com /join #teste e fale à vontade.');
    sendNumeric(client, '376', '', 'End of /MOTD command.');
  }

  function handleClientLine(client, line) {
    if (!line) return;
    const { command, params } = parseClientLine(line);
    if (command === 'CAP') {
      // Não anunciamos capacidades; respondemos de forma neutra para clientes curiosos.
      client.send(`:${SERVER_NAME} 421 ${client.nick || '*'} CAP :Unknown command`);
      return;
    }
    if (command === 'PING') {
      client.send(`:${SERVER_NAME} PONG ${SERVER_NAME} :${params[0] || ''}`);
      return;
    }
    if (command === 'PONG') return;
    if (command === 'QUIT') {
      const reason = params[0] || 'Quit';
      for (const channelName of [...client.channels]) {
        broadcast(channelName, `:${makeMask(client.nick, client.user)} QUIT :${reason}`, client);
        const members = channels.get(channelName);
        if (members) {
          members.delete(client);
          if (members.size === 0) {
            channels.delete(channelName);
            channelMeta.delete(channelName);
          }
        }
      }
      client.channels.clear();
      if (client.nick) nicks.delete(lower(client.nick));
      client.end(`ERROR :Closing Link: ${client.nick || 'unknown'} (${reason})`);
      return;
    }
    if (command === 'NICK') {
      const desired = (params[0] || '').trim();
      if (!desired || /[\s,*?!@:#&]/.test(desired)) {
        sendNumeric(client, '432', desired || '*', 'Erroneous nickname');
        return;
      }
      if (lower(desired) !== lower(client.nick) && nicks.has(lower(desired))) {
        sendNumeric(client, '433', desired, 'Nickname is already in use');
        return;
      }
      const oldNick = client.nick;
      if (oldNick) {
        nicks.delete(lower(oldNick));
        for (const channelName of client.channels) {
          broadcast(channelName, `:${makeMask(oldNick, client.user)} NICK :${desired}`, client);
        }
      }
      client.nick = desired;
      nicks.set(lower(desired), client);
      if (oldNick) {
        client.send(`:${makeMask(oldNick, client.user)} NICK :${desired}`);
      } else {
        registerClient(client);
      }
      return;
    }
    if (command === 'USER') {
      client.user = params[0] || 'u';
      client.realname = params[3] || client.user;
      if (!client.nick) {
        sendNumeric(client, '431', '', 'No nickname given');
        return;
      }
      registerClient(client);
      return;
    }
    if (!client.registered) {
      sendNumeric(client, '451', '', 'You have not registered');
      return;
    }
    if (command === 'JOIN') {
      const targets = (params[0] || '').split(',').filter(Boolean);
      for (const channelName of targets) joinChannel(client, channelName);
      return;
    }
    if (command === 'PART') {
      const targets = (params[0] || '').split(',').filter(Boolean);
      const reason = params[1] || '';
      for (const channelName of targets) partChannel(client, channelName, reason);
      return;
    }
    if (command === 'PRIVMSG' || command === 'NOTICE') {
      const target = params[0] || '';
      const text = params[1] ?? '';
      if (!target) {
        sendNumeric(client, '411', '', 'No recipient given');
        return;
      }
      if (target.startsWith('#') || target.startsWith('&')) {
        const members = channels.get(target);
        if (!members) {
          sendNumeric(client, '403', `${target}`, 'No such channel');
          return;
        }
        if (!members.has(client)) {
          sendNumeric(client, '404', `${target}`, 'Cannot send to channel');
          return;
        }
        const outgoing = `:${makeMask(client.nick, client.user)} ${command} ${target} :${text}`;
        for (const member of members) {
          if (member === client || member.isBot) continue;
          member.send(outgoing);
        }
        if (command === 'PRIVMSG' && botEnabled && members.has(bot)) {
          botReply(target, text, client.nick);
        }
      } else {
        const targetClient = nicks.get(lower(target));
        if (!targetClient || targetClient.isBot) {
          if (targetClient && targetClient.isBot && command === 'PRIVMSG') {
            botReply(client.nick, text, client.nick);
            return;
          }
          sendNumeric(client, '401', `${target}`, 'No such nick/channel');
          return;
        }
        targetClient.send(`:${makeMask(client.nick, client.user)} ${command} ${targetClient.nick} :${text}`);
      }
      return;
    }
    if (command === 'TOPIC') {
      const channelName = params[0] || '';
      const members = channels.get(channelName);
      if (!members) {
        sendNumeric(client, '403', `${channelName}`, 'No such channel');
        return;
      }
      if (params.length < 2) {
        const meta = channelMeta.get(channelName);
        if (meta && meta.topic) {
          sendNumeric(client, '332', `${channelName}`, meta.topic);
          sendNumeric(client, '333', `${channelName} ${meta.setBy} ${meta.setAt}`);
        } else {
          sendNumeric(client, '331', `${channelName}`, 'No topic is set');
        }
        return;
      }
      const topic = params[1];
      if (topic) {
        channelMeta.set(channelName, { topic, setBy: client.nick, setAt: Math.floor(Date.now() / 1000) });
      } else {
        channelMeta.delete(channelName);
      }
      broadcast(channelName, `:${makeMask(client.nick, client.user)} TOPIC ${channelName} :${topic}`, null);
      return;
    }
    if (command === 'LIST') {
      const mask = params[0] || '';
      const regex = mask ? wildcardToRegExp(mask) : null;
      client.send(`:${SERVER_NAME} 321 ${client.nick} Channel :Users  Name`);
      const names = [...channels.keys()].filter((name) => !regex || regex.test(name)).sort();
      for (const name of names) {
        const members = membersOf(name);
        const meta = channelMeta.get(name);
        client.send(`:${SERVER_NAME} 322 ${client.nick} ${name} ${members.length} :${meta ? meta.topic : ''}`);
      }
      client.send(`:${SERVER_NAME} 323 ${client.nick} :End of /LIST`);
      return;
    }
    if (command === 'MODE') {
      const target = params[0] || '';
      if (target.startsWith('#') || target.startsWith('&')) {
        if (!channels.has(target)) {
          sendNumeric(client, '403', `${target}`, 'No such channel');
          return;
        }
        if (params.length === 1) {
          sendNumeric(client, '324', `${target} +nt`, 'Channel modes');
          return;
        }
        broadcast(target, `:${makeMask(client.nick, client.user)} MODE ${target} ${params.slice(1).join(' ')}`, null);
      } else if (lower(target) === lower(client.nick)) {
        if (params.length === 1) sendNumeric(client, '221', '+i', 'User modes');
      }
      return;
    }
    if (command === 'WHOIS') {
      const targetNick = params[0] || '';
      const target = nicks.get(lower(targetNick));
      if (!target) {
        sendNumeric(client, '401', `${targetNick}`, 'No such nick/channel');
        sendNumeric(client, '318', `${targetNick}`, 'End of /WHOIS list');
        return;
      }
      client.send(`:${SERVER_NAME} 311 ${client.nick} ${target.nick} ${target.user || 'u'} localhost * :${target.realname || target.nick}`);
      const joined = [...target.channels].join(' ');
      if (joined) client.send(`:${SERVER_NAME} 319 ${client.nick} ${target.nick} :${joined}`);
      client.send(`:${SERVER_NAME} 312 ${client.nick} ${target.nick} ${SERVER_NAME} :IRCraft local test server`);
      client.send(`:${SERVER_NAME} 318 ${client.nick} ${target.nick} :End of /WHOIS list`);
      return;
    }
    if (command === 'ISON') {
      const list = params.join(' ').split(/\s+/).filter(Boolean);
      const online = list.filter((n) => nicks.has(lower(n))).join(' ');
      sendNumeric(client, '303', '', online);
      return;
    }
    if (command === 'AWAY') {
      sendNumeric(client, '305', '', 'You are no longer marked as being away');
      return;
    }
    sendNumeric(client, '421', command, 'Unknown command');
  }

  const server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    const client = {
      isBot: false,
      socket,
      nick: null,
      user: null,
      realname: '',
      registered: false,
      channels: new Set(),
      buffer: '',
      send(line) {
        if (!socket.destroyed) socket.write(`${line}\r\n`);
      },
      end(line) {
        if (line) socket.write(`${line}\r\n`);
        socket.end();
      },
    };
    clients.add(client);
    socket.on('data', (chunk) => {
      client.buffer += chunk;
      let index;
      while ((index = client.buffer.indexOf('\n')) !== -1) {
        const line = client.buffer.slice(0, index).replace(/\r$/, '');
        client.buffer = client.buffer.slice(index + 1);
        try {
          handleClientLine(client, line);
        } catch (error) {
          sendNumeric(client, '400', '', `Erro interno do servidor de teste: ${error.message}`);
        }
      }
      if (client.buffer.length > 65536) client.buffer = '';
    });
    const cleanup = () => {
      if (client.nick && nicks.get(lower(client.nick)) === client) nicks.delete(lower(client.nick));
      for (const channelName of [...client.channels]) {
        broadcast(channelName, `:${makeMask(client.nick || '*', client.user || 'u')} QUIT :Connection closed`, client);
        const members = channels.get(channelName);
        if (members) {
          members.delete(client);
          if (members.size === 0) {
            channels.delete(channelName);
            channelMeta.delete(channelName);
          }
        }
      }
      client.channels.clear();
      clients.delete(client);
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  return {
    server,
    host,
    port,
    clients,
    channels,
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
      for (const client of [...clients]) {
        try { client.socket.destroy(); } catch { /* ignora */ }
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
  let bot = true;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--port') port = Number(args[++i]);
    else if (args[i] === '--host') host = args[++i];
    else if (args[i] === '--no-bot') bot = false;
  }
  const instance = createLocalIrcServer({ port, host, bot });
  const actualPort = await instance.listen();
  console.log(`IRCRAFT_LOCAL_SERVER_READY ${JSON.stringify({ host, port: actualPort })}`);
  const shutdown = async () => {
    await instance.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
