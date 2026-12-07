// Codificador bencode mínimo para construir .torrent de prueba (el decodificador está en addon/torrent-file.js).
const enc = v => {
  if (typeof v === 'number') return Buffer.from(`i${v}e`);
  if (typeof v === 'string') return Buffer.concat([Buffer.from(`${Buffer.byteLength(v)}:`), Buffer.from(v)]);
  if (Array.isArray(v)) return Buffer.concat([Buffer.from('l'), ...v.map(enc), Buffer.from('e')]);
  return Buffer.concat([Buffer.from('d'), ...Object.entries(v).flatMap(([k, x]) => [enc(k), enc(x)]), Buffer.from('e')]);
};

// Un .torrent multiarchivo con un archivo por cada nombre indicado.
export const packTorrent = names => enc({
  info: {
    files: names.map(name => ({ length: 800 * 1024 * 1024, path: [name] })),
    name: 'pack',
    'piece length': 16384,
    pieces: 'a'.repeat(20)
  }
});
