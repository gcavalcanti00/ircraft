# Changelog e roadmap — IRCraft

## v2.1 — 2026-12-27 — Tema DevTopia, modo embutido, fundo dinâmico e ponte postMessage

O IRCraft ganha camadas de interface para ser embutido como subjanela do DevTopia, sem mudar o núcleo IRC, os comandos, os eventos, o `ScriptHost` ou o contrato de mods estilo mIRC. A versão é **2.1** (não 3.0) justamente porque a lógica IRC não mudou: só tema, embed, fundo e ponte.

### Entregue

- **Tema DevTopia real** (`public/styles.css`, `public/js/app.js`):
  - paleta, gradientes, bordas, raios e sombras extraídos do CSS do protótipo `gcavalcanti00/devtopia-prototype` (`#edf4ff`, `#a9bad0`, `#354b62`, `#101e2d`, `#c793ff`, `#72eee5`, `#02070dcc`, fundo `#091522`/`#050b12`, topbar `#0d1b2aeb`, workspace `#09131f`, fonte Inter);
  - seletor **Tema** na tela de conexão e na barra lateral do workspace (Padrão / DevTopia), persistido em `localStorage` (`ircraft.theme.v1`);
  - `?theme=devtopia` e `?theme=default` (aliases `aircraft`, `padrao`, `padrão`) com prioridade sobre o valor salvo; o seletor atualiza a URL via `history.replaceState`;
  - logo `assets/logo-devtp.svg` (mesma marca na paleta DevTopia) trocado automaticamente no tema; `meta[name=theme-color]` acompanha o tema.
- **Modo embutido** (`?embed=1`):
  - esconde `.topbar`, `.hero`, `.connect-top` e `.connect-footer`; zera margem/padding de `html`/`body`; tela de conexão full-bleed; workspace 100% sem margem, borda ou raio;
  - controles próprios de embed na sidebar (`#embed-controls`: tema, **Apelido**, **Desconectar**) e botão de menu no cabeçalho do chat;
  - modo normal sem parâmetros permanece com cabeçalho, hero e margens originais.
- **Fundo dinâmico do chat** (`?bg=...`), como uma janela translúcida de MMORPG:
  - `bg=image` (imagem estática), `bg=video` (vídeo mudo, em loop, `autoplay` e `playsinline`), `bg=stars` e `bg=waves` (cenas animadas em `<canvas>` próprio, com 150 estrelas ou quatro camadas de ondas nas cores do DevTopia); `bg=scene&scene=stars|waves` como alias; `none`/`off`/`0` desligam;
  - `bgOpacity` (padrão 0.65) controla a opacidade da camada de mídia/cena; `chatOpacity` (padrão 0.55) controla o véu translúcido atrás de mensagens, cabeçalho e compositor; ambos aceitam 0–1, porcentagem ou 1–100;
  - texto com `text-shadow` forte e véu com variáveis CSS (`--chat-surface-rgb`, `--chat-veil-alpha`, `--bg-layer-opacity`) para continuar legível com opacidade baixa; tema DevTopia ajusta a cor do véu;
  - `bgSrc` aceita apenas `http(s)` ou caminho relativo same-origin; rejeita `//`, `data:`, `blob:`, `javascript:`, `file:`; nada do parâmetro vira HTML/script; cenas respeitam `prefers-reduced-motion`;
  - assets de demonstração `assets/bg-demo.png` (1280×720) e `assets/bg-demo.webm` (VP9, 4 s, 960×540, sem áudio); o vídeo é WebM porque o Chromium do ambiente não decodifica H.264.
- **Ponte postMessage** (protocolo 1, só no modo embutido):
  - origem permitida via `parentOrigin` (padrão: mesma origem), validação de `event.origin`, `event.source === window.parent`, `data.source === 'host'` e `type` iniciado por `ircraft:`; envio sempre para `PARENT_ORIGIN`, nunca `*`;
  - handshake `ircraft:host-hello` → `ircraft:ready` (com `version`, `theme`, `capabilities` e `state`); o iframe também envia `ready` automático ao iniciar;
  - comandos `ircraft:open-channel`, `ircraft:connect-server` (browser: `wsUrl`; local: `host`/`port`/`tls`) e `ircraft:disconnect`;
  - respostas `ircraft:ack`, `ircraft:error` (códigos `unsupported-protocol`, `invalid-channel`, `invalid-key`, `not-connected`, `already-connected`, `invalid-nick`, `invalid-ws-url`, `invalid-host`, `invalid-port`, `connect-failed`, `send-failed`, `unknown-command`) e eventos `ircraft:state` e `ircraft:message` (para cada mensagem nova, com buffer e estado);
  - estado sem credenciais (sem senha/token; `username`/`realname` não aparecem no `state`);
  - documentação completa com exemplo de host no `README.md`; página de teste `test/embed_host.html`.
- **Build e publicação:** `scripts/build-site.mjs` copia os novos assets; `docs/` regenerado; site publicado em https://gcavalcanti00.github.io/ircraft/.
- **Testes:**
  - `test/embed_host.html` + `test/embed_e2e.py` (`npm run test:embed`): página hospedeira local com iframe cross-origin do site, handshake, `connect-server`, `open-channel`, `disconnect`, mensagem nova vinda de um segundo cliente real, tema DevTopia, modo normal, fundos stars/image/video/waves, opacidades, rejeições de segurança (`protocol: 99`, canal inválido, `bgSrc` inseguro, `parentOrigin` errado);
  - `test/check_published.py` passa a verificar também `assets/logo-devtp.svg`, `assets/bg-demo.png` e `assets/bg-demo.webm` com HTTP 200;
  - `test/integration.test.js`: espera explícita de `topicSetBy` em Alice antes do assert (elimina corrida intermitente já observada).

### Verificado ao vivo

- `npm run test:embed -- --site http://127.0.0.1:8123/` (build local): 39 checagens e 12 capturas, sem erros de console/página — tema, embed sem margens, fundo stars animado, imagem 1280×720, vídeo WebM tocando (mudo, loop, `currentTime` avançando), ondas em canvas, opacidades refletidas no véu, ponte com segundo cliente real, rejeições de segurança e modo normal intacto. Log `test/results/embed-check.log`, relatório `test/results/embed-report.json`.
- `npm run test:embed` contra https://gcavalcanti00.github.io/ircraft/: **passou** (39 checagens, 12 capturas, sem erros de console/página), incluindo o vídeo WebM em loop e o recebimento de `ircraft:message` vindo de um segundo cliente real.
- `npm run test:published`: **passou** contra a URL publicada — página, 14 recursos e os assets `logo-devtp.svg`, `bg-demo.png` e `bg-demo.webm` com HTTP 200; dois clientes reais no Ergo Testnet (canal, tópico, privadas, nick, desconexão).
- Testes existentes executados novamente sem regressão: `npm test` (15/15), `npm run test:e2e` (Libera TLS), `npm run test:ui -- --no-libera` e `npm run test:site` (local + Ergo Testnet).

### Decisões e suposições da v2.1

- **Versão 2.1**, por serem camadas de interface/ponte sobre o mesmo núcleo IRC.
- **Cores reais do DevTopia** extraídas do CSS do protótipo; nenhuma cor inventada. O logo ganhou variante SVG na paleta do tema.
- **`parentOrigin` é a única origem autorizada**; em host cross-origin é obrigatório informá-la. Sem ela, o iframe só fala com a própria origem.
- **Ponte sem credenciais** e com validação estrita de origem/fonte; o host também deve validar origem, `source` e janela.
- **`bgSrc` restrito a http(s)/same-origin**, sem HTML/script; URL externa depende do servidor remoto permitir o carregamento.
- **Vídeo demo em WebM (VP9)** por limitação de H.264 no Chromium de teste.
- **`bg`/`bgSrc` lidos na carga**; para trocar o fundo, recarregue o iframe com outros parâmetros.
- **Página hospedeira de teste em vez do protótipo real do DevTopia**: a integração foi validada com `test/embed_host.html`, que exerce o papel de host e usa a URL publicada do IRCraft; alterar o protótipo do DevTopia ficou fora do escopo.

## v2.0 — 2026-12-27 — Site permanente no GitHub Pages

O IRCraft vira também um **site estático permanente** em https://gcavalcanti00.github.io/ircraft/, com o núcleo IRC rodando no próprio navegador e falando WebSocket (wss). O app local em Node continua igual em uso e passa a compartilhar o mesmo núcleo.

### Entregue

- **Transporte WebSocket no navegador** (`src/core/ircWebSocketConnection.js`):
  - mesmo contrato do `IrcConnection` (eventos `transport`, `open`, `line`, `raw:in`, `raw:out`, `ping`, `close`, `socket:error`), com PING→PONG, middlewares, limite de 510 bytes e timeout;
  - subprotocolo `text.ircv3.net` com fallback para servidor legado que recusa subprotocolo;
  - uma linha IRC por frame WebSocket, sem CRLF (spec IRCv3 WebSocket), aceitando frames com ou sem quebra de linha;
  - erros de rede/timeout viram `WS_ERROR` com mensagem amigável.
- **Núcleo compartilhado entre local e site**:
  - `src/core/ircMessage.js` ficou 100% browser-safe (UTF-8 com `TextEncoder`/`TextDecoder`, sem `Buffer`);
  - `src/core/ircSession.js` aceita `wsUrl` e deriva host/porta/TLS da URL; o resto da sessão, buffers, comandos e eventos é o mesmo do app local;
  - `src/browser/browserClient.js` (`BrowserIrcClient`) reutiliza `EventBus`, `IrcSession`, `CommandRouter`, comandos embutidos e `ScriptHost`, trocando apenas o transporte; os mods estilo mIRC valem nos dois modos;
  - `src/scripts/scriptHost.js` e `src/core/ircConnection.js` atualizados para a v2.0.
- **Interface** (`public/`):
  - detecta o modo site (`window.IRCRAFT_MODE = 'browser'`) e usa o `BrowserIrcClient` direto no navegador, sem servidor Node;
  - tela de conexão no modo site com presets de navegador (Ergo Testnet), campo de URL `wss://` personalizada e nota explicando que o navegador conecta direto na rede;
  - no app local, presets e campos TCP/TLS continuam iguais; CSP local ajustada para `connect-src 'self' ws: wss:` (necessária para o modo site servido localmente e inofensiva para o app);
  - versão 2.0 no selo, rodapé e razão de desconexão.
- **Build do site** (`scripts/build-site.mjs`): gera `docs/` com `index.html`, CSS, logo, `js/app.js`, `js/site-mode.js`, os módulos do núcleo/browser/scripts e `.nojekyll`; converte caminhos absolutos em relativos para funcionar no subdiretório do GitHub Pages e falha se sobrar algum.
- **Publicação**: repositório público `gcavalcanti00/ircraft`, branch `main`, GitHub Pages servindo `/docs` em https://gcavalcanti00.github.io/ircraft/.
- **Testes**:
  - `test/localIrcWsProxy.js`: proxy WebSocket local sem dependências (RFC 6455 mínimo) que encaminha para o `localIrcServer.js`, para testar o site sem depender de redes públicas;
  - `test/site_e2e.py` (`npm run test:site`): sobe build + servidor IRC local + proxy WS + servidor estático de `docs/` e testa no Chromium headless o fluxo desktop e mobile (conexão `ws://`, mensagens, `/topic`, `/me`, privada, nick, canais, desconexão) e depois dois clientes reais no Ergo Testnet (`wss://testnet.ergo.chat/webirc`) com membros, mensagens de canal e privadas nos dois sentidos, tópico, troca de nick e desconexão;
  - `test/check_published.py` (`npm run test:published`): verifica a URL publicada do GitHub Pages (página, assets sem 404, conexão real por `wss://` no navegador) e salva capturas;
  - `test/e2e-libera.js`: espera explícita do tópico no estado de Alice (corrige corrida intermitente do teste, sem mudar a cobertura).

### Verificado ao vivo

- `npm test`: 15 passando; `npm run test:e2e`: passou contra `irc.libera.chat:6697` (TLS); `npm run test:ui` (modo `--no-libera`): passou; `npm run test:site`: passou nos fluxos local e Ergo Testnet.
- No site estático + proxy WS local + Chromium: conexão, canal, mensagens, EcoBot, tópico, `/me`, privada, troca de nick, modal de canais, desconexão, mobile 390×844.
- No Ergo Testnet público com dois navegadores Chromium: dois apelidos descartáveis no mesmo canal temporário, membros visíveis, mensagem de canal recebida e ecoada, tópico propagado, privadas nos dois sentidos, troca de nick refletida no outro cliente.
- Na URL pública do GitHub Pages: página carregou, todos os assets responderam 200 e a conexão real por WebSocket ao Ergo Testnet funcionou no navegador (ver `test/results/published-*.png` e `test/results/published-check.log`).

### Redes WebSocket testadas neste ambiente

- **Ergo Testnet** — `wss://testnet.ergo.chat/webirc`: funciona; é o preset oferecido no site. Rede de testes, sem registro de apelido; não usar para conversas privadas.
- **Libera.Chat** — `wss://web.libera.chat/webirc/websocket/` e variantes `/webirc/kiwiirc/`: responderam 403 (Cloudflare) / fechamento 1006 a partir deste sandbox; não entrou como preset.
- **DigitalIRC** — `wss://irc-websocket.digitalirc.org:8433`: timeout/erro de TLS neste sandbox.
- Outros candidatos (irc.ergo.chat, tilde.chat, hackint, QuakeNet, Rizon, OFTC): não responderam por WebSocket aqui.
- O campo de URL `wss://` personalizada permite usar qualquer outro gateway WebSocket que funcione na rede do usuário.

### Decisões e suposições da v2.0

- Repositório **público** `gcavalcanti00/ircraft` (pedido explícito), com o projeto completo e o site em `/docs`; GitHub Pages em branch `main`, pasta `/docs`.
- O site é 100% estático: não há backend, telemetria ou intermediário; o navegador conecta direto ao servidor IRC via `wss://` (ou `ws://` apenas quando o próprio site é aberto em `http://` local). Em HTTPS, `ws://` é bloqueado pelo navegador.
- Um único preset público (Ergo Testnet) porque foi a única rede que funcionou de fato neste ambiente; Libera.Chat e DigitalIRC ficaram de fora dos presets para não oferecer botão que falha.
- Sem servidor próprio de gateway WebSocket: exigiria hospedagem com processo persistente, fora do escopo de um site estático no GitHub Pages.
- O modo local (Node) e o modo site compartilham o mesmo núcleo; o `BrowserIrcClient` não tem API HTTP/SSE, mas a mesma superfície de comandos, eventos e `ScriptHost`.
- `docs/` é gerado por `npm run build:site` e commitado, porque o GitHub Pages publica arquivos estáticos direto do repositório.
- Capturas e logs de teste (`test/results/`) são versionados como evidência das execuções reais; não são usados pelo site.

## v1.0 — 2026-12-26 — Núcleo funcional

Primeira versão executável do IRCraft: aplicativo IRC real, com motor próprio, interface web local e contrato de extensão para scripts/mods no sentido do mIRC.

### Entregue

- **Motor IRC** (`src/core/`):
  - parser e formatter de linhas IRC (prefixo, comando, parâmetros, tags IRCv3), comparação de nicks RFC 1459, detecção de canais, corte seguro em UTF-8 e divisão de mensagens longas;
  - transporte TCP e TLS com validação de certificado, timeout de conexão, buffer de linhas, PING/PONG automático e middlewares de entrada/saída;
  - sessão com registro NICK/USER, fallback de apelido, buffers de status/canal/query, usuários e prefixos, tópico, NAMES, LIST em blocos, WHOIS, numéricos do servidor, mensagens de canal e privadas, ações `/me`, eventos de join/part/quit/kick/nick/topic/mode e desconexão;
  - `EventBus` com eventos de conexão, buffer, mensagem, lista de canais, nick, toast e erros de script;
  - `CommandRouter` com split de argumentos e comandos embutidos (`/join`, `/part`, `/msg`, `/query`, `/nick`, `/list`, `/topic`, `/me`, `/whois`, `/quote`, `/clear`, `/close`, `/help`, `/quit`, `/disconnect`).
- **Camada de scripts** (`src/scripts/scriptHost.js`):
  - `registerAlias` para aliases/comandos de script;
  - `addIncomingHook` e `addOutgoingHook` para ver, modificar ou descartar mensagens antes da sessão/saída;
  - `on`/`once`/`off`/`emit` e isolamento de erros via `script:error`.
- **Interface web** (`public/`):
  - tela de conexão com presets (Libera.Chat, OFTC, Rizon, servidor local), TLS ligável/desligável, nick, canal inicial e opções avançadas;
  - workspace com barra lateral de conversas, não lidos, painel do servidor, lista de membros, tópico, busca de membros;
  - mensagens agrupadas por nick e data, timestamps pt-BR, links seguros, menções, ações, eventos de entrada/saída/nick/tópico/modo;
  - compositor com Enter/Shift+Enter, paleta de comandos `/` e ajuda;
  - modal de canais do servidor com busca, ordenação por usuários, limite visual de 250 e entrada com um clique;
  - troca de apelido por modal, saída de canal, fechamento de query, desconexão;
  - layout responsivo com gaveta lateral e painel de membros no celular;
  - toda saída de terceiros inserida com `textContent` (sem `innerHTML` de dados do IRC).
- **Servidor local** (`src/server/httpServer.js`, `server.js`):
  - arquivos estáticos, API JSON (`/api/health`, `/api/state`, `/api/commands`, `/api/connect`, `/api/input`, `/api/disconnect`) e SSE (`/api/events`);
  - `PORT`/`HOST` configuráveis, encerramento limpo em SIGINT/SIGTERM, sem dependências npm.
- **Testes e validação real**:
  - 13 testes unitários e 2 testes de integração local (texto puro, servidor local com bot EcoBot, HTTP+SSE);
  - teste E2E real contra `irc.libera.chat:6697` (TLS) com dois clientes, apelidos descartáveis, canal temporário, NAMES, tópico, mensagens de canal e privadas nos dois sentidos, troca de nick, LIST com máscara, PART e QUIT;
  - teste E2E da interface com Chromium headless (Playwright Python): desktop local, mobile 390×844 e fluxo real TLS no Libera, com capturas em `test/results/`;
  - servidor local de teste com bot opcional e registro do bot como nick válido (permite `/msg EcoBot`).
- **Documentação**: `README.md` com arquitetura, comandos, pontos de extensão, decisões/suposições e escopo; este changelog/roadmap.

### Corrigido durante a validação

- Modal de canais não atualizava a lista porque o tipo do modal não era registrado como `channels`; corrigido no frontend e coberto pelo teste de UI.
- Servidor local de teste não registrava o EcoBot no mapa de nicks, então mensagens privadas para o bot retornavam `401`; corrigido para permitir `/msg EcoBot` nos testes.
- Teste de integração HTTP/SSE ficou preso no fechamento do servidor por conexões abertas; o `t.after` agora encerra conexões e aguarda o fechamento.

## Roadmap — próximas etapas

### v1.1 — Scripts carregáveis e aparência

- Carregador de scripts em arquivo (ex.: `scripts/*.js` ou formato próprio) usando o `ScriptHost` já existente.
- Aliases persistentes, gatilhos de texto/evento configuráveis e respostas automáticas.
- Tela de gerenciamento de scripts/mods (ativar, desativar, ver erros) e editor simples.
- Temas/aparência pela interface usando as variáveis CSS já expostas; fontes, densidade e cores por nick.

### v1.2 — Sessão e protocolo

- SASL (PLAIN/EXTERNAL), NickServ/Identify e opção de conta.
- Múltiplas conexões/redes na mesma instalação, com abas ou janelas por servidor.
- Reconexão automática com backoff e restauração de canais.
- Negociação IRCv3 (CAP, mensagens estendidas, eco/ack, timestamps) e melhor suporte a UTF-8/legado.
- Histórico persistente local e exportação de conversas.

### v1.3 — Convivência e recursos

- Ações de operador de canal pela interface (kick, ban, mode, expulsão, tópicos com permissão).
- DCC/transferência de arquivos e upload direto em canais que permitem.
- Notificações nativas, sons e menções destacadas configuráveis.
- Autenticação no servidor HTTP local e opção de escutar apenas em `127.0.0.1` por padrão.
- Testes com servidores adicionais (OFTC, Rizon, redes com serviços) e mais navegadores.
