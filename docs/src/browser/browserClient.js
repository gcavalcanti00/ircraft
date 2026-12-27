// Fachada do cliente para o site estático: mesmo núcleo do app local
// (EventBus, IrcSession, CommandRouter, builtinCommands e ScriptHost),
// trocando apenas o transporte TCP/TLS pelo WebSocket do navegador.

import { EventBus } from '../core/eventBus.js';
import { IrcWebSocketConnection } from '../core/ircWebSocketConnection.js';
import { IrcSession } from '../core/ircSession.js';
import { CommandRouter } from '../core/commandRouter.js';
import { registerCoreCommands } from '../core/builtinCommands.js';
import { ScriptHost } from '../scripts/scriptHost.js';

export class BrowserIrcClient {
  constructor() {
    this.bus = new EventBus();
    this.connection = new IrcWebSocketConnection(this.bus);
    this.router = new CommandRouter();
    registerCoreCommands(this.router);
    this.session = new IrcSession({ bus: this.bus, connection: this.connection });
    this.scriptHost = new ScriptHost({
      bus: this.bus,
      router: this.router,
      connection: this.connection,
    });
    this.scriptHost.attach();
  }

  connect(params) {
    this.session.connect(params);
  }

  disconnect(reason) {
    return this.session.disconnect(reason);
  }

  executeInput(bufferId, text) {
    return this.router.execute(this.session, bufferId, text);
  }

  snapshot() {
    return this.session.snapshot();
  }
}

export { EventBus, IrcWebSocketConnection, IrcSession, CommandRouter, ScriptHost };
