import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchWebTorrents } from '../addon/web-torrents.js';
import { marcarPerfilEspanol, perfilDeclaraEspanol, STREMIO_ADDON_PROVIDERS } from '../addon/providers/stremio-addon.js';
import { fetchTmdbSpanishTitles, loadTitleCandidates } from '../addon/spanish.js';
import { findTorrent } from '../scripts/umbra-aportar-api.js';

const json = body => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body), json: async () => body });
const HASH_TORRENTIO = '1'.repeat(40);
const HASH_FREECLAW = '2'.repeat(40);
const HASH_MAGNETIO = '3'.repeat(40);
const META = { meta: { id: 'tt0133093', type: 'movie', name: 'The Matrix', releaseInfo: '1999', year: '1999', imdb_id: 'tt0133093', description: 'x', titleAliases: ['The Matrix', 'Matrix'] } };

const respuestas = {
  torrentio: { streams: [
    { name: 'Torrentio\n4k HDR', title: 'Matrix [4K UHDremux][2160p][HDR10][DTS-HD 7.1 Castellano]\n👤 20 💾 56.19 GB ⚙️ MejorTorrent\n🇬🇧 / 🇪🇸', infoHash: HASH_TORRENTIO, fileIdx: 1 }
  ] },
  freeclaw: { streams: [
    { name: 'FreeClaw\n1080p', title: 'Matrix.1999.1080p.BluRay.Dual-Latino-Castellano\n🏆 90/100 · 👤 298 seeders · 💾 12 GB · 📡 MejorTorrent\n🇬🇧 🇪🇸 ⭐ · 🎧 Dual audio', behaviorHints: { filename: 'Matrix.1999.1080p.BluRay.Dual-Latino-Castellano.mkv' }, infoHash: HASH_FREECLAW }
  ] },
  magnetio: { streams: [
    { name: '⚡ Magnetio\n4K 🌍', title: 'Matrix.1999.2160p.WEB-DL.MULTi\nWEB-DL · HEVC · HDR\n👥 18 💾 24.4 GB ⚙️ Knaben', behaviorHints: { filename: 'Matrix.1999.2160p.WEB-DL.MULTi.mkv' }, infoHash: HASH_MAGNETIO, sources: ['dht:' + HASH_MAGNETIO] }
  ] }
};

const fetcherCon = (extra = {}) => async url => {
  const host = new URL(String(url)).hostname;
  if (host.includes('cinemeta') && String(url).includes('/meta/')) return json(META);
  if (extra[host]) return extra[host](String(url));
  const clave = Object.keys(respuestas).find(id => host.includes(id) || String(url).includes(id));
  if (clave) return json(respuestas[clave]);
  return json({ streams: [] });
};

const buscar = (fetcher, env = {}) => searchWebTorrents(
  { imdbId: 'tt0133093', type: 'movie', name: 'The Matrix', nameYear: 1999 },
  fetcher,
  { env, providers: ['torrentio', 'freeclaw', 'magnetio'], languages: ['castellano', 'latino', 'espanol'], qualities: ['2160p', '1080p'], styles: 'classic' }
);

test('el buscador dice qué fuente trajo cada torrent y cuántos por fuente', async () => {
  const { body } = await buscar(fetcherCon());
  const datos = JSON.parse(body);
  const porHash = new Map(datos.torrents.map(t => [t.infoHash, t]));
  assert.equal(porHash.get(HASH_TORRENTIO)?.provider, 'torrentio');
  assert.equal(porHash.get(HASH_FREECLAW)?.provider, 'freeclaw');
  assert.deepEqual(porHash.get(HASH_TORRENTIO)?.providers, ['torrentio']);
  assert.deepEqual(datos.stats.providers, { torrentio: 1, freeclaw: 1, magnetio: 1 });
  // La etiqueta visible sigue ahí para la ficha.
  assert.equal(porHash.get(HASH_TORRENTIO)?.source, 'Torrentio');
});

test('un mismo info-hash en dos fuentes conserva las dos', async () => {
  const compartido = { streams: [
    { name: 'FreeClaw\n4k', title: 'Matrix 1999 2160p WEB-DL Castellano\n👤 30 · 🇪🇸', infoHash: HASH_TORRENTIO }
  ] };
  const fetcher = fetcherCon({ 'freeclaw.duckbuck812.workers.dev': () => json(compartido) });
  const datos = JSON.parse((await buscar(fetcher)).body);
  const torrent = datos.torrents.find(t => t.infoHash === HASH_TORRENTIO);
  assert.deepEqual([...torrent.providers].sort(), ['freeclaw', 'torrentio']);
  assert.equal(datos.stats.providers.torrentio, 1);
  assert.equal(datos.stats.providers.freeclaw, 1);
});

test('Magnetio no repite el idioma en sus streams: se marca desde su perfil', async () => {
  const spec = STREMIO_ADDON_PROVIDERS.magnetio;
  assert.equal(perfilDeclaraEspanol(spec, {}), true, 'el perfil por defecto pide español');
  const [marcado] = marcarPerfilEspanol([{ name: 'x' }], spec, {});
  assert.match(marcado.languages, /Español \(perfil del addon\)/);
  // Un perfil propio sin `languages=es` no se marca: no hay nada que declare español.
  const sinPerfilEs = { ...spec, defaultBase: 'https://magnetio.peterdsp.dev/sort=qualityseeders|limit=10' };
  assert.equal(perfilDeclaraEspanol(sinPerfilEs, {}), false);
  assert.deepEqual(marcarPerfilEspanol([{ name: 'x' }], sinPerfilEs, {}), [{ name: 'x' }]);

  const datos = JSON.parse((await buscar(fetcherCon())).body);
  const magnetio = datos.torrents.find(t => t.infoHash === HASH_MAGNETIO);
  assert.ok(magnetio, 'sin la marca, el filtro estricto de español lo descartaba');
  assert.ok(magnetio.languages.some(idioma => idioma.id === 'espanol' || idioma.id === 'castellano'),
    `idiomas detectados: ${JSON.stringify(magnetio.languages)}`);
});

test('el informe del bot nombra las fuentes que dieron el torrent', async () => {
  const release = (infoHash, providers) => ({
    infoHash, name: 'Peli 2020 1080p Latino', quality: '1080p', seeders: 900,
    languages: [{ id: 'latino', label: 'Latino' }], providers, origen: 'WEB-DL'
  });
  const search = async () => ({ body: JSON.stringify({
    ok: true,
    work: { name: 'Peli', year: 2020, type: 'movie', imdbId: 'tt0133093' },
    torrents: [release('a'.repeat(40), ['torrentio', 'magnetio'])],
    stats: { succeeded: 3, failed: 0, providers: { torrentio: 1, magnetio: 1 } }
  }) });
  const { fuentes, torrent } = await findTorrent(null, { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'latino', UMBRA_CALIDADES: '1080p' }, search);
  assert.deepEqual(fuentes, ['torrentio', 'magnetio']);
  assert.equal(torrent.infoHash, 'a'.repeat(40));
});

test('TMDb da los títulos en español cuando IMDb y Wikidata no responden', async () => {
  const env = { TMDB_API_KEY: 'a'.repeat(32) };
  const fetcher = async url => {
    const href = String(url);
    if (href.includes('imdb.com')) return { ok: true, status: 202, headers: { get: () => null }, text: async () => '<html><body>Robot check</body></html>', json: async () => ({}) };
    if (href.includes('wikidata.org')) return { ok: false, status: 403, headers: { get: () => null }, text: async () => '', json: async () => ({}) };
    if (href.includes('/find/tt0133093')) return json({ movie_results: [{ id: 603, original_title: 'The Matrix' }], tv_results: [] });
    if (href.includes('/movie/603/alternative_titles')) return json({ titles: [
      { iso_3166_1: 'ES', title: 'Matrix', type: '' },
      { iso_3166_1: 'MX', title: 'Matrix', type: '' },
      { iso_3166_1: 'US', title: 'The Matrix', type: '' },
      { iso_3166_1: 'ES', title: 'Matrix (título de trabajo)', type: 'Working title' }
    ] });
    return json({});
  };
  const titulos = await fetchTmdbSpanishTitles(fetcher, 'tt0133093', env);
  assert.deepEqual(titulos?.spanishTitles, ['Matrix'], 'solo España/México y sin títulos de trabajo');

  // Sin credencial no se llama a TMDb.
  const llamadas = [];
  const sinCredencial = async url => { llamadas.push(String(url)); return json({}); };
  assert.equal(await fetchTmdbSpanishTitles(sinCredencial, 'tt0133093', {}), null);
  assert.deepEqual(llamadas, []);
});

test('loadTitleCandidates usa TMDb cuando IMDb y Wikidata fallan', async () => {
  const previo = process.env.TMDB_API_KEY;
  process.env.TMDB_API_KEY = 'b'.repeat(32);
  try {
    const fetcher = async url => {
      const href = String(url);
      if (href.includes('imdb.com')) return { ok: true, status: 202, headers: { get: () => null }, text: async () => '<html></html>', json: async () => ({}) };
      if (href.includes('wikidata.org')) return { ok: false, status: 403, headers: { get: () => null }, text: async () => '', json: async () => ({}) };
      if (href.includes('/find/')) return json({ movie_results: [{ id: 603, original_title: 'The Matrix' }] });
      if (href.includes('alternative_titles')) return json({ titles: [{ iso_3166_1: 'ES', title: 'Matrix' }] });
      return json({});
    };
    const titulos = await loadTitleCandidates(fetcher, 'tt0133093', { name: 'The Matrix' });
    assert.deepEqual(titulos, ['The Matrix', 'Matrix']);
  } finally {
    if (previo === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = previo;
  }
});
