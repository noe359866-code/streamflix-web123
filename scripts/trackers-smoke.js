// Solo metadatos: consulta las búsquedas de torrent9, uindex, rutracker.ru, torlock, rargb, showRSS, DonTorrent,
// AcgnX y Frozen-Layer y valida lo que devuelven sus parsers. No se descarga ningún vídeo (solo el .torrent de
// los packs, para elegir el archivo del episodio).
const cases = [
  {
    name: 'torrent9',
    module: '../addon/torrent9.js',
    query: 'Clayface',
    // La lista solo publica el enlace a la ficha; el magnet vive dentro de cada ficha.
    probe: async query => {
      const { parseTorrent9SearchHtml, parseTorrent9DetailMagnet } = await import('../addon/torrent9.js');
      const list = await fetch(`https://www7.torrent9.to/search_torrent/${encodeURIComponent(query.replace(/\s+/g, '-'))}.html`, {
        headers: { 'User-Agent': 'StreamFlix/1.0 (Torrent Pro Stremio addon)', Accept: 'text/html' },
        signal: AbortSignal.timeout(20000)
      });
      const html = await list.text();
      const rows = parseTorrent9SearchHtml(html);
      const first = rows[0];
      let magnet = null;
      if (first) {
        const detail = await fetch(`https://www7.torrent9.to${first.path}`, {
          headers: { 'User-Agent': 'StreamFlix/1.0 (Torrent Pro Stremio addon)', Accept: 'text/html' },
          signal: AbortSignal.timeout(20000)
        });
        magnet = parseTorrent9DetailMagnet(await detail.text());
      }
      return `HTTP ${list.status}; ${html.length} caracteres; filas ${rows.length}; con seeders ${rows.filter(row => row.seeders !== undefined).length}; magnet en ficha ${magnet ? magnet.hash : 'ninguno'}`;
    }
  },
  {
    name: 'uindex',
    module: '../addon/uindex.js',
    query: 'Clayface'
  },
  {
    name: 'rutracker.ru',
    module: '../addon/rutracker-ru.js',
    query: 'Clayface'
  },
  {
    name: 'torlock',
    module: '../addon/torlock.js',
    query: 'Clayface',
    mode: 'movie'
  },
  {
    name: 'rargb',
    module: '../addon/rargb.js',
    query: 'Clayface',
    mode: 'movie'
  },
  {
    name: 'showrss',
    module: '../addon/showrss.js',
    // El feed global no se busca por título: se valida el parser sobre los items recién publicados.
    probe: async () => {
      const { queryShowRss } = await import('../addon/showrss.js');
      const items = await queryShowRss(fetch);
      const episodes = items.filter(item => /\bS\d{1,2}[\s._-]*E\d{1,3}\b/i.test(item.name));
      return `items ${items.length}; con episodio ${episodes.length}; con magnet ${items.filter(item => /^magnet:\?xt=urn:btih:/.test(item.magnet || '')).length}; muestra ${episodes.slice(0, 2).map(item => item.name).join(' | ') || 'ninguna'}`;
    }
  },
  {
    name: 'acgnx',
    module: '../addon/providers/acgnx.js',
    // Su RSS de búsqueda es el contrato: keyword + items con magnet/infohash, sin fichas ni .torrent.
    probe: async query => {
      const { queryAcgnx } = await import('../addon/providers/acgnx.js');
      const items = await queryAcgnx(fetch, 'series', { name: query, year: 2026 }, 2, 11, query);
      return `items ${items.length}; con magnet ${items.filter(item => /^magnet:\?xt=urn:btih:[0-9a-f]{40}/.test(item.magnet || '')).length}; con tamaño ${items.filter(item => item.size > 0).length}; muestra ${items.slice(0, 2).map(item => item.name).join(' | ') || 'ninguna'}`;
    }
  },
  {
    name: 'frozenlayer',
    module: '../addon/providers/frozenlayer.js',
    query: 'Naruto',
    // La tabla del buscador ya publica el magnet; los packs se confirman leyendo su `.torrent`.
    probe: async query => {
      const { queryFrozenLayer } = await import('../addon/providers/frozenlayer.js');
      const items = await queryFrozenLayer(fetch, 'series', { name: query, year: 2002 }, 1, 5, query);
      const magnet = items.filter(item => /^magnet:\?xt=urn:btih:[0-9a-f]{40}/.test(item.magnet || '')).length;
      return `items ${items.length}; con magnet ${magnet}; con fileIdx ${items.filter(item => Number.isInteger(item.fileIdx)).length}; con seeders ${items.filter(item => item.seeders !== undefined).length}; muestra ${items.slice(0, 2).map(item => item.name).join(' | ') || 'ninguna'}`;
    }
  },
  {
    name: 'dontorrent',
    module: '../addon/dontorrent.js',
    // Su buscador exige POST y la descarga un reto SHA-256: se valida búsqueda, ficha y reto (sin bajar el .torrent).
    probe: async query => {
      const { buscarDonTorrent, parseDonTorrentFicha, resolucionPow } = await import('../addon/dontorrent.js');
      const base = 'https://dontorrent.bargains';
      const filas = await buscarDonTorrent(fetch, base, query);
      const primera = filas[0];
      let fichaInfo = 'sin ficha';
      if (primera) {
        const res = await fetch(primera.url, { headers: { Accept: 'text/html', 'User-Agent': 'StreamFlix/1.0 (Torrent Pro Stremio addon)' }, signal: AbortSignal.timeout(20000) });
        const ficha = parseDonTorrentFicha(await res.text(), primera.url);
        const descarga = ficha.sueltos[0] || ficha.porEpisodio[0];
        const reto = resolucionPow('reto-de-prueba', 2);
        fichaInfo = `HTTP ${res.status}; año ${ficha.year || '?'}; formato ${ficha.quality || '?'}; enlaces ${ficha.sueltos.length + ficha.porEpisodio.length}; ${descarga ? `content-id ${descarga.contentId}` : 'sin enlace'}; pow ${reto === null ? 'falla' : 'ok'}`;
      }
      return `búsqueda ${filas.length} filas (${filas.map(f => f.category).join('/') || 'ninguna'}); ${fichaInfo}; muestra ${primera?.title || 'ninguna'}`;
    }
  }
];

for (const { name, module, query, probe, mode } of cases) {
  try {
    if (probe) {
      console.log(`::notice title=${name}::${await probe(query)}`);
      continue;
    }
    const mod = await import(module);
    const run = Object.entries(mod).find(([key]) => /^query/.test(key))?.[1];
    const items = mode ? await run(fetch, mode, query) : await run(fetch, query);
    const hashes = new Set(items.map(item => item.hash));
    console.log(`::notice title=${name} parser::resultados ${items.length}; hashes únicos ${hashes.size}; con tamaño ${items.filter(item => item.size).length}; con seeders ${items.filter(item => item.seeders !== undefined).length}; con idioma ${items.filter(item => item.languages).length}`);
    console.log(`::notice title=${name} muestra::${[...hashes].slice(0, 3).join(', ') || 'sin hashes'}`);
  } catch (error) {
    console.log(`::warning title=${name}::${error.cause?.code || error.name}: ${error.message}`);
  }
}
