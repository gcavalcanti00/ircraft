# IRCraft v2.0

Cliente IRC real, com motor próprio, interface web e **dois modos** que usam o mesmo núcleo:

- **Site permanente:** https://gcavalcanti00.github.io/ircraft/ — repositório https://github.com/gcavalcanti00/ircraft. O núcleo IRC roda no próprio navegador e fala WebSocket (`wss://`) direto com a rede IRC; não depende do sandbox nem de `npm start`.
- **App local (Node.js):** o servidor da v1.0 continua funcionando e agora também usa a versão 2.0 do núcleo.

A arquitetura separa o protocolo IRC, o transporte (TCP/TLS no Node, WebSocket no navegador), a sessão, os eventos/mensagens, os comandos e a interface. Os scripts e mods no sentido do mIRC (aliases, comandos, gatilhos, eventos e aparência) valem nos dois modos. O histórico completo de versões está em [CHANGELOG.md](./CHANGELOG.md).

## O que funciona

- Conexão IRC real por **WebSocket** (`wss://` no site; `ws://` apenas em página `http://` local) e, no app local, por **TLS** (6697) ou **texto puro** (6667), com validação de certificado.
- Registro de apelido (NICK/USER), fallback de apelido e entrada automática em canal inicial opcional.
- Entrar e sair de canais (`/join`, `/part`, botão e formulário da interface).
- Mensagens de canal e mensagens privadas (ida e volta), incluindo `/me`.
- Tópico do canal (exibição e alteração via `/topic`), lista de membros com prefixos de operador/voz e busca.
- Lista de canais públicos do servidor em modal, com busca, contagem de usuários e entrada com um clique.
- Troca de apelido (`/nick` ou botão do apelido), com atualização de membros e conversas privadas.
- Desconexão explícita (`/quit`, `/disconnect` ou botão), com motivo.
- PING/PONG automático, tratamento de erros e mensagens do servidor no **Painel do servidor**.
- Interface web responsiva (desktop e celular), com modo escuro, histórico em memória, não lidos e notificações.
- Paleta de comandos (`/`) com os comandos disponíveis e ajuda (`/help`).
- Testes unitários, de integração local, E2E Libera, E2E de interface local e E2E do site (proxy WebSocket local + Ergo Testnet real).

## Dois modos, um núcleo

| | Site (GitHub Pages) | App local (Node.js) |
| --- | --- | --- |
| Onde está | https://gcavalcanti00.github.io/ircraft/ | `http://localhost:3000` |
| Quem roda o motor IRC | o navegador (`BrowserIrcClient`) | o processo Node (`IrcClient`) |
| Transporte | `IrcWebSocketConnection` (`wss://`/`ws://`) | `IrcConnection` (TCP ou TLS) |
| Interface | `public/` com `window.IRCRAFT_MODE = 'browser'` | `public/` com HTTP/SSE |
| Servidor necessário | nenhum (arquivos estáticos em `docs/`) | `node server.js` |
| Presets de conexão | Ergo Testnet + URL `wss://` personalizada | Libera.Chat, OFTC, Rizon, servidor local |
| Núcleo, comandos, buffers, eventos, `ScriptHost` | os mesmos arquivos de `src/core/` e `src/scripts/` | os mesmos arquivos de `src/core/` e `src/scripts/` |

O fluxo no site é **interface → `BrowserIrcClient` → `IrcSession` → `CommandRouter`/`IrcWebSocketConnection` → servidor IRC**, com os eventos do `EventBus` chegando direto à interface (sem SSE). No app local, o mesmo núcleo fica atrás do servidor HTTP/SSE. Nenhum componente de interface fala IRC diretamente.

## Como usar o site

1. Abra https://gcavalcanti00.github.io/ircraft/.
2. Escolha a rede **Ergo Testnet** (já preenche `wss://testnet.ergo.chat/webirc`) ou informe outra URL `wss://` no campo **URL WebSocket**.
3. Informe um apelido (e, se quiser, um canal inicial `#canal`) e clique em **Conectar**.
4. Use a interface normalmente: canais, mensagens, privadas, tópico, membros, `/nick`, lista de canais, desconexão.

> **Ergo Testnet é uma rede de testes pública:** não registra apelidos e não é adequada para conversas privadas. Qualquer pessoa pode usar os mesmos nicks. Para redes de verdade, use uma URL `wss://` de um gateway WebSocket que funcione na sua rede.

### Redes WebSocket testadas neste ambiente

| Rede | URL testada | Resultado |
| --- | --- | --- |
| **Ergo Testnet** | `wss://testnet.ergo.chat/webirc` | **Funciona** — é o preset do site. |
| Libera.Chat | `wss://web.libera.chat/webirc/websocket/`, `/webirc/kiwiirc/` | 403 (Cloudflare) / fechamento 1006 a partir deste sandbox. |
| DigitalIRC | `wss://irc-websocket.digitalirc.org:8433` | Timeout / erro de TLS neste sandbox. |
| irc.ergo.chat, tilde.chat, hackint, QuakeNet, Rizon, OFTC | várias | Não responderam por WebSocket aqui. |

Por isso o site oferece apenas Ergo Testnet como preset e um campo para URL personalizada — em vez de botões que falham. O gateway WebSocket do Libera.Chat é o mesmo que o webchat oficial usa; o bloqueio observado foi de rede/Cloudflare neste ambiente, não do IRCraft.

## Como executar o app local

Requisitos: **Node.js 20 ou superior** (testado no Node 24). Não há dependências npm para instalar.

```bash
cd /workspace/ircraft
npm start
```

Equivalentes:

```bash
./start.sh
# ou
PORT=3000 HOST=0.0.0.0 node server.js
```

Abra **http://localhost:3000**. A porta pode ser trocada com `PORT=3001 npm start`.

Na tela de conexão do app local, escolha uma rede conhecida (Libera.Chat, OFTC, Rizon) ou preencha servidor e porta. Deixe **Conexão segura (TLS)** marcada para 6697; desmarque apenas para servidores de texto puro, como o servidor local de testes.

## Como usar a interface

1. Na tela inicial, escolha uma rede ou preencha os campos de conexão. No site, o campo é **URL WebSocket**; no app local, **servidor/porta/TLS**.
2. Informe um apelido e, se quiser, um canal inicial (`#canal`). Clique em **Conectar**.
3. No workspace, a barra lateral lista o Painel do servidor e os canais/conversas. Use **Listar canais** para ver a lista pública do servidor, ou o campo `# entrar em canal` para entrar em outro canal.
4. Digite no compositor e pressione **Enter** para enviar; **Shift+Enter** quebra linha. Mensagens privadas podem ser abertas com `/query apelido` ou enviadas direto com `/msg apelido texto`.
5. O chip do apelido no topo abre a troca de nick. **Sair do canal** e **Desconectar** ficam no cabeçalho e no topo da janela. No celular, o botão de menu abre a gaveta de conversas.
6. O **Painel do servidor** mostra boas-vindas, MOTD, erros e avisos do servidor. Tópico e membros ficam no painel lateral do canal (ícone de pessoas no celular).

### Comandos embutidos

Digite `/` no compositor para abrir a paleta; `/help` mostra a lista; `/help comando` mostra a ajuda de um comando.

| Comando | O que faz |
| --- | --- |
| `/join #canal [chave]` | Entra em um ou mais canais (separe por vírgula). |
| `/part [#canal] [motivo]` | Sai do canal atual (ou do canal indicado). |
| `/msg destino texto` | Envia mensagem privada ou para um canal. |
| `/query apelido` | Abre uma conversa privada sem enviar mensagem. |
| `/nick novo_apelido` | Troca o apelido. |
| `/list [máscara]` | Lista canais públicos do servidor (opcionalmente por máscara). |
| `/topic [#canal] [novo tópico]` | Mostra ou define o tópico do canal. |
| `/me ação` | Envia uma ação (aparece como `* apelido ação`). |
| `/whois apelido` | Consulta informações de um usuário no servidor. |
| `/quote <linha>` | Envia uma linha IRC crua (use `//texto` para enviar uma mensagem começando com `/`). |
| `/clear` | Limpa as mensagens da conversa atual só na sua tela. |
| `/close` | Fecha a janela de uma conversa privada. |
| `/help [comando]` | Mostra a lista de comandos ou a ajuda de um. |
| `/quit [motivo]` / `/disconnect [motivo]` | Desconecta do servidor e encerra a sessão. |

## Testes

```bash
npm test                # 13 testes unitários + 2 de integração (servidor IRC local, sem internet)
npm run test:e2e        # real contra irc.libera.chat:6697 (TLS) — precisa de internet
npm run test:ui         # E2E da interface local com Chromium headless (Playwright Python)
npm run build:site      # regenera docs/ a partir de public/ + src/
npm run test:site       # E2E do site: build + proxy WS local + Ergo Testnet real
npm run test:published  # verifica a URL publicada no GitHub Pages + capturas
```

- `npm test` usa apenas o Node e um servidor IRC local de teste (`test/localIrcServer.js`), sem dependências externas.
- `npm run test:e2e` usa apelidos descartáveis e um canal temporário `#ircraft-selftest-...`, e sai com PART/QUIT. O log fica em `test/results/e2e-libera-tls.log`.
- `npm run test:ui` sobe o servidor local com o EcoBot e o app em portas livres, testa desktop e mobile e, ao final, faz um fluxo real TLS no Libera. Requer Python com Playwright e Chromium em `/usr/bin/chromium`; use `python3 test/ui_e2e.py --no-libera` para pular a parte pública. Capturas e log ficam em `test/results/`.
- `npm run test:site` gera `docs/`, sobe o servidor IRC local + `test/localIrcWsProxy.js` + um servidor estático de `docs/`, testa o site no Chromium (desktop e mobile) e depois abre dois navegadores reais no Ergo Testnet. Capturas em `test/results/site-*.png`, log em `test/results/site-e2e.log`. Use `python3 test/site_e2e.py --no-public` para rodar só a parte local.
- `npm run test:published` abre https://gcavalcanti00.github.io/ircraft/ no Chromium, confere que a página e todos os assets carregam sem 404 e faz uma conexão real por `wss://` no Ergo Testnet. Capturas em `test/results/published-*.png`, log em `test/results/published-check.log`.

### Servidor IRC local e proxy WebSocket de testes

Útil para testar o app local e o site sem internet. O `localIrcServer.js` traz o bot EcoBot, que responde `pong` a “ping” e `recebi: ...` ao resto:

```bash
# app local
node test/localIrcServer.js --port 6667
PORT=3000 node server.js
# na tela de conexão use "Servidor local" ou 127.0.0.1:6667 com TLS desmarcado

# site estático com WebSocket local
node test/localIrcServer.js --port 6667
node test/localIrcWsProxy.js --port 8080 --irc-host 127.0.0.1 --irc-port 6667
python3 -m http.server 4173 -d docs
# abra http://localhost:4173/ e use ws://127.0.0.1:8080/
```

O `test/localIrcWsProxy.js` implementa o mínimo de RFC 6455 (handshake, frames de texto, ping/pong e close) sem dependências e aceita o subprotocolo `text.ircv3.net`.

## Arquitetura

| Camada | Arquivos | Responsabilidade |
| --- | --- | --- |
| Protocolo IRC | `src/core/ircMessage.js` | Parser/formatter de linhas IRC (prefixo, comando, parâmetros, tags IRCv3), comparação de nicks no padrão RFC 1459, detecção de canal, corte por bytes UTF-8 e divisão de mensagens longas. Usa `TextEncoder`/`TextDecoder` e roda no Node e no navegador. |
| Transporte local | `src/core/ircConnection.js` | Abre socket TCP ou TLS, valida certificado, controla timeout, buffer de linhas, PING→PONG automático, escrita com limite de bytes e middlewares de entrada/saída. Emite `transport`, `open`, `close`, `line`, `raw:in`, `raw:out`, `ping`, `socket:error`. |
| Transporte do site | `src/core/ircWebSocketConnection.js` | Mesmo contrato do transporte local, sobre `WebSocket`: pede o subprotocolo `text.ircv3.net` (com fallback se o servidor recusar), envia uma linha IRC por frame sem CRLF, aceita frames com ou sem newline, PING→PONG, middlewares, limite de 510 bytes e timeout. Erros viram `WS_ERROR`. |
| Sessão e estado | `src/core/ircSession.js` | Registro (NICK/USER), fallback de apelido, buffers (status, canais, queries), usuários e prefixos, tópico, NAMES, LIST em blocos, WHOIS, numéricos do servidor, mensagens de canal/privadas, eventos de entrada/saída/nick/tópico/modo, desconexão. Aceita `host/port/tls` ou `wsUrl`. |
| Eventos | `src/core/eventBus.js` | Barramento síncrono com `on`, `once`, `off`, `onAny` e isolamento de erros de listener. |
| Comandos | `src/core/commandRouter.js`, `src/core/builtinCommands.js` | Interpreta a entrada (`/comando args` ou texto), faz split com aspas, resolve aliases e registra os comandos embutidos com descrição/uso. |
| Fachada local | `src/core/ircClient.js`, `src/core/index.js` | Junta transporte TCP/TLS, sessão, roteador e `ScriptHost`; é o objeto que o servidor HTTP usa. |
| Fachada do site | `src/browser/browserClient.js` | `BrowserIrcClient`: mesma superfície do `IrcClient` (connect, executeInput, disconnect, snapshot, events, scriptHost, comandos), trocando apenas o transporte para WebSocket. |
| Scripts/mods | `src/scripts/scriptHost.js` | Contrato de extensão: aliases, ganchos de entrada/saída, eventos e descrição dos scripts registrados. Usado pelos dois modos. |
| Servidor local | `src/server/httpServer.js`, `server.js` | HTTP estático da interface, API JSON (`/api/health`, `/api/state`, `/api/commands`, `/api/connect`, `/api/input`, `/api/disconnect`) e SSE (`/api/events`). CSP com `connect-src 'self' ws: wss:`. |
| Interface | `public/index.html`, `public/styles.css`, `public/js/app.js` | Tela de conexão, workspace, buffers, mensagens agrupadas, compositor, paleta, modais de canais/nick, membros, toasts, drawers mobile. Todo texto de terceiros entra por `textContent` (sem `innerHTML` com dados do IRC). Detecta o modo site por `window.IRCRAFT_MODE`. |
| Build do site | `scripts/build-site.mjs` | Copia `public/` e os módulos necessários para `docs/`, injeta `js/site-mode.js`, reescreve caminhos absolutos para relativos, cria `.nojekyll` e falha se sobrar caminho absoluto. |
| Testes | `test/unit.test.js`, `test/integration.test.js`, `test/localIrcServer.js`, `test/localIrcWsProxy.js`, `test/e2e-libera.js`, `test/ui_e2e.py`, `test/site_e2e.py`, `test/check_published.py` | Unitários, integração local, E2E Libera, E2E da interface local, E2E do site e verificação da URL publicada. |

### Detalhes do transporte WebSocket

- A spec IRCv3 WebSocket manda **uma linha IRC por frame, sem CRLF**. O `IrcWebSocketConnection` faz assim e aceita também frames com `\n`/`\r\n` de servidores legados.
- O cliente pede o subprotocolo `text.ircv3.net`; se o servidor recusar o handshake por causa disso, tenta abrir de novo sem subprotocolo.
- `ws://` só é aceito quando a própria página está em `http://` (testes locais). Em HTTPS, o navegador exige `wss://`, e a interface avisa antes de tentar.
- O WebSocket é a única conexão de rede do site: não há servidor intermediário, API, telemetria nem armazenamento remoto.

### Eventos do `EventBus`

Eventos de sessão usados pela interface e disponíveis para scripts:

- `connection`: `{ status: 'connecting' | 'registering' | 'connected' | 'disconnected', host, port, tls, wsUrl?, nick, desiredNick, username, realname, serverName, network, serverVersion, connectedAt, lastDisconnect, reason?, error?, intentional? }`
- `buffer`: `{ buffer }` — buffer criado ou atualizado (inclusive tópico e membros).
- `message`: `{ bufferId, message }` — mensagem nova; `message.kind` pode ser `chat`, `action`, `notice`, `system`, `error`, `motd`, `join`, `part`, `quit`, `kick`, `nick`, `topic`, `mode`.
- `buffer:remove`: `{ id, reason, name }`
- `buffer:rename`: `{ oldId, newId, buffer }`
- `buffer:activate`: `{ id }`
- `buffer:clear`: `{ id }`
- `channelList`: `{ phase: 'start' | 'chunk' | 'end', mask?, items?, total?, complete?, truncated?, error? }`
- `toast`: `{ level, text, ts }`
- `nick`: `{ oldNick, newNick, self }`
- `script:error`: `{ stage: 'incoming' | 'outgoing', error }`

Eventos de transporte: `transport`, `open`, `close`, `line`, `raw:in`, `raw:out`, `ping`, `socket:error`.

## Pontos de extensão (scripts/mods estilo mIRC)

A v2.0 **não carrega arquivos de script** nem tem linguagem própria. O contrato programático já ligado ao núcleo serve aos dois modos, para que a próxima camada de scripts seja só um carregador/interpretador em cima dele:

1. **Aliases e comandos** — `client.scriptHost.registerAlias(nome, handler, meta)` registra no mesmo roteador dos comandos embutidos; pode substituir um comando de mesmo nome. O handler recebe `{ session, bufferId, command, args, argv, raw }` e pode ser síncrono ou assíncrono. O comando aparece automaticamente na paleta `/` e em `/help`.
2. **Ganchos de entrada** — `addIncomingHook(fn)` recebe o objeto parseado `{ tags, prefix, command, params, raw }` antes da sessão. Devolver `null`/`false` descarta a linha; devolver outro objeto substitui a mensagem.
3. **Ganchos de saída** — `addOutgoingHook(fn)` recebe `{ command, params }` antes de virar linha IRC. Devolver `null`/`false` cancela o envio; devolver outro objeto altera comando/parâmetros.
4. **Eventos** — `client.scriptHost.on(evento, handler)` (ou `client.bus.on`) escuta qualquer evento da lista acima. Erros em ganchos viram `script:error` e não derrubam a conexão.
5. **Aparência** — a interface usa variáveis CSS em `:root` (`--bg`, `--panel`, `--copper`, `--text`, `--sidebar-w`, `--members-w`, `--radius`, `--font-sans`, etc.) e classes estáveis; ainda não há API de tema/aparência carregada por script.

Exemplo de mod mínimo, registrado antes de subir o servidor local (no site, o mesmo `instalar(client)` pode ser chamado com o `BrowserIrcClient`):

```js
// meu-mod.js
export function instalar(client) {
  // /ola [nome] — cumprimenta no canal atual
  client.scriptHost.registerAlias('ola', ({ session, bufferId, args }) => {
    const buffer = session.buffers.get(bufferId);
    if (!buffer || buffer.type !== 'channel') {
      session.addLocalNotice(bufferId, 'Use /ola dentro de um canal.', 'system');
      return true;
    }
    session.sendMessage(buffer.name, `Olá, ${args.trim() || 'pessoal'}!`);
    return true;
  }, { description: 'Cumprimenta no canal atual', usage: '[nome]' });

  // Gancho de entrada: exemplo de filtro antes da sessão
  client.scriptHost.addIncomingHook((msg) => {
    if (msg.command === 'NOTICE' && /^\[pubmsg\]/.test(msg.params[1] || '')) return null;
    return msg;
  });

  // Reagir a eventos do núcleo
  client.scriptHost.on('message', ({ bufferId, message }) => {
    if (message.kind === 'chat' && message.self) {
      // ponto para gatilhos de script (ex.: contadores, respostas automáticas)
    }
  });
}
```

```js
// em server.js, depois de criar o client e antes de server.listen(...)
import { instalar } from './meu-mod.js';
instalar(client);
```

O `ScriptHost` já é usado pelo próprio `IrcClient` (`this.scriptHost.attach()`), portanto não é preciso chamar `attach()` de novo. O próximo passo natural é um carregador que leia arquivos de script e chame essa mesma API.

### API HTTP/SSE do app local

- `GET /api/health` — `{ ok, name, version }`.
- `GET /api/state` — snapshot atual (conexão, buffers com mensagens, lista de canais).
- `GET /api/commands` — comandos registrados (nome, descrição, uso, origem).
- `GET /api/events` — stream SSE com `hello` (snapshot) e os eventos de sessão.
- `POST /api/connect` — `{ host, port, tls, nick, channel?, username?, realname? }`.
- `POST /api/input` — `{ bufferId, text }` (texto ou `/comando`).
- `POST /api/disconnect` — `{ reason? }`.

## Gerar e publicar o site

O site publicado é a pasta `docs/` do repositório, servida pelo GitHub Pages na branch `main`, caminho `/docs`. `docs/` é gerado e commitado.

```bash
npm run build:site
git add docs
git commit -m "site: regenerar build"
git push origin main
```

O build copia `public/index.html`, `public/styles.css`, `public/assets/logo.svg`, `public/js/app.js`, cria `docs/js/site-mode.js` (`window.IRCRAFT_MODE = 'browser'` e o caminho relativo do módulo), copia `src/browser/browserClient.js` e os módulos de `src/core/` e `src/scripts/` usados no navegador, adiciona `.nojekyll` e converte qualquer `href="/..."`/`src="/..."` para relativo. Se sobrar caminho absoluto, o build falha.

Para publicar em outro repositório ou domínio, rode o build e aponte o GitHub Pages para `docs/`; os caminhos são relativos ao subdiretório, então funciona em `usuario.github.io/qualquer-nome/`.

## Decisões e suposições explícitas

### v2.0

- **Repositório público `gcavalcanti00/ircraft`.** Pedido explícito do usuário; contém o projeto completo e o site em `/docs`. GitHub Pages: branch `main`, pasta `/docs`.
- **Site 100% estático, sem intermediário.** O navegador conecta direto ao IRC via `wss://`; não há backend, gateway próprio, API ou telemetria. Um gateway WebSocket próprio exigiria hospedagem com processo persistente, fora do escopo do GitHub Pages.
- **Apenas Ergo Testnet como preset.** Foi a única rede que funcionou de fato neste ambiente. Libera.Chat e DigitalIRC foram testadas e não responderam; ficaram fora para não oferecer botão que falha. O campo de URL `wss://` cobre outras redes.
- **Um só núcleo.** `BrowserIrcClient` reutiliza `EventBus`, `IrcSession`, `CommandRouter`, comandos e `ScriptHost`; só o transporte muda. Mods escritos contra essa API valem nos dois modos.
- **`ws://` só em página `http://`.** Em HTTPS o navegador bloqueia WebSocket inseguro; o site exige `wss://`.
- **`docs/` versionado.** O GitHub Pages publica arquivos estáticos direto do repositório; o build é reproduzível com `npm run build:site`.
- **Capturas e logs de teste em `test/results/`.** Ficam no repositório como evidência das execuções reais; não são usados pelo site.

### v1.0 (mantidas no app local)

- **Uma conexão IRC ativa por processo.** O servidor HTTP e a interface compartilham o mesmo `IrcClient`; abas diferentes veem a mesma sessão. No site, cada aba tem sua própria conexão (o estado vive na aba).
- **TLS estrito no app local.** A validação do certificado é obrigatória (`rejectUnauthorized: true`), sem opção de “ignorar certificado”. O padrão é TLS em 6697; texto puro é uma escolha explícita na tela de conexão.
- **Sem login nem registro.** O app faz apenas NICK/USER. Não há SASL, NickServ/Identify, conta ou senha de rede. Se o apelido pedido estiver em uso, o núcleo tenta uma variação automática e informa no painel.
- **UTF-8.** Linhas e mensagens usam UTF-8; mensagens longas são divididas automaticamente em partes dentro do limite de bytes do IRC. Não há suporte a codificações legadas (ex.: Latin-1).
- **Histórico em memória.** Cada buffer guarda até 800 mensagens; nada é gravado em disco. Configurações do formulário e buffer ativo ficam no `localStorage`/`sessionStorage` do navegador. Fechar ou recarregar perde o histórico.
- **Lista de canais.** O backend aceita até 50.000 canais; a interface mostra os 250 com mais usuários e oferece busca. `/list máscara` permite filtrar no servidor. O modal limita a renderização para não travar a tela.
- **HTTP local sem autenticação.** A API e o SSE não têm login; o app foi feito para uso pessoal/local. Se for expor na internet, coloque atrás de proxy com autenticação e TLS.
- **Scripts ainda não são arquivos.** O contrato `ScriptHost` está pronto e é usado pelo núcleo, mas não há carregador, linguagem, editor ou instalação de mods pela interface. Aparência é feita editando variáveis CSS; ainda não há tela de temas.
- **Sem reconexão automática.** Quedas voltam à tela de conexão com o motivo; reconectar é manual. Não há persistência de canais abertos entre sessões.
- **Uma interface web.** Não há app nativo nem múltiplas janelas de servidor; no celular a mesma interface é responsiva.

## O que ficou pendente ou fora

- Gateway WebSocket próprio para oferecer Libera.Chat e outras redes que bloqueiam WebSocket no navegador (precisa de hospedagem com processo persistente).
- Presets de navegador além do Ergo Testnet, testados em redes de verdade.
- Carregador de scripts em arquivo, linguagem, editor e tela de gerenciamento de mods (o `ScriptHost` já existe).
- SASL, NickServ/Serviços, múltiplas redes/servidores simultâneos e reconexão automática.
- DCC/transferência de arquivos, criptografia além do TLS e negociação IRCv3 (o parser lê tags, mas o cliente não envia `CAP`).
- Histórico persistente, logs em arquivo, exportação de conversas e backup.
- Ações de operador (kick/ban/mode) pela interface e gestão de permissões de canal.
- Notificações nativas do sistema, upload de arquivos, sons/temas e aplicativo mobile nativo.
- Autenticação no servidor HTTP local.
- Testes em navegadores além do Chromium headless (Firefox/Safari) e em celulares físicos.

## Estrutura de pastas

```
/workspace/ircraft
├── server.js                 # entrada HTTP do app local (PORT/HOST)
├── start.sh                  # atalho para subir com variáveis de ambiente
├── package.json              # scripts npm; sem dependências externas
├── README.md
├── CHANGELOG.md
├── scripts/
│   └── build-site.mjs        # gera docs/ (site estático)
├── docs/                     # site publicado no GitHub Pages (gerado, versionado)
├── src/
│   ├── core/                 # motor IRC: protocolo, transportes TCP/TLS e WebSocket, sessão, eventos, comandos
│   ├── browser/              # BrowserIrcClient (fachada do site)
│   ├── scripts/              # ScriptHost (contrato de mods/scripts)
│   └── server/               # HTTP, API JSON, SSE e arquivos estáticos
├── public/                   # interface web (HTML, CSS, JS, logo SVG)
└── test/
    ├── unit.test.js
    ├── integration.test.js
    ├── localIrcServer.js
    ├── localIrcWsProxy.js
    ├── e2e-libera.js
    ├── ui_e2e.py
    ├── site_e2e.py
    ├── check_published.py
    └── results/              # capturas e logs das execuções reais
```

## Resultados verificados nesta versão

- `npm test`: **15 testes passando** (13 unitários + 2 de integração local), 0 falhas.
- `npm run test:e2e`: **passou** contra `irc.libera.chat:6697` com TLS, dois clientes, apelidos descartáveis e canal temporário: registro, NAMES, tópico, mensagens de canal e privadas nos dois sentidos, troca de nick, LIST com máscara, PART e QUIT. Log: `test/results/e2e-libera-tls.log`.
- `npm run test:ui` (executado com `--no-libera`): **passou** com Chromium headless no app local: tela de conexão, conexão local em texto puro com o EcoBot, mensagens, `/topic`, `/me`, modal de canais, troca de nick, mensagem privada, desconexão, layout mobile 390×844. Log: `test/results/ui-e2e.log`; capturas em `test/results/ui-*.png`.
- `npm run test:site`: **passou** com Chromium headless: site estático servido de `docs/` com proxy WebSocket local (desktop e mobile 390×844) e, em seguida, dois navegadores no Ergo Testnet público com membros, mensagens de canal e privadas nos dois sentidos, tópico, troca de nick e desconexão. Log: `test/results/site-e2e.log`; capturas em `test/results/site-*.png`.
- `npm run test:published`: ver `test/results/published-check.log` e capturas `test/results/published-*.png` — página do GitHub Pages, assets sem 404 e conexão real por `wss://` no Ergo Testnet.
- **Não verificado:** redes que bloqueiam WebSocket neste ambiente (Libera.Chat, DigitalIRC), SASL/identificação, IRCv3 `CAP`, DCC, múltiplas conexões simultâneas no app local, autenticação HTTP, Firefox/Safari e celulares físicos.
