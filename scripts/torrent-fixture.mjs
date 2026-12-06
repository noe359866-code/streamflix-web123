// Utilidad solo para pruebas/mocks: construye archivos .torrent bencodeados válidos (v1).
export function bencode(value) {
  if (typeof value === 'number') return Buffer.from(`i${Math.trunc(value)}e`, 'latin1');
  if (typeof value === 'string' || Buffer.isBuffer(value)) {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
    return Buffer.concat([Buffer.from(`${bytes.length}:`, 'latin1'), bytes]);
  }
  if (Array.isArray(value)) return Buffer.concat([Buffer.from('l', 'latin1'), ...value.map(bencode), Buffer.from('e', 'latin1')]);
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort((a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8')));
    const parts = [Buffer.from('d', 'latin1')];
    for (const key of keys) parts.push(bencode(key), bencode(value[key]));
    parts.push(Buffer.from('e', 'latin1'));
    return Buffer.concat(parts);
  }
  throw new Error('Tipo no soportado en bencode');
}

export function makeTorrent({ name, length, files, announce = 'udp://tracker.opentrackr.org:1337/announce', pieceLength = 262144 }) {
  const totalLength = length ?? (files || []).reduce((sum, f) => sum + f.length, 0);
  const pieces = Buffer.alloc(Math.max(1, Math.ceil(totalLength / pieceLength)) * 20, 7);
  const info = { name, 'piece length': pieceLength, pieces };
  if (files) info.files = files.map(f => ({ length: f.length, path: f.path.split('/') }));
  else info.length = length;
  return bencode({
    announce,
    'announce-list': [[announce, 'http://dead-tracker.invalid/announce']],
    'creation date': 1700000000,
    info
  });
}
