// Protocolo IRC: análise e formatação de linhas (RFC 1459 / RFC 2812 + tags IRCv3).
// Camada pura, sem sockets e sem estado — usada pelo motor e pelos testes.

const TAG_UNESCAPE = {
  ':': ';',
  s: ' ',
  '\\': '\\',
  r: '\r',
  n: '\n',
};

function unescapeTagValue(value) {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '\\' && i + 1 < value.length) {
      const next = value[i + 1];
      if (Object.prototype.hasOwnProperty.call(TAG_UNESCAPE, next)) {
        out += TAG_UNESCAPE[next];
        i += 1;
      } else {
        // Barra invertida antes de caractere desconhecido é descartada (IRCv3).
        i += 1;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function escapeTagValue(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\:')
    .replace(/ /g, '\\s')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

/**
 * Analisa uma linha IRC.
 * @returns {{tags: Record<string,string>, prefix: string, command: string, params: string[], raw: string}}
 */
export function parseIrcLine(input) {
  const raw = String(input ?? '').replace(/[\r\n]+$/g, '');
  let rest = raw;
  const tags = {};

  if (rest.startsWith('@')) {
    const space = rest.indexOf(' ');
    const tagPart = space === -1 ? rest.slice(1) : rest.slice(1, space);
    for (const item of tagPart.split(';')) {
      if (!item) continue;
      const eq = item.indexOf('=');
      if (eq === -1) tags[item] = '';
      else tags[item.slice(0, eq)] = unescapeTagValue(item.slice(eq + 1));
    }
    rest = space === -1 ? '' : rest.slice(space + 1).trimStart();
  }

  let prefix = '';
  if (rest.startsWith(':')) {
    const space = rest.indexOf(' ');
    if (space === -1) {
      prefix = rest.slice(1);
      rest = '';
    } else {
      prefix = rest.slice(1, space);
      rest = rest.slice(space + 1).trimStart();
    }
  }

  let trailing = null;
  let middle = rest;
  const trailingMarker = rest.indexOf(' :');
  if (rest.startsWith(':')) {
    trailing = rest.slice(1);
    middle = '';
  } else if (trailingMarker !== -1) {
    trailing = rest.slice(trailingMarker + 2);
    middle = rest.slice(0, trailingMarker);
  }

  const tokens = middle.split(' ').filter(Boolean);
  const command = (tokens.shift() || '').toUpperCase();
  const params = tokens;
  if (trailing !== null) params.push(trailing);

  return { tags, prefix, command, params, raw };
}

/** Monta uma linha IRC (sem CRLF). */
export function formatIrcLine({ tags, prefix, command, params = [] }) {
  let line = '';
  if (tags && Object.keys(tags).length > 0) {
    const tagText = Object.entries(tags)
      .map(([k, v]) => (v === true ? k : `${k}=${escapeTagValue(v)}`))
      .join(';');
    line += `@${tagText} `;
  }
  if (prefix) line += `:${prefix} `;
  line += String(command || '').toUpperCase();
  for (let i = 0; i < params.length; i += 1) {
    const param = String(params[i] ?? '');
    const isLast = i === params.length - 1;
    if (param === '') {
      line += ' :';
    } else if (isLast && (param.startsWith(':') || param.includes(' ') || param.includes('\t'))) {
      line += ` :${param}`;
    } else {
      line += ` ${param}`;
    }
  }
  return line;
}

/** Separa prefixo em nick, usuário e host. Um prefixo de servidor vira {nick: servidor, user:'', host:''}. */
export function parsePrefix(prefix) {
  const value = String(prefix || '');
  const bang = value.indexOf('!');
  const at = value.indexOf('@');
  if (bang === -1) {
    return { nick: value, user: '', host: '' };
  }
  const nick = value.slice(0, bang);
  const user = at > bang ? value.slice(bang + 1, at) : value.slice(bang + 1);
  const host = at > bang ? value.slice(at + 1) : '';
  return { nick, user, host };
}

/** Mapeia maiúsculas/minúsculas segundo RFC 1459 ([]\^ viram {}|~). */
export function ircLower(value) {
  return String(value ?? '').replace(/[A-Z[\]\\^]/g, (ch) => {
    if (ch >= 'A' && ch <= 'Z') return ch.toLowerCase();
    return { '[': '{', ']': '}', '\\': '|', '^': '~' }[ch];
  });
}

export function ircEquals(a, b) {
  return ircLower(a) === ircLower(b);
}

export function isChannelName(name, chantypes = '#&') {
  if (!name) return false;
  return chantypes.includes(String(name)[0]);
}

// TextEncoder/TextDecoder existem no Node moderno e em todos os navegadores,
// então o mesmo núcleo roda no servidor local e no site estático.
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8');

export function utf8ByteLength(value) {
  return utf8Encoder.encode(String(value ?? '')).length;
}

export function decodeUtf8(bytes) {
  return utf8Decoder.decode(bytes);
}

/** Corta uma string em UTF-8 sem quebrar caracteres multibyte. */
export function truncateUtf8(value, maxBytes) {
  const str = String(value ?? '');
  if (utf8ByteLength(str) <= maxBytes) return str;
  let bytes = 0;
  let out = '';
  for (const ch of str) {
    const size = utf8ByteLength(ch);
    if (bytes + size > maxBytes) break;
    out += ch;
    bytes += size;
  }
  return out;
}

/**
 * Divide um texto em pedaços que cabem numa linha IRC, respeitando UTF-8,
 * quebras de linha e, quando possível, espaços entre palavras.
 */
export function splitMessage(text, maxBytes = 400) {
  const chunks = [];
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n');
  for (const rawLine of normalized.split('\n')) {
    let line = rawLine.replace(/\t/g, ' ').trimEnd();
    if (line.trim() === '') continue;
    while (utf8ByteLength(line) > maxBytes) {
      let bytes = 0;
      let index = 0;
      let lastSpace = -1;
      for (const ch of line) {
        const size = utf8ByteLength(ch);
        if (bytes + size > maxBytes) break;
        bytes += size;
        index += ch.length;
        if (ch === ' ') lastSpace = index;
      }
      // Só quebra na palavra se isso não desperdiçar mais da metade do espaço.
      const cut = lastSpace > Math.floor(index * 0.5) ? lastSpace : index;
      chunks.push(line.slice(0, cut).trimEnd());
      line = line.slice(cut).trimStart();
    }
    if (line.length > 0) chunks.push(line);
  }
  return chunks;
}
