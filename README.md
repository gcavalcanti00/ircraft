# IRCraft v2.1

A real IRC client with its own engine, a web interface, and **two modes** that share the same core:

- **Permanent site:** https://gcavalcanti00.github.io/ircraft/ — repository https://github.com/gcavalcanti00/ircraft. The IRC core runs in the browser itself and speaks WebSocket (`wss://`) directly to the IRC network; it does not depend on the sandbox or on `npm start`.
- **Local app (Node.js):** the v1.0 server still works and now also uses version 2.1 of the core.

The architecture separates the IRC protocol, the transport (TCP/TLS in Node, WebSocket in the browser), the session, events/messages, commands, and the interface. Scripts and mods in the mIRC sense (aliases, commands, triggers, events, and appearance) work in both modes. The full version history is in [CHANGELOG.md](./CHANGELOG.md).

**v2.1** adds only interface layers, without changing the IRC logic: the **DevTopia** theme with the prototype's real colors, an **embedded mode** for iframes (no header and no margins), a **dynamic chat background** (image, looping video, or animated canvas scene), and a documented **postMessage bridge** so a host page can open a channel, connect to a server, and receive new messages.

## What's new in v2.1

- **DevTopia theme:** dark navy palette with violet and aqua extracted from the `gcavalcanti00/devtopia-prototype` prototype (not invented). Selectable on the connect screen, in the workspace sidebar, and via `?theme=devtopia`.
- **Embedded mode:** `?embed=1` hides the connect screen header, hero, and footer, removes margins and outer borders, and makes the workspace fill 100% of the iframe. Normal mode without parameters stays intact.
- **Dynamic chat background:** `?bg=image|video|stars|waves` places a scene behind the message panel, like a translucent MMORPG window. Scene opacity (`bgOpacity`) and the veil behind messages (`chatOpacity`) are adjustable via URL, keeping text readable even at low opacity.
- **postMessage bridge:** the host page talks to the iframe through origin-validated messages: it announces itself with `ircraft:host-hello`, receives `ircraft:ready`, sends `ircraft:open-channel`, `ircraft:connect-server`, and `ircraft:disconnect`, and receives `ircraft:state`, `ircraft:ack`, `ircraft:error`, and `ircraft:message` for each new message. No credentials are exposed.
- **Test host page:** `test/embed_host.html` shows IRCraft in an iframe and logs bridge events; `npm run test:embed` serves that page and verifies everything in headless Chromium.

## What works

- Real IRC connection over **WebSocket** (`wss://` on the site; `ws://` only on a local `http://` page) and, in the local app, over **TLS** (6697) or **plain text** (6667), with certificate validation.
- Nickname registration (NICK/USER), nickname fallback, and automatic join to an optional initial channel.
- Joining and leaving channels (`/join`, `/part`, button, and interface form).
- Channel and private messages (both ways), including `/me`.
- Channel topic (display and change via `/topic`), member list with operator/voice prefixes and search.
- Public server channel list in a modal, with search, user counts, and one-click join.
- Nickname change (`/nick` or the nickname button), updating members and private chats.
- Explicit disconnect (`/quit`, `/disconnect`, or button), with a reason.
- Automatic PING/PONG, error handling, and server messages in the **Server panel**.
- Responsive web interface (desktop and mobile), with dark mode, selectable DevTopia theme, in-memory history, unread counts, and notifications.
- Command palette (`/`) with available commands and help (`/help`).
- Embedded iframe mode, dynamic chat background, and postMessage bridge (v2.1).
- Unit tests, local integration tests, Libera E2E, local UI E2E, site E2E (local WebSocket proxy + real Ergo Testnet), and embed/theme/background/bridge E2E.

## Two modes, one core

| | Site (GitHub Pages) | Local app (Node.js) |
| --- | --- | --- |
| Where it lives | https://gcavalcanti00.github.io/ircraft/ | `http://localhost:3000` |
| Who runs the IRC engine | the browser (`BrowserIrcClient`) | the Node process (`IrcClient`) |
| Transport | `IrcWebSocketConnection` (`wss://`/`ws://`) | `IrcConnection` (TCP or TLS) |
| Interface | `public/` with `window.IRCRAFT_MODE = 'browser'` | `public/` with HTTP/SSE |
| Server needed | none (static files in `docs/`) | `node server.js` |
| Connection presets | Ergo Testnet + custom `wss://` URL | Libera.Chat, OFTC, Rizon, local server |
| Core, commands, buffers, events, `ScriptHost` | the same files in `src/core/` and `src/scripts/` | the same files in `src/core/` and `src/scripts/` |

The flow on the site is **interface → `BrowserIrcClient` → `IrcSession` → `CommandRouter`/`IrcWebSocketConnection` → IRC server**, with `EventBus` events reaching the interface directly (no SSE). In the local app, the same core sits behind the HTTP/SSE server. No interface component talks IRC directly.

## How to use the site

1. Open https://gcavalcanti00.github.io/ircraft/.
2. Choose the **Ergo Testnet** network (it already fills in `wss://testnet.ergo.chat/webirc`) or enter another `wss://` URL in the **WebSocket URL** field.
3. Enter a nickname (and, if you want, an initial channel `#channel`) and click **Connect**.
4. Use the interface normally: channels, messages, private chats, topic, members, `/nick`, channel list, disconnect.

> **Ergo Testnet is a public test network:** it does not register nicknames and is not suitable for private conversations. Anyone can use the same nicks. For real networks, use a `wss://` URL from a WebSocket gateway that works on your network.

### WebSocket networks tested in this environment

| Network | URL tested | Result |
| --- | --- | --- |
| **Ergo Testnet** | `wss://testnet.ergo.chat/webirc` | **Works** — it is the site preset. |
| Libera.Chat | `wss://web.libera.chat/webirc/websocket/`, `/webirc/kiwiirc/` | 403 (Cloudflare) / close 1006 from this sandbox. |
| DigitalIRC | `wss://irc-websocket.digitalirc.org:8433` | Timeout / TLS error in this sandbox. |
| irc.ergo.chat, tilde.chat, hackint, QuakeNet, Rizon, OFTC | several | Did not respond over WebSocket here. |

That is why the site offers only Ergo Testnet as a preset and a field for a custom URL — instead of buttons that fail. Libera.Chat's WebSocket gateway is the same one its official webchat uses; the block observed was network/Cloudflare in this environment, not IRCraft.

## How to run the local app

Requirements: **Node.js 20 or newer** (tested on Node 24). There are no npm dependencies to install.

```bash
cd /workspace/ircraft
npm start
```

Equivalents:

```bash
./start.sh
# or
PORT=3000 HOST=0.0.0.0 node server.js
```

Open **http://localhost:3000**. The port can be changed with `PORT=3001 npm start`.

On the local app's connect screen, choose a known network (Libera.Chat, OFTC, Rizon) or fill in server and port. Leave **Secure connection (TLS)** checked for 6697; uncheck it only for plain-text servers such as the local test server.

## How to use the interface

1. On the start screen, choose a network or fill in the connection fields. On the site, the field is **WebSocket URL**; in the local app, **server/port/TLS**.
2. Enter a nickname and, if you want, an initial channel (`#channel`). Click **Connect**.
3. In the workspace, the sidebar lists the Server panel and channels/conversations. Use **List channels** to see the server's public list, or the `# join a channel` field to join another channel.
4. Type in the composer and press **Enter** to send; **Shift+Enter** inserts a newline. Private messages can be opened with `/query nickname` or sent directly with `/msg nickname text`.
5. The nickname chip at the top opens nickname change. **Leave channel** and **Disconnect** are in the header and at the top of the window. On mobile, the menu button opens the chats drawer.
6. The **Server panel** shows welcome messages, MOTD, errors, and server notices. Topic and members are in the channel side panel (people icon on mobile).

### Built-in commands

Type `/` in the composer to open the palette; `/help` shows the list; `/help command` shows help for one command.

| Command | What it does |
| --- | --- |
| `/join #channel [key]` | Joins one or more channels (separate with commas). |
| `/part [#channel] [reason]` | Leaves the current channel (or the given channel). |
| `/msg target text` | Sends a private message or a channel message. |
| `/query nickname` | Opens a private conversation without sending a message. |
| `/nick new_nickname` | Changes the nickname. |
| `/list [mask]` | Lists the server's public channels (optionally by mask). |
| `/topic [#channel] [new topic]` | Shows or sets the channel topic. |
| `/me action` | Sends an action (shown as `* nickname action`). |
| `/whois nickname` | Looks up a user's information on the server. |
| `/quote <line>` | Sends a raw IRC line (use `//text` to send a message starting with `/`). |
| `/clear` | Clears the current conversation's messages on your screen only. |
| `/close` | Closes a private conversation window. |
| `/help [command]` | Shows the command list or help for one command. |
| `/quit [reason]` / `/disconnect [reason]` | Disconnects from the server and ends the session. |

## DevTopia theme

The **DevTopia** theme uses the colors and style extracted from the real CSS of the `gcavalcanti00/devtopia-prototype` prototype (https://gcavalcanti00.github.io/devtopia-prototype/), not an invented palette:

- background `radial-gradient(ellipse at 45% -10%, #173752 0, transparent 48%)` over `linear-gradient(160deg, #091522, #050b12 80%)`, Inter font;
- ink `#edf4ff`, muted text `#a9bad0`, borders `#354b62`, panel `#101e2d`, violet `#c793ff`, aqua `#72eee5`, shadow `#02070dcc`;
- top bar `#0d1b2aeb` with 13px radius, workspace `#09131f` with 18px radius and shadow `0 20px 55px #0007`, primary buttons in a violet/aqua gradient, chips and cards with the same radii and borders as the prototype;
- the IRCraft logo switches to the `assets/logo-devtp.svg` variant (same brand, DevTopia palette) while the theme is active.

How to enable it:

- **Interface:** **Theme** selector on the connect screen (top right) and in the workspace sidebar, with options `IRCraft` and `DevTopia`. The choice is stored in `localStorage` (`ircraft.theme.v1`).
- **URL:** `?theme=devtopia` enables the theme; `?theme=default` (aliases `aircraft`, `padrao`, `padrão`) returns to the default. The URL parameter takes priority over the saved value.
- Changing the selector updates the URL with `history.replaceState` (`theme=devtopia` is written; in the default theme it is removed). In embedded mode, the current theme is also sent in the `theme` field of `ircraft:ready` and `ircraft:state`.

## URL parameters

All parameters are read when the page loads and affect only the interface layer; none changes the IRC core. Without parameters, behavior is that of v2.0.

| Parameter | Accepted values | Default | What it does |
| --- | --- | --- | --- |
| `embed` | `1`, `true`, `yes`, `sim`, `on` (any other value or absence = off) | off | Enables embedded mode without header and margins and turns on the postMessage bridge. |
| `theme` | `devtopia`; `default` (aliases `aircraft`, `padrao`, `padrão`); unknown value is ignored | value saved in `localStorage` or `default` | Chooses the visual theme. `?theme` wins over the saved value. |
| `parentOrigin` | valid `http://` or `https://` origin (reduced to `scheme://host[:port]`) | `window.location.origin` | Origin of the host page allowed to talk to the iframe. On a cross-origin host, provide the host origin; an invalid value falls back to the iframe's own origin. |
| `bg` | `image`, `video`, `stars`, `waves`; `scene` (uses `scene=stars` or `scene=waves`); `none`, `off`, `0` turn it off | off | Type of dynamic chat background. |
| `scene` | `stars` (default) or `waves` | `stars` | Scene used when `bg=scene`. |
| `bgSrc` | absolute `http://`/`https://` URL or relative path on the site itself (e.g. `./assets/bg-demo.png`) | — | Background image or video when `bg=image` or `bg=video`. Required for those two types. |
| `bgOpacity` | number from `0` to `1`, percentage (`70%`), or `1`–`100` (becomes a fraction); out of range is clamped to `0`–`1` | `0.65` | Opacity of the image/video/scene layer behind the chat. |
| `chatOpacity` | same format as `bgOpacity` | `0.55` | Opacity of the translucent veil behind messages, chat header, and composer; controls readability. |

Example of an embedded iframe with theme, background video, and opacities:

```text
https://gcavalcanti00.github.io/ircraft/?embed=1&theme=devtopia&bg=video&bgSrc=./assets/bg-demo.webm&bgOpacity=0.7&chatOpacity=0.45&parentOrigin=https://gcavalcanti00.github.io
```

`bgSrc` security rules:

- accepts only `http://`, `https://`, or a relative path that resolves to the **same origin** as the page; `//host/...`, `data:`, `blob:`, `javascript:`, `file:`, and relative paths to another origin are rejected;
- if `bgSrc` is missing or rejected, the background is ignored and the interface continues normally (the console logs a warning);
- the parameter never becomes HTML or script: the interface creates `img`, `video`, or `canvas` with `document.createElement` and sets only `src`;
- external `http(s)` URLs depend on the remote server allowing direct image/video loading (server hotlink/CORS); for something guaranteed, use a file from the site itself in `assets/`.

## Embedded mode

With `?embed=1` (and optionally `parentOrigin=...`), IRCraft is designed to fill an iframe as a subwindow:

- `html[data-embed="1"]` hides the top bar (`.topbar`), the hero and footer of the connect screen (`.hero`, `.connect-top`, `.connect-footer`);
- `html`/`body` get zero margin and padding; the connect screen becomes a full-bleed card filling the iframe;
- the workspace fills 100% of height and width, with no outer margin, border, or radius on panels; the sidebar, member panel, and chat sit flush against the iframe edges;
- the sidebar gains `#embed-controls` (another theme selector, **Nickname** button, and **Disconnect** button); the menu button `#embed-btn-sidebar` stays in the chat header;
- normal mode (without `embed`) keeps the header, hero, margins, and all original controls.

The embed works both on the published site and in the local app (`http://localhost:3000/?embed=1`).

## Dynamic chat background

The background is a `#chat-backdrop` layer behind the message panel, like the translucent chat window of an MMORPG over a scene that keeps running:

- `bg=image` with `bgSrc` → static `<img>` covering the panel (`object-fit: cover`);
- `bg=video` with `bgSrc` → `<video>` in a loop, **muted** (`muted`/`defaultMuted`), `autoplay`, `playsinline`, `preload=auto`; `play()` is called and an autoplay rejection is ignored without breaking the interface;
- `bg=stars` or `bg=waves` (or `bg=scene&scene=...`) → animated scene on its own `<canvas>`: a sky with 150 drifting, twinkling stars (`stars`) or four layers of sine waves in DevTopia colors (`waves`). The canvas respects `prefers-reduced-motion: reduce` (draws a still frame) and resizes with `ResizeObserver`, with DPR capped at 2.

Readability and opacities:

- `bgOpacity` becomes the CSS variable `--bg-layer-opacity`, applied directly to `#chat-backdrop`;
- `chatOpacity` becomes `--chat-veil-alpha`; with `html.has-bg`, `.messages` receives `rgba(var(--chat-surface-rgb), var(--chat-veil-alpha))`, and the chat header and composer receive the same veil slightly more closed (`alpha * 0.92` and `alpha * 0.85`);
- message text, events, topic, and composer footer get a strong `text-shadow` to stay readable even with low `chatOpacity`;
- the theme defines `--chat-surface-rgb`: `11, 16, 23` in the default theme and `9, 19, 31` in DevTopia.

Without `bg` (or with `bg=none`/`off`/`0`), `#chat-backdrop` stays hidden and the normal look does not change. The demo files `assets/bg-demo.png` (1280×720) and `assets/bg-demo.webm` (VP9, 4 s, 960×540, no audio) are used in tests; the video is WebM because Chromium in this environment does not decode H.264, and WebM is supported by modern browsers.

## postMessage bridge (host page ↔ IRCraft)

The bridge exists only when `embed=1` and the page is inside an iframe (`window.parent !== window`). In normal mode no `message` listener is installed. The protocol is **1**.

### Origin and format rules

- The iframe accepts only messages whose `event.origin` is exactly `PARENT_ORIGIN` and whose `event.source` is `window.parent`. `PARENT_ORIGIN` is the value of `parentOrigin` (reduced to an origin) or, if absent/invalid, the iframe's own origin.
- The host must pass `parentOrigin=<its origin>` in the iframe URL when it is on another origin. Example: a host at `https://gcavalcanti00.github.io` and an iframe at `https://gcavalcanti00.github.io/ircraft/` are already the same origin; a host at `http://localhost:8000` needs `parentOrigin=http://localhost:8000`.
- The iframe sends messages only to `PARENT_ORIGIN` (`parent.postMessage(payload, PARENT_ORIGIN)`), never with `targetOrigin: '*'`.
- Envelope from host to iframe: `{ source: 'host', protocol?: 1, type: 'ircraft:...', id?: string|number, ...data }`.
- Envelope from iframe to host: `{ source: 'ircraft', protocol: 1, type: 'ircraft:...', ...data }`.
- The iframe validates `data` as a non-array object, `data.source === 'host'`, and `type` as a string starting with `ircraft:`; `protocol` is optional, but if present it must be `1` (otherwise it replies `ircraft:error` with code `unsupported-protocol`).
- The host must validate, on its side, `event.origin === siteOrigin`, `event.source === iframe.contentWindow`, and `data.source === 'ircraft'`. No credentials (password, token, cookie) are sent or exposed: the state does not include `username`/`realname`, and the connection is always initiated by the iframe's own browser.

### Handshake

1. On startup, the iframe sends `ircraft:ready` once to `PARENT_ORIGIN` (via `requestAnimationFrame`).
2. When loading the iframe, the host sends `ircraft:host-hello`:

```json
{ "source": "host", "protocol": 1, "type": "ircraft:host-hello", "name": "DevTopia" }
```

3. The iframe replies with `ircraft:ready`:

```json
{
  "source": "ircraft",
  "type": "ircraft:ready",
  "protocol": 1,
  "version": "2.1.0",
  "embedded": true,
  "theme": "devtopia",
  "capabilities": ["open-channel", "connect-server", "disconnect"],
  "state": {
    "connected": false,
    "status": "disconnected",
    "nick": null,
    "network": null,
    "host": null,
    "port": null,
    "tls": false,
    "theme": "devtopia",
    "embedded": true,
    "background": { "type": "video", "opacity": 0.7, "chatOpacity": 0.45 },
    "activeBuffer": null
  }
}
```

If the first `hello` arrives before the iframe listener exists, the host should repeat it after a few hundredths of a second (the test page repeats after 900 ms while `ready` has not arrived).

### State (`state`)

The same object appears in `ready`, `state`, `ack`, and `message`:

| Field | Type | Description |
| --- | --- | --- |
| `connected` | boolean | `true` when status is `connected`. |
| `status` | string | `disconnected`, `connecting`, `registering`, or `connected`. |
| `nick` | string \| null | Current nickname (or desired nickname while connecting). |
| `network` | string \| null | Network reported by the server (e.g. `ErgoTestnet`). |
| `host`, `port`, `tls` | string/number/boolean \| null | Server and transport derived from `wsUrl` or the local form. |
| `theme` | string | `default` or `devtopia`. |
| `embedded` | boolean | `true` in embedded mode. |
| `background` | object \| null | `{ type, opacity, chatOpacity }` or `null` if there is no background. |
| `activeBuffer` | object \| null | `{ id, name, type, joined }` of the active buffer, or `null`. |

### Commands from host to iframe

**`ircraft:open-channel`** — opens/joins a channel and makes it active.

```json
{ "source": "host", "protocol": 1, "type": "ircraft:open-channel", "id": "open-1", "channel": "#ircraft", "key": "optional" }
```

- Requires IRCraft to be connected (`not-connected` if not).
- `channel` accepts `#`, `&`, `+`, or `!` followed by 1–49 characters without spaces or commas; without a prefix, the iframe adds `#`.
- `key` is optional, without spaces/commas, up to 64 characters.
- If the channel already exists and is `joined`, the iframe just activates the buffer and replies `ack`. Otherwise it sends `/join channel [key]` and replies `ack` immediately; join completion arrives later as `ircraft:state` with `activeBuffer.joined: true`.
- Possible errors: `not-connected`, `invalid-channel`, `invalid-key`, `send-failed`.

**`ircraft:connect-server`** — connects to a server and, if desired, joins a channel right away.

On the site/browser:

```json
{ "source": "host", "protocol": 1, "type": "ircraft:connect-server", "id": "connect-1", "wsUrl": "wss://testnet.ergo.chat/webirc", "nick": "myNick", "channel": "#ircraft" }
```

In the local app (Node):

```json
{ "source": "host", "protocol": 1, "type": "ircraft:connect-server", "id": "connect-1", "host": "irc.libera.chat", "port": 6697, "tls": true, "nick": "myNick", "channel": "#ircraft" }
```

- Requires `disconnected` state (`already-connected` otherwise).
- `nick` is required: up to 30 characters, no spaces or `, * ? ! @ : # &`.
- `channel` is optional and goes through the same channel validation.
- `username` and `realname` are optional (used only for the connection; they do not appear in `state`).
- On the site, `wsUrl` is required and must be `wss://` (or `ws://` when the page itself is on local `http://`). In the local app, `host` is required, `port` defaults to 6697, and `tls` defaults to `true`.
- The iframe fills the form with the data, starts the connection, and replies `ack` immediately with `status: "connecting"`; progress arrives via `ircraft:state` (`connecting` → `registering` → `connected`) and server/MOTD messages via `ircraft:message`.
- Possible errors: `already-connected`, `invalid-nick`, `invalid-channel`, `invalid-ws-url`, `invalid-host`, `invalid-port`, `connect-failed`.

**`ircraft:disconnect`** — disconnects and returns to the connect screen.

```json
{ "source": "host", "protocol": 1, "type": "ircraft:disconnect", "id": "disconnect-1" }
```

Replies `ack` with `state.status: "disconnected"`, or error `not-connected` if already disconnected.

### Replies and events from iframe to host

**`ircraft:ack`** — command accepted:

```json
{ "source": "ircraft", "type": "ircraft:ack", "protocol": 1, "id": "open-1", "action": "ircraft:open-channel", "ok": true, "state": { } }
```

**`ircraft:error`** — command rejected (same valid origin/source):

```json
{ "source": "ircraft", "type": "ircraft:error", "protocol": 1, "id": "open-1", "action": "ircraft:open-channel", "ok": false, "error": { "code": "invalid-channel", "message": "Invalid channel name..." }, "state": { } }
```

Codes: `unsupported-protocol`, `invalid-channel`, `invalid-key`, `not-connected`, `already-connected`, `invalid-nick`, `invalid-ws-url`, `invalid-host`, `invalid-port`, `connect-failed`, `send-failed`, `unknown-command`.

**`ircraft:state`** — changes to connection, nickname, active buffer, theme, or background:

```json
{ "source": "ircraft", "type": "ircraft:state", "protocol": 1, "state": { } }
```

**`ircraft:message`** — a new message in any buffer (channel, private, server panel, MOTD, join/part/nick/topic, etc.):

```json
{
  "source": "ircraft",
  "type": "ircraft:message",
  "protocol": 1,
  "bufferId": "#ircraft",
  "buffer": { "id": "#ircraft", "name": "#ircraft", "type": "channel", "joined": true },
  "message": { "id": "m-123", "nick": "alice", "text": "hello", "kind": "chat", "self": false, "ts": "2026-12-27T18:30:00.000Z", "target": "#ircraft" },
  "state": { }
}
```

`message.kind` follows the `EventBus` types: `chat`, `action`, `notice`, `system`, `error`, `motd`, `join`, `part`, `quit`, `kick`, `nick`, `topic`, `mode`. `self` indicates a message sent by the user themselves. Texts are always plain strings (no HTML).

### Example host page

```html
<!doctype html>
<meta charset="utf-8">
<title>IRCraft test host</title>
<iframe id="ircraft" style="width:100%;height:640px;border:0"></iframe>
<pre id="log"></pre>
<script>
  const SITE = 'https://gcavalcanti00.github.io';
  const frame = document.getElementById('ircraft');
  const log = (x) => document.getElementById('log').append(JSON.stringify(x) + '\n');
  frame.src = SITE + '/ircraft/?embed=1&theme=devtopia&bg=stars&parentOrigin='
    + encodeURIComponent(location.origin);

  window.addEventListener('message', (event) => {
    if (event.origin !== SITE) return;                  // site origin
    if (event.source !== frame.contentWindow) return;    // only our iframe
    const data = event.data;
    if (!data || data.source !== 'ircraft') return;      // only messages from IRCraft
    if (data.type === 'ircraft:ready') {
      log({ ready: data.version, state: data.state });
      // Example: connect to Ergo Testnet and join a channel.
      frame.contentWindow.postMessage({
        source: 'host', protocol: 1, type: 'ircraft:connect-server',
        id: 'c1', wsUrl: 'wss://testnet.ergo.chat/webirc', nick: 'hostTest', channel: '#ircraft'
      }, SITE);
      frame.contentWindow.postMessage({
        source: 'host', protocol: 1, type: 'ircraft:open-channel',
        id: 'o1', channel: '#ircraft'
      }, SITE);
    } else if (data.type === 'ircraft:message') {
      log({ channel: data.bufferId, from: data.message.nick, text: data.message.text });
    } else if (data.type === 'ircraft:error') {
      log({ error: data.error });
    }
  });

  frame.addEventListener('load', () => {
    frame.contentWindow.postMessage({ source: 'host', protocol: 1, type: 'ircraft:host-hello', name: 'HostTest' }, SITE);
  });
</script>
```

For a host on another origin, add `parentOrigin=<host origin>` to the iframe URL; without it the iframe only accepts its own origin and does not reply to the host. The real test page is `test/embed_host.html` and serves as a complete example, with a visual log of events.

## Tests

```bash
npm test                # 13 unit tests + 2 integration tests (local IRC server, no internet)
npm run test:e2e        # real against irc.libera.chat:6697 (TLS) — needs internet
npm run test:ui         # local UI E2E with headless Chromium (Playwright Python)
npm run build:site      # rebuilds docs/ from public/ + src/
npm run test:site       # site E2E: build + local WS proxy + real Ergo Testnet
npm run test:embed      # E2E for theme, embed, dynamic background, and postMessage bridge
npm run test:published  # verifies the published GitHub Pages URL + screenshots
```

- `npm test` uses only Node and a local test IRC server (`test/localIrcServer.js`), with no external dependencies.
- `npm run test:e2e` uses disposable nicknames and a temporary channel `#ircraft-selftest-...`, and exits with PART/QUIT. The log is at `test/results/e2e-libera-tls.log`.
- `npm run test:ui` starts the local server with EcoBot and the app on free ports, tests desktop and mobile, and at the end runs a real TLS flow on Libera. It requires Python with Playwright and Chromium at `/usr/bin/chromium`; use `python3 test/ui_e2e.py --no-libera` to skip the public part. Screenshots and log go to `test/results/`.
- `npm run test:site` builds `docs/`, starts the local IRC server + `test/localIrcWsProxy.js` + a static server for `docs/`, tests the site in Chromium (desktop and mobile), and then opens two real browsers on Ergo Testnet. Screenshots in `test/results/site-*.png`, log in `test/results/site-e2e.log`. Use `python3 test/site_e2e.py --no-public` to run only the local part.
- `npm run test:embed` serves `test/embed_host.html` from a local server and loads IRCraft in a cross-origin iframe with `embed=1&parentOrigin=<host origin>`; checks the `hello`/`ready` handshake, `connect-server`, `open-channel`, `disconnect`, receipt of `ircraft:message` sent by a second real client, the DevTopia theme, normal mode, background options (stars, image, looping video, waves), opacities, and security rejections (wrong protocol, invalid channel, unsafe `bgSrc`, different `parentOrigin`). Use `python3 test/embed_e2e.py --site URL` to point at another address; by default it tests the published URL. Log in `test/results/embed-check.log`, report in `test/results/embed-report.json`, screenshots `test/results/embed-*.png`.
- `npm run test:published` opens https://gcavalcanti00.github.io/ircraft/ in Chromium, checks that the page and all assets load without 404 and runs a real `wss://` connection on Ergo Testnet. Screenshots in `test/results/published-*.png`, log in `test/results/published-check.log`.

### Local test IRC server and WebSocket proxy

Useful for testing the local app and the site without internet. `localIrcServer.js` includes the EcoBot bot, which replies `pong` to “ping” and `received: ...` to everything else:

```bash
# local app
node test/localIrcServer.js --port 6667
PORT=3000 node server.js
# on the connect screen use "Local server" or 127.0.0.1:6667 with TLS unchecked

# static site with local WebSocket
node test/localIrcServer.js --port 6667
node test/localIrcWsProxy.js --port 8080 --irc-host 127.0.0.1 --irc-port 6667
python3 -m http.server 4173 -d docs
# open http://localhost:4173/ and use ws://127.0.0.1:8080/
```

`test/localIrcWsProxy.js` implements the minimum of RFC 6455 (handshake, text frames, ping/pong, and close) without dependencies and accepts the `text.ircv3.net` subprotocol.

## Architecture

| Layer | Files | Responsibility |
| --- | --- | --- |
| IRC protocol | `src/core/ircMessage.js` | IRC line parser/formatter (prefix, command, parameters, IRCv3 tags), RFC 1459 nickname comparison, channel detection, UTF-8 byte truncation, and splitting of long messages. Uses `TextEncoder`/`TextDecoder` and runs in Node and the browser. |
| Local transport | `src/core/ircConnection.js` | Opens a TCP or TLS socket, validates the certificate, handles timeouts, line buffering, automatic PING→PONG, byte-limited writes, and incoming/outgoing middlewares. Emits `transport`, `open`, `close`, `line`, `raw:in`, `raw:out`, `ping`, `socket:error`. |
| Site transport | `src/core/ircWebSocketConnection.js` | Same contract as the local transport, over `WebSocket`: requests the `text.ircv3.net` subprotocol (with fallback if the server refuses), sends one IRC line per frame without CRLF, accepts frames with or without newline, PING→PONG, middlewares, 510-byte limit, and timeout. Errors become `WS_ERROR`. |
| Session and state | `src/core/ircSession.js` | Registration (NICK/USER), nickname fallback, buffers (status, channels, queries), users and prefixes, topic, NAMES, chunked LIST, WHOIS, server numerics, channel/private messages, join/part/nick/topic/mode events, disconnect. Accepts `host/port/tls` or `wsUrl`. |
| Events | `src/core/eventBus.js` | Synchronous bus with `on`, `once`, `off`, `onAny`, and listener error isolation. |
| Commands | `src/core/commandRouter.js`, `src/core/builtinCommands.js` | Parses input (`/command args` or text), splits with quotes, resolves aliases, and registers built-in commands with description/usage. |
| Local facade | `src/core/ircClient.js`, `src/core/index.js` | Combines TCP/TLS transport, session, router, and `ScriptHost`; it is the object the HTTP server uses. |
| Site facade | `src/browser/browserClient.js` | `BrowserIrcClient`: same surface as `IrcClient` (connect, executeInput, disconnect, snapshot, events, scriptHost, commands), swapping only the transport to WebSocket. |
| Scripts/mods | `src/scripts/scriptHost.js` | Extension contract: aliases, incoming/outgoing hooks, events, and description of registered scripts. Used by both modes. |
| Local server | `src/server/httpServer.js`, `server.js` | Static HTTP for the interface, JSON API (`/api/health`, `/api/state`, `/api/commands`, `/api/connect`, `/api/input`, `/api/disconnect`), and SSE (`/api/events`). CSP with `connect-src 'self' ws: wss:`. |
| Interface | `public/index.html`, `public/styles.css`, `public/js/app.js` | Connect screen, workspace, buffers, grouped messages, composer, palette, channel/nick modals, members, toasts, mobile drawers. All third-party text enters through `textContent` (no `innerHTML` with IRC data). Detects site mode via `window.IRCRAFT_MODE`. v2.1 adds the DevTopia theme, embedded mode, dynamic background, and postMessage bridge — only visual/bridge layers, without touching the core. |
| Site build | `scripts/build-site.mjs` | Copies `public/` and the needed modules into `docs/` (including `assets/logo-devtp.svg`, `assets/bg-demo.png`, and `assets/bg-demo.webm`), injects `js/site-mode.js`, rewrites absolute paths to relative, creates `.nojekyll`, and fails if any absolute path remains. |
| Tests | `test/unit.test.js`, `test/integration.test.js`, `test/localIrcServer.js`, `test/localIrcWsProxy.js`, `test/e2e-libera.js`, `test/ui_e2e.py`, `test/site_e2e.py`, `test/embed_host.html`, `test/embed_e2e.py`, `test/check_published.py` | Unit tests, local integration, Libera E2E, local UI E2E, site E2E, embed/theme/background/bridge E2E, and published URL verification. |

### WebSocket transport details

- The IRCv3 WebSocket spec requires **one IRC line per frame, without CRLF**. `IrcWebSocketConnection` does that and also accepts frames with `\n`/`\r\n` from legacy servers.
- The client requests the `text.ircv3.net` subprotocol; if the server refuses the handshake because of it, it tries again without the subprotocol.
- `ws://` is accepted only when the page itself is on `http://` (local tests). On HTTPS, the browser requires `wss://`, and the interface warns before trying.
- WebSocket is the site's only network connection: there is no intermediary server, API, telemetry, or remote storage.

### `EventBus` events

Session events used by the interface and available to scripts:

- `connection`: `{ status: 'connecting' | 'registering' | 'connected' | 'disconnected', host, port, tls, wsUrl?, nick, desiredNick, username, realname, serverName, network, serverVersion, connectedAt, lastDisconnect, reason?, error?, intentional? }`
- `buffer`: `{ buffer }` — buffer created or updated (including topic and members).
- `message`: `{ bufferId, message }` — new message; `message.kind` can be `chat`, `action`, `notice`, `system`, `error`, `motd`, `join`, `part`, `quit`, `kick`, `nick`, `topic`, `mode`.
- `buffer:remove`: `{ id, reason, name }`
- `buffer:rename`: `{ oldId, newId, buffer }`
- `buffer:activate`: `{ id }`
- `buffer:clear`: `{ id }`
- `channelList`: `{ phase: 'start' | 'chunk' | 'end', mask?, items?, total?, complete?, truncated?, error? }`
- `toast`: `{ level, text, ts }`
- `nick`: `{ oldNick, newNick, self }`
- `script:error`: `{ stage: 'incoming' | 'outgoing', error }`

Transport events: `transport`, `open`, `close`, `line`, `raw:in`, `raw:out`, `ping`, `socket:error`.

## Extension points (mIRC-style scripts/mods)

v2.0 **does not load script files** and has no language of its own. The programmatic contract already wired into the core serves both modes, so the next script layer is only a loader/interpreter on top of it:

1. **Aliases and commands** — `client.scriptHost.registerAlias(name, handler, meta)` registers in the same router as built-in commands; it can replace a command with the same name. The handler receives `{ session, bufferId, command, args, argv, raw }` and can be synchronous or asynchronous. The command automatically appears in the `/` palette and in `/help`.
2. **Incoming hooks** — `addIncomingHook(fn)` receives the parsed object `{ tags, prefix, command, params, raw }` before the session. Returning `null`/`false` drops the line; returning another object replaces the message.
3. **Outgoing hooks** — `addOutgoingHook(fn)` receives `{ command, params }` before it becomes an IRC line. Returning `null`/`false` cancels sending; returning another object changes the command/parameters.
4. **Events** — `client.scriptHost.on(event, handler)` (or `client.bus.on`) listens to any event in the list above. Errors in hooks become `script:error` and do not drop the connection.
5. **Appearance** — the interface uses CSS variables in `:root` (`--bg`, `--panel`, `--copper`, `--text`, `--sidebar-w`, `--members-w`, `--radius`, `--font-sans`, etc.) and stable classes; there is not yet a theme/appearance API loaded by script.

Minimal mod example, registered before starting the local server (on the site, the same `install(client)` can be called with `BrowserIrcClient`):

```js
// my-mod.js
export function install(client) {
  // /hello [name] — greets in the current channel
  client.scriptHost.registerAlias('hello', ({ session, bufferId, args }) => {
    const buffer = session.buffers.get(bufferId);
    if (!buffer || buffer.type !== 'channel') {
      session.addLocalNotice(bufferId, 'Use /hello inside a channel.', 'system');
      return true;
    }
    session.sendMessage(buffer.name, `Hello, ${args.trim() || 'everyone'}!`);
    return true;
  }, { description: 'Greets in the current channel', usage: '[name]' });

  // Incoming hook: filter example before the session
  client.scriptHost.addIncomingHook((msg) => {
    if (msg.command === 'NOTICE' && /^\[pubmsg\]/.test(msg.params[1] || '')) return null;
    return msg;
  });

  // React to core events
  client.scriptHost.on('message', ({ bufferId, message }) => {
    if (message.kind === 'chat' && message.self) {
      // spot for script triggers (e.g. counters, automatic replies)
    }
  });
}
```

```js
// in server.js, after creating the client and before server.listen(...)
import { install } from './my-mod.js';
install(client);
```

`ScriptHost` is already used by `IrcClient` itself (`this.scriptHost.attach()`), so there is no need to call `attach()` again. The natural next step is a loader that reads script files and calls this same API.

### Local app HTTP/SSE API

- `GET /api/health` — `{ ok, name, version }`.
- `GET /api/state` — current snapshot (connection, buffers with messages, channel list).
- `GET /api/commands` — registered commands (name, description, usage, source).
- `GET /api/events` — SSE stream with `hello` (snapshot) and session events.
- `POST /api/connect` — `{ host, port, tls, nick, channel?, username?, realname? }`.
- `POST /api/input` — `{ bufferId, text }` (text or `/command`).
- `POST /api/disconnect` — `{ reason? }`.

## Build and publish the site

The published site is the repository's `docs/` folder, served by GitHub Pages from the `main` branch, path `/docs`. `docs/` is generated and committed.

```bash
npm run build:site
git add docs
git commit -m "site: regenerate build"
git push origin main
```

The build copies `public/index.html`, `public/styles.css`, `public/js/app.js`, the assets `public/assets/logo.svg`, `public/assets/logo-devtp.svg`, `public/assets/bg-demo.png`, and `public/assets/bg-demo.webm`, creates `docs/js/site-mode.js` (`window.IRCRAFT_MODE = 'browser'` and the module's relative path), copies `src/browser/browserClient.js` and the modules from `src/core/` and `src/scripts/` used in the browser, adds `.nojekyll`, and converts any `href="/..."`/`src="/..."` to relative. If any absolute path remains, the build fails.

To publish to another repository or domain, run the build and point GitHub Pages at `docs/`; paths are relative to the subdirectory, so it works at `user.github.io/any-name/`.

## Decisions and explicit assumptions

### v2.1

- **Version 2.1, not 3.0.** Theme, embed, background, and bridge are interface/bridge layers; the IRC core, `ScriptHost`, and mod contract did not change. The minor number reflects that.
- **DevTopia colors extracted from the real prototype.** Palette, gradients, radii, shadows, and borders came from the CSS of `gcavalcanti00/devtopia-prototype`; no theme color was invented. The logo gained an SVG variant in the same palette without changing the brand.
- **Theme persisted and overridden by URL.** The selector writes `ircraft.theme.v1` to `localStorage`; `?theme=` has priority on load and the selector updates the URL with `history.replaceState` so the state is reproducible.
- **`parentOrigin` is the only authorized origin.** Without it, the default is the iframe's own origin. On a cross-origin host, the host origin is required; with a different origin the iframe sends neither `ready` nor events (tested). The iframe never uses `postMessage(..., '*')`.
- **Bridge without credentials.** No command accepts a password/token; `username`/`realname` are optional and do not appear in the state; the state exposes only connection, theme, background, and active buffer.
- **`bgSrc` restricted.** Only `http(s)` or same-origin relative; `data:`, `blob:`, `javascript:`, `file:`, and `//` are rejected. The parameter is never interpreted as HTML/script.
- **Demo video in WebM (VP9).** The Chromium used in tests does not decode H.264; WebM plays in Chromium and is supported by modern browsers. The `bgSrc` parameter accepts any URL/file supported by the browser.
- **`bgOpacity` and `chatOpacity` are distinct opacities.** `bgOpacity` controls the media/scene layer; `chatOpacity` controls the veil behind messages. The defaults (`0.65`/`0.55`) and limits `0`–`1` were chosen to keep readability without an extra parameter.
- **Canvas scenes respect `prefers-reduced-motion`.** With the preference active, `stars`/`waves` draw a static frame instead of animating.
- **`bg`/`bgSrc` read only on load.** Changing URL parameters after loading does not recreate the background; reload the iframe to apply other values.

### v2.0

- **Public repository `gcavalcanti00/ircraft`.** Explicit user request; it contains the complete project and the site in `/docs`. GitHub Pages: `main` branch, `/docs` folder.
- **100% static site, no intermediary.** The browser connects directly to IRC via `wss://`; there is no backend, own gateway, API, or telemetry. An own WebSocket gateway would require hosting with a persistent process, outside the scope of GitHub Pages.
- **Only Ergo Testnet as a preset.** It was the only network that actually worked in this environment. Libera.Chat and DigitalIRC were tested and did not respond; they were left out to avoid offering a button that fails. The `wss://` URL field covers other networks.
- **One core.** `BrowserIrcClient` reuses `EventBus`, `IrcSession`, `CommandRouter`, commands, and `ScriptHost`; only the transport changes. Mods written against that API work in both modes.
- **`ws://` only on an `http://` page.** On HTTPS the browser blocks insecure WebSocket; the site requires `wss://`.
- **`docs/` versioned.** GitHub Pages publishes static files directly from the repository; the build is reproducible with `npm run build:site`.
- **Test screenshots and logs in `test/results/`.** They stay in the repository as evidence of real runs; the site does not use them.

### v1.0 (kept in the local app)

- **One active IRC connection per process.** The HTTP server and interface share the same `IrcClient`; different tabs see the same session. On the site, each tab has its own connection (state lives in the tab).
- **Strict TLS in the local app.** Certificate validation is mandatory (`rejectUnauthorized: true`), with no “ignore certificate” option. TLS on 6697 is the default; plain text is an explicit choice on the connect screen.
- **No login or registration.** The app does only NICK/USER. There is no SASL, NickServ/Identify, account, or network password. If the requested nickname is in use, the core tries an automatic variation and reports it in the panel.
- **UTF-8.** Lines and messages use UTF-8; long messages are automatically split into parts within the IRC byte limit. There is no support for legacy encodings (e.g. Latin-1).
- **In-memory history.** Each buffer keeps up to 800 messages; nothing is written to disk. Form settings and active buffer are stored in browser `localStorage`/`sessionStorage`. Closing or reloading loses history.
- **Channel list.** The backend accepts up to 50,000 channels; the interface shows the 250 with the most users and offers search. `/list mask` allows filtering on the server. The modal limits rendering so the screen does not freeze.
- **Local HTTP without authentication.** The API and SSE have no login; the app is made for personal/local use. If exposing it to the internet, put it behind a proxy with authentication and TLS.
- **Scripts are not files yet.** The `ScriptHost` contract is ready and used by the core, but there is no loader, language, editor, or mod installation through the interface. Appearance is done by editing CSS variables; there is no theme screen yet.
- **No automatic reconnection.** Drops return to the connect screen with the reason; reconnecting is manual. There is no persistence of open channels between sessions.
- **One web interface.** There is no native app or multiple server windows; on mobile the same interface is responsive.

## What is pending or out of scope

- An own WebSocket gateway to offer Libera.Chat and other networks that block WebSocket in the browser (needs hosting with a persistent process).
- Browser presets beyond Ergo Testnet, tested on real networks.
- A script loader from files, a language, an editor, and a mod management screen (`ScriptHost` already exists).
- SASL, NickServ/services, multiple simultaneous networks/servers, and automatic reconnection.
- DCC/file transfer, encryption beyond TLS, and IRCv3 negotiation (the parser reads tags, but the client does not send `CAP`).
- Persistent history, file logs, conversation export, and backup.
- Operator actions (kick/ban/mode) through the interface and channel permission management.
- Native system notifications, file upload, sounds/themes, and a native mobile app.
- Authentication on the local HTTP server.
- Tests in browsers beyond headless Chromium (Firefox/Safari) and on physical phones.
- A visual theme editor, more themes beyond IRCraft/DevTopia, and script-loaded themes.
- A dynamic background configurable through the interface (currently only via URL) and more scenes beyond `stars`/`waves`.
- Additional bridge commands (list channels, send message, switch buffer) beyond `open-channel`, `connect-server`, and `disconnect`.
- Testing the embed inside the real DevTopia prototype; the integration was validated with the test host page `test/embed_host.html`, which reproduces the host role.

## Folder structure

```
/workspace/ircraft
├── server.js                 # HTTP entry point of the local app (PORT/HOST)
├── start.sh                  # shortcut to start with environment variables
├── package.json              # npm scripts; no external dependencies
├── README.md
├── CHANGELOG.md
├── scripts/
│   └── build-site.mjs        # builds docs/ (static site)
├── docs/                     # site published on GitHub Pages (generated, versioned)
├── mods/                     # planned mods in the mIRC sense (design docs and sketches)
├── src/
│   ├── core/                 # IRC engine: protocol, TCP/TLS and WebSocket transports, session, events, commands
│   ├── browser/              # BrowserIrcClient (site facade)
│   ├── scripts/              # ScriptHost (mods/scripts contract)
│   └── server/               # HTTP, JSON API, SSE, and static files
├── public/                   # web interface (HTML, CSS, JS, SVG logo, and background assets)
│   └── assets/               # logo.svg, logo-devtp.svg, bg-demo.png, bg-demo.webm
└── test/
    ├── unit.test.js
    ├── integration.test.js
    ├── localIrcServer.js
    ├── localIrcWsProxy.js
    ├── e2e-libera.js
    ├── ui_e2e.py
    ├── site_e2e.py
    ├── embed_host.html       # test host page (iframe + postMessage bridge)
    ├── embed_e2e.py          # theme/embed/background/bridge E2E
    ├── check_published.py
    └── results/              # screenshots and logs of real runs
```

## Verified results in this version

- `npm test`: **15 tests passing** (13 unit + 2 local integration), 0 failures.
- `npm run test:e2e`: **passed** against `irc.libera.chat:6697` with TLS, two clients, disposable nicknames, and a temporary channel: registration, NAMES, topic, channel and private messages both ways, nickname change, LIST with mask, PART, and QUIT. Log: `test/results/e2e-libera-tls.log`.
- `npm run test:ui` (run with `--no-libera`): **passed** with headless Chromium on the local app: connect screen, local plain-text connection with EcoBot, messages, `/topic`, `/me`, channel modal, nickname change, private message, disconnect, mobile layout 390×844. Log: `test/results/ui-e2e.log`; screenshots in `test/results/ui-*.png`.
- `npm run test:site`: **passed** with headless Chromium: static site served from `docs/` with local WebSocket proxy (desktop and mobile 390×844), and then two browsers on the public Ergo Testnet with members, channel and private messages both ways, topic, nickname change, and disconnect. Log: `test/results/site-e2e.log`; screenshots in `test/results/site-*.png`.
- `npm run test:embed` against the published URL: **passed** with 39 checks and 12 screenshots, with no console/page errors: `host-hello`/`ready` handshake v2.1.0, DevTopia theme, marginless embed, animated `stars` background, `image` 1280×720, looping WebM `video` (muted, `autoplay`, `playsinline`, `currentTime` advancing), `waves` on canvas, opacities reflected in the veil, `connect-server`/`open-channel`/`disconnect`, `ircraft:message` from a second real client, security rejections, and normal mode intact. Log: `test/results/embed-check.log`; report: `test/results/embed-report.json`; screenshots: `test/results/embed-*.png`.
- `npm run test:published`: **passed** against https://gcavalcanti00.github.io/ircraft/ — page, 14 resources, and the three v2.1 assets with HTTP 200, no errors; two real clients over `wss://` on Ergo Testnet (channel, topic, private messages, nick, disconnect). Log: `test/results/published-check.log`; screenshots: `test/results/published-*.png`.
- **Not verified:** networks that block WebSocket in this environment (Libera.Chat, DigitalIRC), SASL/identification, IRCv3 `CAP`, DCC, multiple simultaneous connections in the local app, HTTP authentication, Firefox/Safari, physical phones, and the embed inside the real DevTopia prototype (the test host `test/embed_host.html` was used).
