import { getDirectStreams } from '../addon/direct.js';

const examples = [
  { label: 'Película', type: 'movie', imdb: 'tt0137523', id: 550, season: 0, episode: 0, exists: '/api/v1/public/exists/movie/550' },
  { label: 'Episodio', type: 'series', imdb: 'tt0944947', id: 1399, season: 1, episode: 1, exists: '/api/v1/public/exists/series/1399/1/1' },
];
for (const sample of examples) {
  try {
    const r = await fetch(`https://videoapi.la${sample.exists}`, { signal: AbortSignal.timeout(10000), redirect: 'error' });
    const data = await r.json();
    console.log(`::notice title=Disponibilidad ${sample.label}::HTTP ${r.status}; exists=${data.exists === true ? 'true' : data.exists === false ? 'false' : 'desconocido'}; ruta ${typeof data.path === 'string' ? 'presente' : 'ausente'}`);
  } catch (e) { console.log(`::warning title=Disponibilidad ${sample.label}::No se pudo consultar (${e.cause?.code || e.name}).`); }
  const requests = [];
  const fetcher = async (url, options) => {
    const u = new URL(String(url));
    if (u.hostname === 'api.themoviedb.org') return Response.json(sample.type === 'movie' ? { movie_results: [{ id: sample.id }] } : { tv_results: [{ id: sample.id }] });
    // Test the existing parser against the official host without changing production routing.
    if (u.hostname === 'videoapp.zip') {
      u.hostname = 'videoapi.la';
      options = { ...options, headers: { ...options.headers, Referer: 'https://videoapi.la/' } };
    }
    try {
      const r = await fetch(u, options);
      const body = await r.clone().text();
      requests.push(`${u.hostname}: HTTP ${r.status}, ${body.length} caracteres, ${(body.match(/<iframe\b/gi) || []).length} iframes, ${(body.match(/https?:[^\s"'<>]*\\?\.(?:m3u8|mp4)/gi) || []).length} URLs visibles${/sesi[oó]n del reproductor expir[oó]|contenido no disponible/i.test(body) ? ', posible mensaje de error' : ''}`);
      return r;
    } catch (e) { requests.push(`${u.hostname}: ${e.cause?.code || e.name}`); throw e; }
  };
  const streams = await getDirectStreams(sample.type, sample.imdb, sample.season, sample.episode, { direct: ['videoapp'], formats: ['hls', 'mp4'] }, fetcher, { TMDB_API_KEY: 'stub' });
  for (const item of requests) console.log(`::notice title=Página ${sample.label}::${item}`);
  console.log(`::${streams.length ? 'notice' : 'warning'} title=Extractor ${sample.label}::${streams.length} enlaces HLS/MP4; sin comprobar reproducción. El dominio oficial se sustituyó solo en esta prueba.`);
}
