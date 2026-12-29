# Consent Gate — IRCraft mod design

Status: planned, not built. This is the first IRCraft mod in the mIRC sense: a script on top of the application's core, not a separate bot binary.

![Consent Gate hand-drawn flow](./consent-gate-sketch.png)

## The idea

A bot agent sits in an IRC channel and answers only people the owner knows. It does not decide who is trustworthy on its own. A person asks to talk; the bot asks the owner; only the owner can allow, deny, or revoke that person. Until the owner answers, the bot stays silent to the person (apart from one short holding reply while pending). This keeps the agent useful in a public channel without letting strangers pull it into conversations.

## States per person

The gate keeps one record per person, keyed by a stable identity rather than a bare nickname:

| State | Meaning | Bot behavior |
| --- | --- | --- |
| `unknown` | Never asked, or not in the list. | Silent to the person. No reply, no notice, no reaction. |
| `pending` | The person knocked and the owner has not decided yet. | One holding reply: “I'll check with the owner.” No further replies while pending. |
| `approved` | Owner allowed this person. | Bot may chat normally with them in the channel or in private. |
| `denied` | Owner refused. | Silent to the person again. A later knock is ignored unless the owner clears the denial. |
| `revoked` | Was approved, then the owner revoked it. | Silent again; the record keeps the history and timestamp. |

Each record stores: display name, last known `nick!user@host`, optional IRCv3 `account` tag, state, requested-at, decided-at, decided-by, and note. Matching by nick alone is weak because anyone can change nick; the mod should match the full hostmask when available and require an `account` match when the network supports it. If the hostmask changes, the record becomes `pending` again and the owner is asked before talking resumes.

## How a person knocks

Two equivalent paths:

- Private message to the bot: `/msg <botNick> hello` or any first private message.
- In a channel where the bot is present: a mention of the bot nick, or the explicit command `/gate ask` sent to the bot.

The first contact from an `unknown` person moves the record to `pending` and triggers one owner notification. Repeated knocks while `pending` do not spam the owner; they only update “last seen”. A person already `approved` just talks normally.

## How the owner is asked

The bot sends a private message to the owner's configured nick (and only to the owner's verified hostmask/account):

```text
[gate] Permission request
who: alice (alice!u@host, account alice_acc)
where: #ircraft
when: 2026-12-29 18:40 UTC
reply: /gate allow alice | /gate deny alice | /gate list
```

If the owner is offline or does not answer, the request stays `pending`; the bot keeps staying silent to the person. An optional reminder can be sent once after a configurable delay, not repeatedly.

## How the owner answers

Owner-only aliases registered through `ScriptHost.registerAlias`:

| Command | Effect |
| --- | --- |
| `/gate allow <nick>` | Sets `approved`, records time and owner hostmask, tells the person the bot may now talk to them. |
| `/gate deny <nick>` | Sets `denied`, keeps the bot silent to that person. |
| `/gate revoke <nick>` | Moves an `approved` person to `revoked`; the bot stops answering them immediately. |
| `/gate list` | Shows all records with state, nick, hostmask/account, and timestamps. |
| `/gate pending` | Shows only pending requests with who/when. |
| `/gate note <nick> <text>` | Optional owner note (e.g. “met at Bonfires”). |

Authorization rule: only the owner's nick **and** matching owner hostmask (and account, when present) may run `/gate ...`. A message from someone using the owner's nick but a different hostmask is ignored and logged. Commands from any other buffer are refused with a local notice to the owner only.

## What the bot says

- To an `unknown` person: nothing. No notice, no private message, no “I don't know you”.
- To a `pending` person: one short line, `I'll check with the owner.`, then silence until a decision.
- To an `approved` person: normal replies from the agent persona.
- To a `denied` or `revoked` person: silence again.
- To the owner: the request DM, decision confirmations, and `/gate list` output.

The bot must never quote the owner's private messages, reveal the contact list, or mention that other people are approved.

## Mapping to the existing extension points

- **`client.scriptHost.registerAlias('gate', handler, meta)`** registers `/gate allow|deny|revoke|list|pending|note` in the same router as built-in commands, so it appears in the `/` palette and `/help` automatically.
- **`client.scriptHost.addIncomingHook(fn)`** sees every parsed `PRIVMSG` and `NOTICE` before the session. For a private message or channel mention addressed to the bot, it reads the prefix (`nick!user@host`), optional IRCv3 `account` tag, target, and text, consults the gate state, and returns `null` to drop messages the bot must not answer. For `/gate ...` commands from the owner it lets the command through to the router (or handles it directly).
- **`client.scriptHost.addOutgoingHook(fn)`** is a second safety net: it blocks any `PRIVMSG` from the bot to a person who is not `approved`, except the single holding reply to `pending`.
- **`client.scriptHost.on('message', ...)` / `on('nick', ...)`** track the last sender and update a person's hostmask when they change nick; `on('connection', ...)` resets presence when the bot reconnects.
- **`session.sendMessage(target, text)`** or raw `PRIVMSG` sends the owner DM and the holding reply.
- **`session.addLocalNotice(bufferId, text, kind)`** reports owner-only confirmations without posting them to the channel.

## What the core still needs to actually run it

The `ScriptHost` contract is already enough for the logic, but there is no loader or mod registry yet. To run Consent Gate for real:

1. **Mod registry/loader** — a place that loads `mods/consent-gate.js`, calls `install(client, config)` at startup in both local and site modes, and reports errors through `script:error`.
2. **Owner identity configuration** — owner nick plus expected hostmask/account, and the bot nick, kept in a small config file (local app) or a URL/embedded config (static site). Never hard-coded in the mod.
3. **Persistent store** — a JSON file for the gate records (local Node app). On the static site there is no server-side file, so either keep state in `localStorage` for a personal browser session or add an optional small storage endpoint later.
4. **A timer primitive** for the single optional reminder (the core has no scheduler exposed to scripts yet).
5. **A way to know the bot's own nick and account tags** reliably in hooks (the session exposes nick; account tags are parsed but not yet surfaced as a dedicated field).

With those five pieces, the mod is a single file under `mods/` plus a few lines in `server.js` or the browser bootstrap.
