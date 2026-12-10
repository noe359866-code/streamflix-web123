// Fixed, public pages only; this checks metadata, not downloads or playback.
const cases = [
  ['AXTorrent ficha', 'https://axtorrent.com/torrent/KzfM3E9JJw'],
  ['WolfTorrent ficha', 'https://wolftorrent.com/pelicula/suhj9b'],
  ['La.Movie', 'https://la.movie/'],
  ['RedesTorrents ficha', 'https://redestorrents.com/hope-o-primeiro-impacto-torrent-dublado-dual-audio-legendado-download/'],
  ['Torrenttip ficha', 'https://torrenttip255.top/t/XKJb3n.html'],
  ['Kickass búsqueda', 'https://kickasstorrents.to/search/Sintel/'],
  ['Kickass ficha', 'https://kickasstorrents.to/sintel-2010-2160p-dmrip-x264-dts-abi-t2387721.html'],
  ['TamilMV ficha', 'https://www.1tamilmv.fr/index.php?/forums/topic/201580-bolagolam-2026-malayalam%C2%A0true-web-dl-1080p-720p-avc-dd51-384kbps-28gb-14gb-x264-700mb-400mb-esub/'],
  ['AnimeLayer RSS', 'https://animelayer.ru/rss/'],
  ['TorrentSeeker', 'https://torrentseeker.com/'],
  ['OxTorrent', 'https://www.oxtorrent.co/'],
  ['DonTorrent', 'https://todotorrents.org/'],
  ['BTDig búsqueda', 'https://btdig.com/search?q=Sintel'],
  ['torrent.by búsqueda', 'https://torrent.by/search/?search=Clayface'],
  ['Torrent9 búsqueda', 'https://www7.torrent9.to/search_torrent/Clayface.html'],
  ['uindex búsqueda', 'https://uindex.org/search.php?search=Clayface&c=0'],
  ['rutracker.ru búsqueda', 'https://rutracker.ru/tracker.php?f%5B%5D=-1&nm=Clayface&o=10&s=2&tm=-1'],
  ['Torlock búsqueda', 'https://www.torlock.com/movie/torrents/clayface.html'],
  ['RARBG búsqueda', 'https://rargb.to/movies/?search=Clayface'],
  ['Frozen-Layer búsqueda', 'https://www.frozen-layer.com/buscar/descargas/anime/Naruto?search=Buscar'],
  ['Made2Seed búsqueda', 'https://made2seed.org/search?q=tt0848228'],
  ['Bitsearch API', 'https://bitsearch.eu/api/v1/search?q=Sintel&category=2&limit=10'],
  ['Internet Archive', 'https://archive.org/metadata/sintel']
];
// Los grupos se calculan a partir de la lista: agregar casos no exige tocar el workflow.
const group = Number(process.env.CANDIDATE_GROUP || 0);
const groups = Math.ceil(cases.length / 6);
const selected = Number.isInteger(group) && group >= 0 && group < groups ? cases.slice(group * 6, (group + 1) * 6) : [];
await Promise.all(selected.map(async ([name, url]) => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(18000), headers: { 'User-Agent': 'StreamFlix/1.0 (public metadata connectivity test)', Accept: 'text/html, application/json, application/xml;q=0.9, */*;q=0.5' } });
    const body = await r.text();
    const hashes = [...body.matchAll(/magnet:\?[^"'<>\s]+/gi)].filter(m => /urn:(?:btih:)?[a-f0-9]{40}|urn:btih:[a-z2-7]{32}/i.test(m[0]));
    const challenge = /just a moment|checking your browser|cf-chl-|captcha|access denied/i.test(body);
    let summary = `HTTP ${r.status}; tipo ${(r.headers.get('content-type') || '').split(';')[0]}; ${body.length} caracteres; magnets ${hashes.length}${challenge ? '; posible desafío o bloqueo' : ''}`;
    if (name === 'AnimeLayer RSS') summary += `; items ${(body.match(/<item\b/gi) || []).length}`;
    if (name === 'Torrenttip ficha') summary += `; hashes visibles ${(body.match(/\b[a-f0-9]{40}\b/gi) || []).length}`;
    if (name === 'Kickass búsqueda') summary += `; menciones Sintel ${(body.match(/sintel/gi) || []).length}`;
    if (name === 'Bitsearch API') {
      try {
        const j = JSON.parse(body);
        summary += `; resultados ${Array.isArray(j.results) ? j.results.length : 'sin lista'}; hashes ${name === 'Bitsearch API' ? (j.results || []).filter(x => /^[a-f0-9]{40}$/i.test(x.infohash || '')).length : (body.match(/\b[a-f0-9]{40}\b/gi) || []).length}`;
        if (j._notice) summary += '; API avisa que los magnets requieren clave';
      } catch { summary += '; no JSON'; }
    }
    if (name === 'Internet Archive') {
      try { const j = JSON.parse(body); summary += `; archivos MP4 ${(j.files || []).filter(f => /\.mp4$/i.test(f.name || '') && !f.private).length}`; } catch { summary += '; no JSON'; }
    }
    console.log(`::notice title=${name}::${summary}`);
  } catch (e) { console.log(`::warning title=${name}::${e.cause?.code || e.name}: ${e.message}`); }
}));
