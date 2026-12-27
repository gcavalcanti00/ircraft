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
      if (!args) return fail(ctx, 'Use /join #canal [chave].');
      const channels = (argv[0] || '').split(',').map((c) => c.trim()).filter(Boolean);
      if (channels.length === 0) return fail(ctx, 'Use /join #canal [chave].');
      let sent = false;
      for (const channel of channels) {
        if (session.joinChannel(channel, argv[1] || '')) sent = true;
      }
      return sent;
    },
    { description: 'Entra em um ou mais canais (separe por vírgula).', usage: '#canal [chave]' },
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
          return fail(ctx, 'Use /part #canal [motivo].');
        }
      } else if (current && current.type === 'channel') {
        channel = current.name;
      } else {
        return fail(ctx, 'Use /part #canal [motivo].');
      }
      if (!session.partChannel(channel, reason)) return false;
      return true;
    },
    { description: 'Sai do canal atual (ou do canal indicado).', usage: '[#canal] [motivo]' },
  );

  router.register(
    'msg',
    (ctx) => {
      const { session, args, argv } = ctx;
      const { first, rest } = splitFirst(args);
      if (!first || !rest) return fail(ctx, 'Use /msg destino texto da mensagem.');
      const target = first;
      if (!isChannelName(target, session.chantypes)) {
        const id = session.openQuery(target, { activate: true });
        if (!id) return false;
      }
      return Boolean(session.sendMessage(target, rest));
    },
    { description: 'Envia uma mensagem privada ou para um canal.', usage: 'destino texto' },
  );

  router.register(
    'query',
    (ctx) => {
      const nick = ctx.argv[0] || '';
      if (!nick) return fail(ctx, 'Use /query apelido.');
      return Boolean(ctx.session.openQuery(nick, { activate: true }));
    },
    { description: 'Abre uma conversa privada sem enviar mensagem.', usage: 'apelido' },
  );

  router.register(
    'nick',
    (ctx) => {
      if (!ctx.args) return fail(ctx, 'Use /nick novo_apelido.');
      return ctx.session.changeNick(ctx.argv[0] || ctx.args);
    },
    { description: 'Troca o seu apelido (nick).', usage: 'novo_apelido' },
  );

  router.register(
    'list',
    (ctx) => ctx.session.listChannels(ctx.args),
    { description: 'Lista os canais públicos do servidor (opcionalmente por máscara).', usage: '[máscara]' },
  );

  router.register(
    'topic',
    (ctx) => {
      const { session, args, bufferId } = ctx;
      const current = session.buffers.get(bufferId);
      if (current && current.type === 'channel') {
        if (!args) {
          const info = current.topic
            ? `Tópico de ${current.name}: ${current.topic}${current.topicSetBy ? ` — definido por ${current.topicSetBy}` : ''}`
            : `${current.name} não tem tópico definido.`;
          session.addLocalNotice(bufferId, info, 'system');
          return true;
        }
        return session.setTopic(current.name, args);
      }
      const { first, rest } = splitFirst(args);
      if (!first) return fail(ctx, 'Use /topic #canal [novo tópico].');
      if (rest) return session.setTopic(first, rest);
      const channel = session._getChannel(first);
      if (!channel) return fail(ctx, `Você não está no canal ${first}.`);
      const info = channel.topic
        ? `Tópico de ${channel.name}: ${channel.topic}${channel.topicSetBy ? ` — definido por ${channel.topicSetBy}` : ''}`
        : `${channel.name} não tem tópico definido.`;
      session.addLocalNotice(bufferId, info, 'system');
      return true;
    },
    { description: 'Mostra ou define o tópico do canal atual.', usage: '[#canal] [novo tópico]' },
  );

  router.register(
    'me',
    (ctx) => {
      const { session, args, bufferId } = ctx;
      if (!args) return fail(ctx, 'Use /me uma ação.');
      const current = session.buffers.get(bufferId);
      if (!current || (current.type !== 'channel' && current.type !== 'query')) {
        return fail(ctx, 'Use /me dentro de um canal ou conversa privada.');
      }
      return Boolean(session.sendMessage(current.name, args, { action: true }));
    },
    { description: 'Envia uma ação (aparece como * apelido ação).', usage: 'ação' },
  );

  router.register(
    'whois',
    (ctx) => {
      if (!ctx.args) return fail(ctx, 'Use /whois apelido.');
      return ctx.session.whois(ctx.argv[0] || ctx.args);
    },
    { description: 'Consulta informações de um usuário no servidor.', usage: 'apelido' },
  );

  router.register(
    'quote',
    (ctx) => {
      if (!ctx.args) return fail(ctx, 'Use /quote <linha IRC>.');
      return ctx.session.sendRaw(ctx.args);
    },
    { description: 'Envia uma linha IRC crua ao servidor.', usage: '<linha>' },
  );

  router.register(
    'clear',
    (ctx) => ctx.session.clearBuffer(ctx.bufferId),
    { description: 'Limpa as mensagens da conversa atual (só na sua tela).', usage: '' },
  );

  router.register(
    'close',
    (ctx) => {
      const buffer = ctx.session.buffers.get(ctx.bufferId);
      if (!buffer || buffer.type !== 'query') {
        return fail(ctx, 'Use /close dentro de uma conversa privada (para canais, use /part).');
      }
      ctx.session.buffers.delete(buffer.id);
      ctx.session.bus.emit('buffer:remove', { id: buffer.id, reason: 'closed', name: buffer.name });
      return true;
    },
    { description: 'Fecha a janela de uma conversa privada (não sai de canais).', usage: '' },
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
        if (!cmd) return fail(ctx, `Comando não encontrado: /${wanted}.`);
        text = `/${cmd.name}${cmd.usage ? ` ${cmd.usage}` : ''}\n${cmd.description || 'Sem descrição.'}`;
      } else {
        text = [
          'Comandos disponíveis (digite /help <comando> para detalhes):',
          ...commands.map((c) => `/${c.name}${c.usage ? ` ${c.usage}` : ''} — ${c.description}`),
          '',
          'Fora de comandos, o texto é enviado ao canal ou à conversa privada ativa.',
        ].join('\n');
      }
      session.addLocalNotice(bufferId, text, 'system');
      return true;
    },
    { description: 'Mostra a lista de comandos ou ajuda de um comando.', usage: '[comando]' },
  );

  const quitHandler = (ctx) => {
    const reason = ctx.args || 'Saindo do IRCraft';
    const ok = ctx.session.disconnect(reason);
    if (!ok) return fail(ctx, 'Você já está desconectado.');
    return true;
  };
  router.register('quit', quitHandler, {
    description: 'Desconecta do servidor e encerra a sessão.',
    usage: '[motivo]',
  });
  router.register('disconnect', quitHandler, {
    description: 'Alias de /quit: desconecta do servidor.',
    usage: '[motivo]',
  });
}
