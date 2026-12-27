// Fachada do cliente: junta transporte, sessão/estado, comandos e scripts.
// A interface (HTTP/SSE) só fala com esta classe e com o EventBus.

import { EventBus } from './eventBus.js';
import { IrcConnection } from './ircConnection.js';
import { IrcSession } from './ircSession.js';
import { CommandRouter } from './commandRouter.js';
import { registerCoreCommands } from './builtinCommands.js';
import { ScriptHost } from '../scripts/scriptHost.js';

export class IrcClient {
  constructor() {
    this.bus = new EventBus();
    this.connection = new IrcConnection(this.bus);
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

export { EventBus, IrcConnection, IrcSession, CommandRouter, ScriptHost };
