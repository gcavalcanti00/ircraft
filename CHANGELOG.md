# Changelog and roadmap — IRCraft

## v2.1.0 (English edition) — 2026-12-29 — Full English translation

The whole IRCraft product is now in English: web UI (`public/index.html`, `public/js/app.js`), local Node server messages, built-in command help and responses, IRC error/numeric text shown to users, test host page, and these docs. Internal identifiers, postMessage protocol names, URL parameters (including the existing aliases `sim`/`padrao`/`padrão`), error codes, storage keys, and command names are unchanged, so the DevTopia host keeps working. Tests were updated to assert the English UI text.

## v2.1 — 2026-12-27 — DevTopia theme, embedded mode, dynamic background, and postMessage bridge

IRCraft gains interface layers to be embedded as a DevTopia subwindow, without changing the IRC core, commands, events, `ScriptHost`, or the mIRC-style mod contract. The version is **2.1** (not 3.0) precisely because the IRC logic did not change: only theme, embed, background, and bridge.

### Delivered

- **Real DevTopia theme** (`public/styles.css`, `public/js/app.js`):
  - palette, gradients, borders, radii, and shadows extracted from the prototype CSS of `gcavalcanti00/devtopia-prototype` (`#edf4ff`, `#a9bad0`, `#354b62`, `#101e2d`, `#c793ff`, `#72eee5`, `#02070dcc`, background `#091522`/`#050b12`, topbar `#0d1b2aeb`, workspace `#09131f`, Inter font);
  - **Theme** selector on the connect screen and in the workspace sidebar (IRCraft / DevTopia), persisted in `localStorage` (`ircraft.theme.v1`);
  - `?theme=devtopia` and `?theme=default` (aliases `aircraft`, `padrao`, `padrão`) with priority over the saved value; the selector updates the URL via `history.replaceState`;
  - `assets/logo-devtp.svg` logo (same brand in the DevTopia palette) swapped in automatically with the theme; `meta[name=theme-color]` follows the theme.
- **Embedded mode** (`?embed=1`):
  - hides `.topbar`, `.hero`, `.connect-top`, and `.connect-footer`; zeroes `html`/`body` margin/padding; full-bleed connect screen; workspace 100% with no margin, border, or radius;
  - embed-specific controls in the sidebar (`#embed-controls`: theme, **Nickname**, **Disconnect**) and a menu button in the chat header;
  - normal mode without parameters keeps the original header, hero, and margins.
- **Dynamic chat background** (`?bg=...`), like a translucent MMORPG window:
  - `bg=image` (static image), `bg=video` (muted looping video, `autoplay`, `playsinline`), `bg=stars`, and `bg=waves` (animated scenes on their own `<canvas>`, with 150 stars or four layers of waves in DevTopia colors); `bg=scene&scene=stars|waves` as an alias; `none`/`off`/`0` turn it off;
  - `bgOpacity` (default 0.65) controls the opacity of the media/scene layer; `chatOpacity` (default 0.55) controls the translucent veil behind messages, header, and composer; both accept 0–1, percentage, or 1–100;
  - text with a strong `text-shadow` and veil with CSS variables (`--chat-surface-rgb`, `--chat-veil-alpha`, `--bg-layer-opacity`) to stay readable at low opacity; the DevTopia theme adjusts the veil color;
  - `bgSrc` accepts only `http(s)` or a same-origin relative path; rejects `//`, `data:`, `blob:`, `javascript:`, `file:`; nothing in the parameter becomes HTML/script; scenes respect `prefers-reduced-motion`;
  - demo assets `assets/bg-demo.png` (1280×720) and `assets/bg-demo.webm` (VP9, 4 s, 960×540, no audio); the video is WebM because Chromium in this environment does not decode H.264.
- **postMessage bridge** (protocol 1, embedded mode only):
  - allowed origin via `parentOrigin` (default: same origin), validation of `event.origin`, `event.source === window.parent`, `data.source === 'host'`, and `type` starting with `ircraft:`; sending always to `PARENT_ORIGIN`, never `*`;
  - `ircraft:host-hello` → `ircraft:ready` handshake (with `version`, `theme`, `capabilities`, and `state`); the iframe also sends an automatic `ready` on startup;
  - commands `ircraft:open-channel`, `ircraft:connect-server` (browser: `wsUrl`; local: `host`/`port`/`tls`), and `ircraft:disconnect`;
  - replies `ircraft:ack`, `ircraft:error` (codes `unsupported-protocol`, `invalid-channel`, `invalid-key`, `not-connected`, `already-connected`, `invalid-nick`, `invalid-ws-url`, `invalid-host`, `invalid-port`, `connect-failed`, `send-failed`, `unknown-command`), and events `ircraft:state` and `ircraft:message` (for each new message, with buffer and state);
  - state without credentials (no password/token; `username`/`realname` do not appear in `state`);
  - complete documentation with a host example in `README.md`; test page `test/embed_host.html`.
- **Build and publication:** `scripts/build-site.mjs` copies the new assets; `docs/` regenerated; site published at https://gcavalcanti00.github.io/ircraft/.
- **Tests:**
  - `test/embed_host.html` + `test/embed_e2e.py` (`npm run test:embed`): local host page with a cross-origin iframe of the site, handshake, `connect-server`, `open-channel`, `disconnect`, new message from a second real client, DevTopia theme, normal mode, stars/image/video/waves backgrounds, opacities, security rejections (`protocol: 99`, invalid channel, unsafe `bgSrc`, wrong `parentOrigin`);
  - `test/check_published.py` now also checks `assets/logo-devtp.svg`, `assets/bg-demo.png`, and `assets/bg-demo.webm` for HTTP 200;
  - `test/integration.test.js`: explicit wait for `topicSetBy` in Alice before the assert (removes a previously observed intermittent race).

### Verified live

- `npm run test:embed -- --site http://127.0.0.1:8123/` (local build): 39 checks and 12 screenshots, no console/page errors — theme, marginless embed, animated stars background, 1280×720 image, WebM video playing (muted, loop, `currentTime` advancing), waves on canvas, opacities reflected in the veil, bridge with a second real client, security rejections, and normal mode intact. Log `test/results/embed-check.log`, report `test/results/embed-report.json`.
- `npm run test:embed` against https://gcavalcanti00.github.io/ircraft/: **passed** (39 checks, 12 screenshots, no console/page errors), including the looping WebM video and receipt of `ircraft:message` from a second real client.
- `npm run test:published`: **passed** against the published URL — page, 14 resources, and the `logo-devtp.svg`, `bg-demo.png`, and `bg-demo.webm` assets with HTTP 200; two real clients on Ergo Testnet (channel, topic, private messages, nick, disconnect).
- Existing tests run again with no regression: `npm test` (15/15), `npm run test:e2e` (Libera TLS), `npm run test:ui -- --no-libera`, and `npm run test:site` (local + Ergo Testnet).

### v2.1 decisions and assumptions

- **Version 2.1**, because these are interface/bridge layers over the same IRC core.
- **Real DevTopia colors** extracted from the prototype CSS; no invented color. The logo gained an SVG variant in the theme palette.
- **`parentOrigin` is the only authorized origin**; on a cross-origin host it is required. Without it, the iframe only talks to its own origin.
- **Bridge without credentials** and with strict origin/source validation; the host must also validate origin, `source`, and window.
- **`bgSrc` restricted to http(s)/same-origin**, with no HTML/script; an external URL depends on the remote server allowing loading.
- **Demo video in WebM (VP9)** due to H.264 limitations in the test Chromium.
- **`bg`/`bgSrc` read on load**; to change the background, reload the iframe with other parameters.
- **Test host page instead of the real DevTopia prototype**: the integration was validated with `test/embed_host.html`, which plays the host role and uses the published IRCraft URL; changing the DevTopia prototype was out of scope.

## v2.0 — 2026-12-27 — Permanent site on GitHub Pages

IRCraft also becomes a **permanent static site** at https://gcavalcanti00.github.io/ircraft/, with the IRC core running in the browser itself and speaking WebSocket (wss). The local Node app keeps working the same way and now shares the same core.

### Delivered

- **WebSocket transport in the browser** (`src/core/ircWebSocketConnection.js`):
  - same contract as `IrcConnection` (events `transport`, `open`, `line`, `raw:in`, `raw:out`, `ping`, `close`, `socket:error`), with PING→PONG, middlewares, 510-byte limit, and timeout;
  - `text.ircv3.net` subprotocol with fallback for legacy servers that refuse the subprotocol;
  - one IRC line per WebSocket frame, without CRLF (IRCv3 WebSocket spec), accepting frames with or without a newline;
  - network/timeout errors become `WS_ERROR` with a friendly message.
- **Core shared between local and site**:
  - `src/core/ircMessage.js` became 100% browser-safe (UTF-8 with `TextEncoder`/`TextDecoder`, no `Buffer`);
  - `src/core/ircSession.js` accepts `wsUrl` and derives host/port/TLS from the URL; the rest of the session, buffers, commands, and events is the same as the local app;
  - `src/browser/browserClient.js` (`BrowserIrcClient`) reuses `EventBus`, `IrcSession`, `CommandRouter`, built-in commands, and `ScriptHost`, swapping only the transport; mIRC-style mods work in both modes;
  - `src/scripts/scriptHost.js` and `src/core/ircConnection.js` updated for v2.0.
- **Interface** (`public/`):
  - detects site mode (`window.IRCRAFT_MODE = 'browser'`) and uses `BrowserIrcClient` directly in the browser, without a Node server;
  - connect screen in site mode with browser presets (Ergo Testnet), a custom `wss://` URL field, and a note explaining that the browser connects directly to the network;
  - in the local app, presets and TCP/TLS fields stay the same; local CSP adjusted to `connect-src 'self' ws: wss:` (needed for site mode served locally and harmless for the app);
  - version 2.0 in the badge, footer, and disconnect reason.
- **Site build** (`scripts/build-site.mjs`): generates `docs/` with `index.html`, CSS, logo, `js/app.js`, `js/site-mode.js`, the core/browser/scripts modules, and `.nojekyll`; converts absolute paths to relative so it works in the GitHub Pages subdirectory and fails if any remain.
- **Publication**: public repository `gcavalcanti00/ircraft`, `main` branch, GitHub Pages serving `/docs` at https://gcavalcanti00.github.io/ircraft/.
- **Tests**:
  - `test/localIrcWsProxy.js`: dependency-free local WebSocket proxy (minimal RFC 6455) forwarding to `localIrcServer.js`, to test the site without relying on public networks;
  - `test/site_e2e.py` (`npm run test:site`): builds + starts the local IRC server + WS proxy + static server for `docs/` and tests in headless Chromium the desktop and mobile flow (`ws://` connection, messages, `/topic`, `/me`, private message, nick, channels, disconnect), then two real clients on Ergo Testnet (`wss://testnet.ergo.chat/webirc`) with members, channel and private messages both ways, topic, nickname change, and disconnect;
  - `test/check_published.py` (`npm run test:published`): checks the published GitHub Pages URL (page, assets without 404, real `wss://` connection in the browser) and saves screenshots;
  - `test/e2e-libera.js`: explicit wait for the topic in Alice's state (fixes an intermittent test race without changing coverage).

### Verified live

- `npm test`: 15 passing; `npm run test:e2e`: passed against `irc.libera.chat:6697` (TLS); `npm run test:ui` (`--no-libera` mode): passed; `npm run test:site`: passed in the local and Ergo Testnet flows.
- On the static site + local WS proxy + Chromium: connection, channel, messages, EcoBot, topic, `/me`, private message, nickname change, channel modal, disconnect, mobile 390×844.
- On the public Ergo Testnet with two Chromium browsers: two disposable nicknames in the same temporary channel, visible members, channel message received and echoed, propagated topic, private messages both ways, nickname change reflected in the other client.
- On the public GitHub Pages URL: page loaded, all assets answered 200, and the real WebSocket connection to Ergo Testnet worked in the browser (see `test/results/published-*.png` and `test/results/published-check.log`).

### WebSocket networks tested in this environment

- **Ergo Testnet** — `wss://testnet.ergo.chat/webirc`: works; it is the preset offered on the site. Test network, no nickname registration; do not use for private conversations.
- **Libera.Chat** — `wss://web.libera.chat/webirc/websocket/` and `/webirc/kiwiirc/` variants: answered 403 (Cloudflare) / close 1006 from this sandbox; not included as a preset.
- **DigitalIRC** — `wss://irc-websocket.digitalirc.org:8433`: timeout/TLS error in this sandbox.
- Other candidates (irc.ergo.chat, tilde.chat, hackint, QuakeNet, Rizon, OFTC): did not respond over WebSocket here.
- The custom `wss://` URL field allows using any other WebSocket gateway that works on the user's network.

### v2.0 decisions and assumptions

- **Public** repository `gcavalcanti00/ircraft` (explicit request), with the complete project and the site in `/docs`; GitHub Pages on `main` branch, `/docs` folder.
- The site is 100% static: no backend, telemetry, or intermediary; the browser connects directly to the IRC server via `wss://` (or `ws://` only when the site itself is opened on local `http://`). On HTTPS, `ws://` is blocked by the browser.
- A single public preset (Ergo Testnet) because it was the only network that actually worked in this environment; Libera.Chat and DigitalIRC were left out of presets to avoid offering a button that fails.
- No own WebSocket gateway server: it would require hosting with a persistent process, outside the scope of a static site on GitHub Pages.
- Local (Node) mode and site mode share the same core; `BrowserIrcClient` has no HTTP/SSE API, but the same command, event, and `ScriptHost` surface.
- `docs/` is generated by `npm run build:site` and committed, because GitHub Pages publishes static files directly from the repository.
- Test screenshots and logs (`test/results/`) are versioned as evidence of real runs; the site does not use them.

## v1.0 — 2026-12-26 — Functional core

First executable version of IRCraft: a real IRC application with its own engine, a local web interface, and an extension contract for scripts/mods in the mIRC sense.

### Delivered

- **IRC engine** (`src/core/`):
  - IRC line parser and formatter (prefix, command, parameters, IRCv3 tags), RFC 1459 nickname comparison, channel detection, safe UTF-8 truncation, and splitting of long messages;
  - TCP and TLS transport with certificate validation, connection timeout, line buffering, automatic PING/PONG, and incoming/outgoing middlewares;
  - session with NICK/USER registration, nickname fallback, status/channel/query buffers, users and prefixes, topic, NAMES, chunked LIST, WHOIS, server numerics, channel and private messages, `/me` actions, join/part/quit/kick/nick/topic/mode events, and disconnect;
  - `EventBus` with connection, buffer, message, channel list, nick, toast, and script error events;
  - `CommandRouter` with argument splitting and built-in commands (`/join`, `/part`, `/msg`, `/query`, `/nick`, `/list`, `/topic`, `/me`, `/whois`, `/quote`, `/clear`, `/close`, `/help`, `/quit`, `/disconnect`).
- **Script layer** (`src/scripts/scriptHost.js`):
  - `registerAlias` for script aliases/commands;
  - `addIncomingHook` and `addOutgoingHook` to see, modify, or drop messages before the session/output;
  - `on`/`once`/`off`/`emit` and error isolation via `script:error`.
- **Web interface** (`public/`):
  - connect screen with presets (Libera.Chat, OFTC, Rizon, local server), toggleable TLS, nick, initial channel, and advanced options;
  - workspace with conversation sidebar, unread counts, server panel, member list, topic, member search;
  - messages grouped by nick and date, pt-BR timestamps, safe links, mentions, actions, join/part/nick/topic/mode events;
  - composer with Enter/Shift+Enter, `/` command palette, and help;
  - server channel modal with search, sorting by users, visual limit of 250, and one-click join;
  - nickname change via modal, leave channel, close query, disconnect;
  - responsive layout with side drawer and member panel on mobile;
  - all third-party output inserted with `textContent` (no `innerHTML` of IRC data).
- **Local server** (`src/server/httpServer.js`, `server.js`):
  - static files, JSON API (`/api/health`, `/api/state`, `/api/commands`, `/api/connect`, `/api/input`, `/api/disconnect`), and SSE (`/api/events`);
  - configurable `PORT`/`HOST`, clean shutdown on SIGINT/SIGTERM, no npm dependencies.
- **Tests and real validation**:
  - 13 unit tests and 2 local integration tests (plain text, local server with EcoBot, HTTP+SSE);
  - real E2E test against `irc.libera.chat:6697` (TLS) with two clients, disposable nicknames, temporary channel, NAMES, topic, channel and private messages both ways, nickname change, LIST with mask, PART, and QUIT;
  - interface E2E test with headless Chromium (Playwright Python): local desktop, mobile 390×844, and a real TLS flow on Libera, with screenshots in `test/results/`;
  - local test server with optional bot and bot registration as a valid nick (allows `/msg EcoBot`).
- **Documentation**: `README.md` with architecture, commands, extension points, decisions/assumptions, and scope; this changelog/roadmap.

### Fixed during validation

- The channel modal did not update the list because the modal type was not registered as `channels`; fixed in the frontend and covered by the UI test.
- The local test server did not register EcoBot in the nick map, so private messages to the bot returned `401`; fixed to allow `/msg EcoBot` in tests.
- The HTTP/SSE integration test got stuck on server close due to open connections; `t.after` now closes connections and waits for shutdown.

## Roadmap — next steps

### v1.1 — Loadable scripts and appearance

- A script loader from files (e.g. `scripts/*.js` or a custom format) using the existing `ScriptHost`.
- Persistent aliases, configurable text/event triggers, and automatic replies.
- A script/mod management screen (enable, disable, view errors) and a simple editor.
- Themes/appearance through the interface using the already exposed CSS variables; fonts, density, and per-nick colors.

### v1.2 — Session and protocol

- SASL (PLAIN/EXTERNAL), NickServ/Identify, and account option.
- Multiple connections/networks in the same installation, with tabs or windows per server.
- Automatic reconnection with backoff and channel restoration.
- IRCv3 negotiation (CAP, extended messages, echo/ack, timestamps) and better UTF-8/legacy support.
- Persistent local history and conversation export.

### v1.3 — Community and features

- Channel operator actions through the interface (kick, ban, mode, removal, privileged topics).
- DCC/file transfer and direct upload in channels that allow it.
- Native notifications, sounds, and configurable highlighted mentions.
- Authentication on the local HTTP server and an option to listen only on `127.0.0.1` by default.
- Tests with additional servers (OFTC, Rizon, networks with services) and more browsers.

### Planned mod — consent gate (not built yet)

The first IRCraft mod in the mIRC sense: a channel bot agent that only talks to people the owner knows, after that person asks for permission, the bot asks the owner, and the owner authorizes the agent to talk to that person. Until then the bot stays silent to that person. Design: `mods/consent-gate.md`, with sketch `mods/consent-gate-sketch.png`. It builds on `ScriptHost` aliases, incoming/outgoing hooks, and events; running it needs a small mod registry/loader in the core (or in `server.js`/`browserClient.js`).

### Planned mod — Profile Head (not built yet)

A dynamic chat background mode: a slowly rotating 3D head drawn as colored ASCII art on a canvas, recolored from the public profile photo of the person speaking (or the last sender). The photo does not come from IRC; it comes from the owner's manually curated local contacts directory across platforms (for example the owner's own Telegram profile picture, the cyborg avatar, Joshua's Bonfires Telegram group photo, and Peter's public X avatar), sampled into a palette and cached locally, with a neutral grey wireframe fallback when no photo exists. Design: `mods/profile-head.md`, with sketch `mods/profile-head-sketch.png`.
