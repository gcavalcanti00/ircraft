// Comandos embutidos do núcleo (equivalentes aos comandos nativos de um cliente IRC).
// Ficam no mesmo registro que os futuros aliases de script: o ScriptHost pode
// registrar novos comandos ou substituir estes sem alterar o roteador.

import { isChannelName } from './ircMessage.js';

function splitFirst(args) {
  const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(args);
  return { first: match?.[1] || '', rest: (match?.[2] || '').trim() };
}

function fail(ctx, text) {
  ctx.session.addLocalNotice(ctx.bufferId, text, 'error');
  ctx.session._toast('error', text);
  return false;
}

export function registerCoreCommands(router) {
  router.register(
    'join',
    (ctx) => {
      const { session, args, argv } = ctx;
      if (!args) return fail(ctx, 'Use /join #channel [key].');
      const channels = (argv[0] || '').split(',').map((c) => c.trim()).filter(Boolean);
      if (channels.length === 0) return fail(ctx, 'Use /join #channel [key].');
      let sent = false;
      for (const channel of channels) {
        if (session.joinChannel(channel, argv[1] || '')) sent = true;
      }
      return sent;
    },
    { description: 'Join one or more channels (separate with commas).', usage: '#channel [key]' },
  );

  router.register(
    'part',
    (ctx) => {
      const { session, args, bufferId } = ctx;
      const current = session.buffers.get(bufferId);
      let channel = '';
      let reason = '';
      if (args) {
        const { first, rest } = splitFirst(args);
        if (isChannelName(first, session.chantypes)) {
          channel = first;
          reason = rest;
        } else if (current && current.type === 'channel') {
          channel = current.name;
          reason = args;
        } else {
          return fail(ctx, 'Use /part #channel [reason].');
        }
      } else if (current && current.type === 'channel') {
        channel = current.name;
      } else {
        return fail(ctx, 'Use /part #channel [reason].');
      }
      if (!session.partChannel(channel, reason)) return false;
      return true;
    },
    { description: 'Leave the current channel (or the given channel).', usage: '[#channel] [reason]' },
  );

  router.register(
    'msg',
    (ctx) => {
      const { session, args, argv } = ctx;
      const { first, rest } = splitFirst(args);
      if (!first || !rest) return fail(ctx, 'Use /msg target message text.');
      const target = first;
      if (!isChannelName(target, session.chantypes)) {
        const id = session.openQuery(target, { activate: true });
        if (!id) return false;
      }
      return Boolean(session.sendMessage(target, rest));
    },
    { description: 'Send a private message or a channel message.', usage: 'target text' },
  );

  router.register(
    'query',
    (ctx) => {
      const nick = ctx.argv[0] || '';
      if (!nick) return fail(ctx, 'Use /query nickname.');
      return Boolean(ctx.session.openQuery(nick, { activate: true }));
    },
    { description: 'Open a private chat without sending a message.', usage: 'nickname' },
  );

  router.register(
    'nick',
    (ctx) => {
      if (!ctx.args) return fail(ctx, 'Use /nick new_nickname.');
      return ctx.session.changeNick(ctx.argv[0] || ctx.args);
    },
    { description: 'Change your nickname (nick).', usage: 'new_nickname' },
  );

  router.register(
    'list',
    (ctx) => ctx.session.listChannels(ctx.args),
    { description: 'List the server\'s public channels (optionally by mask).', usage: '[mask]' },
  );

  router.register(
    'topic',
    (ctx) => {
      const { session, args, bufferId } = ctx;
      const current = session.buffers.get(bufferId);
      if (current && current.type === 'channel') {
        if (!args) {
          const info = current.topic
            ? `Topic of ${current.name}: ${current.topic}${current.topicSetBy ? ` — set by ${current.topicSetBy}` : ''}`
            : `${current.name} has no topic set.`;
          session.addLocalNotice(bufferId, info, 'system');
          return true;
        }
        return session.setTopic(current.name, args);
      }
      const { first, rest } = splitFirst(args);
      if (!first) return fail(ctx, 'Use /topic #channel [new topic].');
      if (rest) return session.setTopic(first, rest);
      const channel = session._getChannel(first);
      if (!channel) return fail(ctx, `You are not in channel ${first}.`);
      const info = channel.topic
        ? `Topic of ${channel.name}: ${channel.topic}${channel.topicSetBy ? ` — set by ${channel.topicSetBy}` : ''}`
        : `${channel.name} has no topic set.`;
      session.addLocalNotice(bufferId, info, 'system');
      return true;
    },
    { description: 'Show or set the current channel\'s topic.', usage: '[#channel] [new topic]' },
  );

  router.register(
    'me',
    (ctx) => {
      const { session, args, bufferId } = ctx;
      if (!args) return fail(ctx, 'Use /me an action.');
      const current = session.buffers.get(bufferId);
      if (!current || (current.type !== 'channel' && current.type !== 'query')) {
        return fail(ctx, 'Use /me inside a channel or private chat.');
      }
      return Boolean(session.sendMessage(current.name, args, { action: true }));
    },
    { description: 'Send an action (shown as * nickname action).', usage: 'action' },
  );

  router.register(
    'whois',
    (ctx) => {
      if (!ctx.args) return fail(ctx, 'Use /whois nickname.');
      return ctx.session.whois(ctx.argv[0] || ctx.args);
    },
    { description: 'Look up information about a user on the server.', usage: 'nickname' },
  );

  router.register(
    'quote',
    (ctx) => {
      if (!ctx.args) return fail(ctx, 'Use /quote <IRC line>.');
      return ctx.session.sendRaw(ctx.args);
    },
    { description: 'Send a raw IRC line to the server.', usage: '<line>' },
  );

  router.register(
    'clear',
    (ctx) => ctx.session.clearBuffer(ctx.bufferId),
    { description: 'Clear the messages in the current chat (your screen only).', usage: '' },
  );

  router.register(
    'close',
    (ctx) => {
      const buffer = ctx.session.buffers.get(ctx.bufferId);
      if (!buffer || buffer.type !== 'query') {
        return fail(ctx, 'Use /close inside a private chat (for channels, use /part).');
      }
      ctx.session.buffers.delete(buffer.id);
      ctx.session.bus.emit('buffer:remove', { id: buffer.id, reason: 'closed', name: buffer.name });
      return true;
    },
    { description: 'Close a private chat window (does not leave channels).', usage: '' },
  );

  router.register(
    'help',
    (ctx) => {
      const { session, args, bufferId } = ctx;
      const commands = router.list();
      const wanted = args.replace(/^\//, '').toLowerCase();
      let text;
      if (wanted) {
        const cmd = commands.find((c) => c.name === wanted);
        if (!cmd) return fail(ctx, `Command not found: /${wanted}.`);
        text = `/${cmd.name}${cmd.usage ? ` ${cmd.usage}` : ''}\n${cmd.description || 'No description.'}`;
      } else {
        text = [
          'Available commands (type /help <command> for details):',
          ...commands.map((c) => `/${c.name}${c.usage ? ` ${c.usage}` : ''} — ${c.description}`),
          '',
          'Outside commands, text is sent to the active channel or private chat.',
        ].join('\n');
      }
      session.addLocalNotice(bufferId, text, 'system');
      return true;
    },
    { description: 'Show the command list or help for one command.', usage: '[command]' },
  );

  const quitHandler = (ctx) => {
    const reason = ctx.args || 'Leaving IRCraft';
    const ok = ctx.session.disconnect(reason);
    if (!ok) return fail(ctx, 'You are already disconnected.');
    return true;
  };
  router.register('quit', quitHandler, {
    description: 'Disconnect from the server and end the session.',
    usage: '[reason]',
  });
  router.register('disconnect', quitHandler, {
    description: 'Alias for /quit: disconnect from the server.',
    usage: '[reason]',
  });
}
