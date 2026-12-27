// ScriptHost: ponto de extensão para mods/scripts no sentido mIRC.
//
// v2.0 ainda não carrega arquivos de script nem tem linguagem própria; o que já
// existe é o contrato de extensão usado pelo núcleo:
//   - aliases/comandos: registerAlias('/nome', handler) entra no CommandRouter
//   - ganchos de entrada: addIncomingHook(fn) vê/modifica/descarta mensagens IRC
//   - ganchos de saída: addOutgoingHook(fn) vê/modifica/descarta comandos IRC
//   - eventos: on(event, handler) escuta eventos do EventBus (ex.: message, join)
//   - aparência: a UI expõe variáveis CSS (ver README)
//
// Tudo é síncrono nesta versão. Se um gancho lançar erro, ele é registrado em
// "script:error" e ignorado — um script com defeito não derruba a conexão.

export class ScriptHost {
  constructor({ bus, router, connection }) {
    this.bus = bus;
    this.router = router;
    this.connection = connection;
    this.aliases = new Map();
    this._incomingHooks = [];
    this._outgoingHooks = [];
    this._detach = [];
    this.attached = false;
  }

  attach() {
    if (this.attached) return;
    this.attached = true;
    this._detach.push(
      this.connection.addIncomingMiddleware((message) =>
        this._runHooks(this._incomingHooks, message, 'incoming'),
      ),
    );
    this._detach.push(
      this.connection.addOutgoingMiddleware((message) =>
        this._runHooks(this._outgoingHooks, message, 'outgoing'),
      ),
    );
  }

  detach() {
    for (const off of this._detach.splice(0)) off();
    this.attached = false;
  }

  _runHooks(hooks, message, stage) {
    let current = message;
    for (const hook of [...hooks]) {
      try {
        const result = hook(current);
        if (result === null || result === false) return null;
        if (result && typeof result === 'object') current = result;
      } catch (error) {
        console.error(`[scriptHost] erro em gancho ${stage}:`, error);
        this.bus.emit('script:error', { stage, error });
      }
    }
    return current;
  }

  /**
   * Registra um alias/comando de script (ex.: registerAlias('ola', ctx => ...)).
   * O handler recebe o mesmo contexto dos comandos embutidos: {session, bufferId, args, argv, raw}.
   * Pode substituir um comando embutido de mesmo nome.
   */
  registerAlias(name, handler, meta = {}) {
    if (typeof handler !== 'function') throw new TypeError('Alias precisa de uma função handler');
    const key = String(name ?? '').replace(/^\//, '').toLowerCase();
    if (!key) throw new Error('Nome de alias vazio');
    const unregisterRouter = this.router.register(key, (ctx) => handler(ctx), {
      source: 'script',
      description: meta.description || 'Alias de script',
      usage: meta.usage || '',
    });
    this.aliases.set(key, { name: key, meta });
    return () => {
      unregisterRouter();
      this.aliases.delete(key);
    };
  }

  /** Gancho síncrono sobre mensagens IRC recebidas. Devolva null/false para descartar. */
  addIncomingHook(handler) {
    if (typeof handler !== 'function') throw new TypeError('Gancho precisa ser função');
    this._incomingHooks.push(handler);
    return () => {
      const index = this._incomingHooks.indexOf(handler);
      if (index !== -1) this._incomingHooks.splice(index, 1);
    };
  }

  /** Gancho síncrono sobre comandos IRC enviados. Devolva null/false para cancelar. */
  addOutgoingHook(handler) {
    if (typeof handler !== 'function') throw new TypeError('Gancho precisa ser função');
    this._outgoingHooks.push(handler);
    return () => {
      const index = this._outgoingHooks.indexOf(handler);
      if (index !== -1) this._outgoingHooks.splice(index, 1);
    };
  }

  on(event, handler) {
    return this.bus.on(event, handler);
  }

  once(event, handler) {
    return this.bus.once(event, handler);
  }

  off(event, handler) {
    return this.bus.off(event, handler);
  }

  emit(event, payload) {
    return this.bus.emit(event, payload);
  }

  describe() {
    return {
      attached: this.attached,
      aliases: [...this.aliases.keys()],
      incomingHooks: this._incomingHooks.length,
      outgoingHooks: this._outgoingHooks.length,
    };
  }
}
