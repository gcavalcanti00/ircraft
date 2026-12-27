#!/usr/bin/env node
// IRCraft — ponto de entrada. Uso: node server.js (PORT padrão: 3000)

import { IrcClient } from './src/core/ircClient.js';
import { createAppServer } from './src/server/httpServer.js';
import { APP_NAME, APP_VERSION } from './src/core/version.js';

const port = Number(process.env.PORT || process.env.IRCRAFT_PORT || 3000);
const host = process.env.HOST || '0.0.0.0';

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Porta inválida. Defina PORT com um número entre 1 e 65535.');
  process.exit(1);
}

const client = new IrcClient();
const server = createAppServer({ client });

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`A porta ${port} já está em uso. Rode com outra porta: PORT=3001 node server.js`);
  } else {
    console.error('Erro no servidor HTTP:', error);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`${APP_NAME} v${APP_VERSION} rodando em http://localhost:${port}`);
  if (host === '0.0.0.0') console.log(`Escutando em todas as interfaces (porta ${port}).`);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    client.disconnect('Servidor encerrando');
  } catch {
    // ignora
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
