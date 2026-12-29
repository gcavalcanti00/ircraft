# Profile Head — IRCraft mod design

Status: planned, not built. A background mod for IRCraft's dynamic chat background: a slowly rotating 3D head drawn as colored ASCII art on a canvas, recolored from the public profile photo of the person speaking (or the last sender).

![Profile Head hand-drawn sketch](./profile-head-sketch.png)

## The idea

IRC does not have profile photos, so the picture does not come from IRC. It comes from the owner's own contact directories across the platforms he uses. The head is a visual companion to the conversation: when someone speaks, the ASCII head turns slowly and takes on a palette sampled from that person's public avatar. People the owner has no photo for get a neutral grey wireframe head instead of blocking the chat.

## Local contacts directory (owner-curated)

A small local file, `contacts/directory.json`, maintained by the owner. It maps a name to a source platform and a photo source, plus a local cache:

```json
{
  "version": 1,
  "contacts": [
    {
      "name": "G.C. (me)",
      "nicks": ["gc", "gcavalcanti"],
      "platform": "Telegram",
      "source": "telegram-profile-picture",
      "note": "owner's own Telegram profile picture — the cyborg avatar",
      "cache": "contacts/cache/gc.png"
    },
    {
      "name": "Joshua",
      "nicks": ["joshua", "josh"],
      "platform": "Bonfires Telegram group",
      "source": "telegram-group-profile-photo",
      "note": "group profile photo, public to members",
      "cache": "contacts/cache/joshua.png"
    },
    {
      "name": "Peter",
      "nicks": ["peter"],
      "platform": "X",
      "source": "https://example.com/public-avatar.jpg",
      "note": "public X avatar URL",
      "cache": "contacts/cache/peter.png"
    }
  ]
}
```

Rules:

- The directory is **manual**: the owner adds a person, chooses the platform, and points at a public photo URL or a local image file. No scraping, no guessing, no address-book import.
- Each entry has a cached copy under `contacts/cache/` so the background does not depend on a remote server at runtime. A failed fetch keeps the previous cache; if there is no cache, the fallback head is used.
- The owner's own entry uses his Telegram profile picture, the cyborg avatar, as its source. It is only recorded as an example here; the image is not fetched by this design.
- Nick matching is case-insensitive; if a nick maps to several people, the owner can add an exact `nick!user@host` to disambiguate.

## From photo to palette

1. Load the cached image locally (PNG/JPEG/WebP) and crop to the largest face-like square: center crop by default, with an optional per-contact crop box if the owner wants to fine-tune.
2. Reduce to a small palette of 5–7 colors by quantization (median cut or k-means on a downscaled sample). Keep one very light and one very dark color so the ASCII glyphs stay readable on the dark chat background.
3. Sort the palette by luminance and keep the average luminance of the face area.
4. Optionally boost saturation slightly so the palette reads on a dark canvas.

The palette is computed once per cached photo and stored next to it (e.g. `contacts/cache/gc.palette.json`), so changing messages never re-decodes the image.

## The ASCII head

- A 3D head mesh (a low-poly skull with jaw, brow, nose, and neck) is rendered on a `<canvas>` behind the message panel, reusing the existing `#chat-backdrop` layer from the v2.1 dynamic background.
- The mesh is sampled onto a character grid: each sample becomes one ASCII glyph (`.`, `:`, `-`, `=`, `+`, `*`, `#`, `@`), chosen by surface normal and depth so the head reads as a solid volume.
- The glyph color comes from the contact palette: light regions use the lightest colors, midtones the middle colors, and shadowed regions the darkest. A slow rotation (one turn every ~25–40 seconds) makes the head read as a 3D object rather than a flat sticker.
- Rotation is independent of chat scrolling and of message animation; it respects `prefers-reduced-motion` (static head with the same colors).
- When a new message arrives, the mod looks up the sender (or the last sender when the buffer changes) and switches the palette with a short cross-fade (about 400 ms) instead of a hard cut.

## Who drives the recoloring

- Channel buffer: the nick of the latest message from someone other than the owner; if the owner is the last speaker, keep the previous palette or use the owner's own entry.
- Private query: the other person's nick.
- Server panel / MOTD / system messages: keep the last known palette.
- A small optional caption in the corner can show the matched contact name, or stay hidden for a cleaner look.

## Fallback

- No contact entry or no photo: a neutral grey/blue wireframe ASCII head with the same geometry and rotation. It never shows an error in the chat.
- Fetch failure: keep the last cached palette if present; otherwise fall back to grey and cache the failure so it is not retried on every message.
- Image decode failure or unsupported format: same neutral fallback, with a console warning only.

## Mapping to the existing extension points

- **`client.scriptHost.on('message', ...)`** supplies the last sender and buffer; `on('buffer:activate', ...)` handles buffer switches; `on('connection', ...)` resets the caption when disconnected.
- **A UI background hook**: the v2.1 `#chat-backdrop` already supports image, video, and canvas scenes. Profile Head is a new canvas scene type, ideally `?bg=head`, implemented by a script-provided renderer.
- **CSS variables** `--bg-layer-opacity`, `--chat-surface-rgb`, and `--chat-veil-alpha` keep the ASCII head readable under the chat veil; the mod should draw with those values in mind.

## What the core still needs to actually run it

1. **Mod registry/loader** (shared with Consent Gate) that loads `mods/profile-head.js` and passes a config object.
2. **A background renderer extension point** — a way for a mod to register a custom canvas scene for `#chat-backdrop` (the built-in `stars`/`waves` scenes are currently hard-wired in `public/js/app.js`).
3. **A contacts store** — the local Node app can read `contacts/directory.json` and `contacts/cache/` directly; the static GitHub Pages site has no filesystem, so the directory and cached thumbnails need to be bundled as a small JSON with data URLs or served from the same site.
4. **An image-to-palette utility** — a small browser-safe module (canvas `getImageData` + quantization) that both modes can share.
5. **A nick-to-contact resolver** — case-insensitive nick lookup plus optional `nick!user@host` matching, using the same identity fields the session already parses.

With those pieces, Profile Head is a self-contained mod: one script file, one contacts directory, and cached thumbnails.
