// Solo metadatos: consulta la API de TorrentClaw y valida hashes/magnets. No descarga vídeo.
// Sin TORRENTCLAW_API_KEY la API pública responde sin infoHash ni magnet, así que se informa y se sale.
const base = 'https://torrentclaw.com';
const key = String(process.env.TORRENTCLAW_API_KEY || '').trim();
const headers = { Accept: 'application/json', 'User-Agent': 'StreamFlix/1.0 (Torrent Pro Stremio addon)' };
if (key) headers.Authorization = `Bearer ${key}`;
try {
  const search = await fetch(`${base}/api/v1/search?imdbid=tt1727587&limit=5`, { headers, signal: AbortSignal.timeout(20000) });
  const body = await search.text();
  let summary = `HTTP ${search.status}; ${body.length} caracteres`;
  let hashes = 0;
  try {
    const data = JSON.parse(body);
    const torrents = (data.results || []).flatMap(item => item.torrents || []);
    hashes = torrents.filter(torrent => /^[a-f0-9]{40}$/i.test(torrent.infoHash || '')).length;
    summary += `; fichas ${data.results?.length ?? 'sin lista'}; torrents ${torrents.length}; hashes válidos ${hashes}`;
    if (data._notice) summary += `; aviso: ${data._notice}`;
  } catch { summary += '; no JSON'; }
  console.log(`::notice title=TorrentClaw API::${summary}`);
  if (!key) console.log('::warning title=TorrentClaw clave::sin TORRENTCLAW_API_KEY la API omite infoHash y magnet (fuente inactiva)');
} catch (error) {
  console.log(`::warning title=TorrentClaw API::${error.cause?.code || error.name}: ${error.message}`);
}
