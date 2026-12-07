// Solo metadatos: consulta /search/ de torrent.by y valida los magnets. No descarga .torrent ni vídeo.
const base = 'https://torrent.by';
const headers = { 'User-Agent': 'StreamFlix/1.0 (Torrent Pro Stremio addon)', Accept: 'text/html' };
try {
  const response = await fetch(`${base}/search/?search=${encodeURIComponent('Clayface')}`, { headers, signal: AbortSignal.timeout(20000) });
  const html = await response.text();
  const magnets = [...html.matchAll(/href=["'](magnet:\?[^"']+)["']/gi)].map(match => match[1].replace(/&amp;/g, '&'));
  const hashes = [...new Set(magnets.map(magnet => magnet.match(/urn:btih:([a-f\d]{40})/i)?.[1]?.toLowerCase()).filter(Boolean))];
  const seeders = [...html.matchAll(/↑\s*(\d+)\s*↓\s*(\d+)/g)];
  console.log(`::notice title=torrent.by búsqueda::HTTP ${response.status}; ${html.length} caracteres; magnets ${magnets.length}; hashes únicos ${hashes.length}; filas con pares ${seeders.length}`);
  console.log(`::notice title=torrent.by muestra::${hashes.slice(0, 3).join(', ') || 'sin hashes'}`);
  const { queryTorrentBy } = await import('../addon/torrentby.js');
  const items = await queryTorrentBy(fetch, 'Clayface');
  console.log(`::notice title=torrent.by parser::resultados ${items.length}; con tamaño ${items.filter(item => item.size).length}; con seeders ${items.filter(item => item.seeders !== undefined).length}`);
} catch (error) {
  console.log(`::warning title=torrent.by::${error.cause?.code || error.name}: ${error.message}`);
}
