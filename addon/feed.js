// Extract only bounded RSS <item> or Atom <entry> blocks. This is deliberately
// not a general XML parser: it never resolves entities, DTDs or external
// resources. It skips comments and CDATA while looking for tags and bounds
// scanning/individual entries.
const MAX_FEED_BYTES = 6_000_000;
const MAX_ITEM_BYTES = 128_000;
const MAX_TAG_BYTES = 8_192;
const MAX_ITEMS = 1000;
const localName = name => String(name || '').split(':').pop().toLowerCase();

export function feedItems(xml, { allowFeed = false } = {}) {
  if (typeof xml !== 'string' || Buffer.byteLength(xml) > MAX_FEED_BYTES) throw new SyntaxError('Feed demasiado grande o inválido');
  const items = [];
  let cursor = 0, root = '', entryTag = '', closed = false, itemStart = -1, contentStart = -1;
  while (cursor < xml.length) {
    const start = xml.indexOf('<', cursor);
    if (start < 0) break;
    if (xml.startsWith('<!--', start)) {
      const end = xml.indexOf('-->', start + 4);
      if (end < 0) throw new SyntaxError('Comentario XML incompleto');
      cursor = end + 3; continue;
    }
    if (xml.startsWith('<![CDATA[', start)) {
      const end = xml.indexOf(']]>', start + 9);
      if (end < 0) throw new SyntaxError('CDATA incompleto');
      cursor = end + 3; continue;
    }
    if (xml.startsWith('<?', start)) {
      const end = xml.indexOf('?>', start + 2);
      if (end < 0) throw new SyntaxError('Instrucción XML incompleta');
      cursor = end + 2; continue;
    }
    if (xml.startsWith('<!', start)) throw new SyntaxError('Declaración XML no permitida');
    let end = start + 1, quote = '';
    for (; end < xml.length && end - start <= MAX_TAG_BYTES; end++) {
      const char = xml[end];
      if (quote) { if (char === quote) quote = ''; }
      else if (char === '"' || char === "'") quote = char;
      else if (char === '>') break;
      else if (char === '<') throw new SyntaxError('Etiqueta XML inválida');
    }
    if (end >= xml.length || end - start > MAX_TAG_BYTES) throw new SyntaxError('Etiqueta XML incompleta o demasiado larga');
    const tag = xml.slice(start + 1, end);
    const match = tag.match(/^\s*(\/?)\s*([A-Za-z_][\w.:-]*)(?=\s|\/|$)/);
    if (!match) throw new SyntaxError('Etiqueta XML inválida');
    const closing = Boolean(match[1]);
    const name = localName(match[2]);
    const selfClosing = /\/\s*$/.test(tag);
    if (!root) {
      if (closing || selfClosing || (name !== 'rss' && !(allowFeed && name === 'feed'))) throw new SyntaxError('Raíz RSS/Atom inválida');
      root = name;
      // Un feed Atom real usa <entry>; uno RSS usa <item>. Aceptar <feed> y
      // extraer solo <item> convertía cualquier Atom válido en un vacío falso.
      entryTag = name === 'feed' ? 'entry' : 'item';
    } else if (name === entryTag) {
      if (!closing && !selfClosing) {
        if (itemStart !== -1) throw new SyntaxError('Entrada XML anidada');
        itemStart = start; contentStart = end + 1;
      } else if (closing) {
        if (itemStart === -1 || start - contentStart > MAX_ITEM_BYTES || Buffer.byteLength(xml.slice(contentStart, start)) > MAX_ITEM_BYTES) throw new SyntaxError('Entrada XML inválida');
        if (items.length < MAX_ITEMS) items.push(xml.slice(contentStart, start));
        itemStart = -1; contentStart = -1;
      }
    } else if (closing && name === root) {
      if (itemStart !== -1) throw new SyntaxError('Entrada XML incompleta');
      closed = true; break;
    }
    if (itemStart !== -1 && end - contentStart > MAX_ITEM_BYTES) throw new SyntaxError('Entrada XML demasiado grande');
    cursor = end + 1;
  }
  if (!root || !closed || itemStart !== -1) throw new SyntaxError('Feed XML incompleto');
  return items;
}
