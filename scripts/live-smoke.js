import { getStreams } from '../addon/index.js';

const cases = [
  ['Cinemeta', 'https://v3-cinemeta.strem.io/meta/movie/tt0111161.json', {}, data => !!data.meta?.name],
  ['YTS', 'https://yts.ninjaproxy1.com/api/v2/list_movies.json?query_term=tt0111161&limit=10', {}, data => Array.isArray(data.data?.movies) && data.data.movies.some(m => m.imdb_code === 'tt0111161' && m.torrents?.length)],
  ['SolidTorrents', 'https://solidtorrents.eu/api/v1/search?q=The%20Shawshank%20Redemption&sort=seeders&category=all', {}, data => Array.isArray(data.results)],
  ['Knaben', 'https://api.knaben.org/v1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'The Shawshank Redemption', search_type: '100%', search_field: 'title', size: 20, hide_unsafe: true, hide_xxx: true }) }, data => Array.isArray(data.hits)],
  ['Black Hole Bay', 'https://theblackholebay.lol/api/search?q=The%20Shawshank%20Redemption&category=200', {}, data => Array.isArray(data.results)]
];
let failed = false;
await Promise.all(cases.map(async ([name, url, options, validate]) => {
  try {
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(15000), headers: { Accept: 'application/json', ...options.headers } });
    if (!res.ok) throw Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!validate(data)) throw Error('Respuesta inesperada o sin película de prueba');
    console.log(`::notice title=${name}::Formato de respuesta válido`);
  } catch (err) { failed = true; console.error(`::error title=${name}::${err.message}${err.cause ? ` (${err.cause.message})` : ''}`); }
}));
try {
  const streams = await getStreams('movie', 'tt0111161');
  if (!streams.length) throw Error('No se obtuvieron streams para la película de prueba');
  if (streams.some(s => !/^[a-f0-9]{40}$/.test(s.infoHash))) throw Error('Hash de stream inválido');
  console.log(`::notice title=Flujo completo::${streams.length} streams de película`);
} catch (err) { failed = true; console.error(`::error title=Flujo completo::${err.message}`); }
if (failed) process.exitCode = 1;
