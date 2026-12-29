// Roteador de entrada do usuário: transforma linhas de texto em mensagens
// ou comandos. É o ponto onde scripts estilo mIRC registram aliases (/comandos).

/** Divide argumentos respeitando aspas simples e duplas. */
export function splitArgs(input) {
  const text = String(input ?? '');
  const args = [];
  let current = '';
  let quote = null;
  let hasContent = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasContent = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasContent || current.length > 0) {
        args.push(current);
        current = '';
        hasContent = false;
      }
      continue;
    }
    current += ch;
    hasContent = true;
  }
  if (hasContent || current.length > 0) args.push(current);
  return args;
}

export class CommandRouter {
  constructor() {
    this.commands = new Map();
  }

  /**
   * Registra um comando. Handlers recebem { session, bufferId, command, args, argv, raw }.
   * Retorna uma função para desregistrar.
   */
  register(name, handler, meta = {}) {
    if (typeof handler !== 'function') throw new TypeError('Command handler must be a function');
    const key = String(name ?? '').replace(/^\//, '').toLowerCase();
    if (!key) throw new Error('Empty command name');
    const entry = {
      name: key,
      handler,
      description: meta.description || '',
      usage: meta.usage || '',
      source: meta.source || 'core',
    };
    this.commands.set(key, entry);
    return () => {
      if (this.commands.get(key) === entry) this.commands.delete(key);
    };
  }

  unregister(name) {
    return this.commands.delete(String(name ?? '').replace(/^\//, '').toLowerCase());
  }

  get(name) {
    return this.commands.get(String(name ?? '').replace(/^\//, '').toLowerCase()) || null;
  }

  list() {
    return [...this.commands.values()].map(({ name, description, usage, source }) => ({
      name,
      description,
      usage,
      source,
    }));
  }

  async execute(session, bufferId, input) {
    const lines = String(input ?? '').replace(/\r\n?/g, '\n').split('\n');
    const results = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      results.push(await this._executeLine(session, bufferId, trimmed));
    }
    return results;
  }

  async _executeLine(session, bufferId, raw) {
    const known = session.buffers.get(bufferId);
    const id = known ? known.id : 'status';

    if (raw.startsWith('//')) {
      return this._sendPlain(session, id, raw.slice(1));
    }
    if (!raw.startsWith('/') || raw === '/') {
      return this._sendPlain(session, id, raw);
    }

    const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(raw);
    const name = (match?.[1] || '').toLowerCase();
    const args = (match?.[2] || '').trim();
    if (!name) return this._sendPlain(session, id, raw);

    const command = this.commands.get(name);
    if (!command) {
      const text = `Unknown command: /${name}. Type /help to see the commands.`;
      session.addLocalNotice(id, text, 'error');
      session._toast('error', text);
      return false;
    }
    try {
      return await command.handler({
        session,
        bufferId: id,
        command: name,
        args,
        argv: splitArgs(args),
        raw,
      });
    } catch (error) {
      console.error(`[commandRouter] error in /${name}:`, error);
      const text = `Error running /${name}: ${error.message}`;
      session.addLocalNotice(id, text, 'error');
      session._toast('error', text);
      return false;
    }
  }

  _sendPlain(session, bufferId, text) {
    const buffer = session.buffers.get(bufferId);
    if (!buffer || buffer.type === 'status') {
      const message = 'In the server panel, use commands with / (for example: /join #channel).';
      session.addLocalNotice('status', message, 'error');
      session._toast('error', message);
      return false;
    }
    if (buffer.type === 'channel' || buffer.type === 'query') {
      return session.sendMessage(buffer.name, text);
    }
    return false;
  }
}
