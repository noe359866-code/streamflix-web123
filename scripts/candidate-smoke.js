// Solo se consultan metadatos de una obra de libre distribución; no se descargan vídeos.
const checks = [
  ['Bitsearch', 'https://bitsearch.eu/api/v1/search?q=Sintel&category=2&limit=10'],
  ['torrent.by', 'https://torrent.by/search/?search=Clayface'],
  ['Torrent9', 'https://www7.torrent9.to/search_torrent/Clayface.html'],
  ['uindex', 'https://uindex.org/search.php?search=Clayface&c=0'],
  ['rutracker.ru', 'https://rutracker.ru/tracker.php?f%5B%5D=-1&nm=Clayface&o=10&s=2&tm=-1'],
  ['OxTorrent', 'https://www.oxtorrent.co/'],
  ['Yggtorrent.rest', 'https://www.yggtorrent.rest/recherche/Clayface'],
  ['DonTorrent', 'https://todotorrents.org/']
];
await Promise.all(checks.map(async ([name, url]) => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'StreamFlix/1.0 (indexer connectivity test)', Accept: 'application/json, text/html;q=0.9' } });
    const body = await r.text();
    let summary = `HTTP ${r.status}; ${body.length} caracteres; tipo ${r.headers.get('content-type') || 'desconocido'}`;
    if (name === 'Bitsearch') {
      try { const j = JSON.parse(body); summary += `; resultados ${j.results?.length ?? 'sin lista'}; hashes válidos ${(j.results || []).filter(x => /^[a-f\d]{40}$/i.test(x.infohash || '')).length}`; } catch { summary += '; no JSON'; }
    } else {
      if (name === 'torrent.by') summary += `; magnets ${(body.match(/magnet:\?xt=urn:btih:[a-f\d]{40}/gi) || []).length}`;
      if (name === 'Yggtorrent.rest') {
        const forms = [...body.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].slice(0, 5);
        summary += `; script-src ${(body.match(/<script[^>]+src=["'][^"']+/gi) || []).slice(0,8).join(' | ')}; formularios completos ${forms.map(f => f[0].replace(/\s+/g, ' ').slice(0,700)).join(' | ')}; formularios ${forms.map(f => (f[0].match(/action=["'][^"']+/i)?.[0] || 'sin acción') + ' ' + [...f[0].matchAll(/name=["']([^"']+)/gi)].map(x => x[1]).join(',')).join(' | ')}`;
      }
      summary += `; fichas ${(body.match(/(?:href=["'][^"']*(?:\/torrent\/|\/detail\/))/gi) || []).length}; magnets ${(body.match(/magnet:\?xt=urn:btih:/gi) || []).length}`;
    }
    console.log(`::notice title=${name}::${summary}`);
  } catch (e) { console.log(`::warning title=${name}::${e.cause?.code || e.name}: ${e.message}`); }
}));
