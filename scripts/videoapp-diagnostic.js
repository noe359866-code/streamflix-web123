import { getDirectStreams } from '../addon/direct.js';
// Known IMDb-to-TMDb mappings are stubbed; the player requests remain real.
const calls = [];
const fetcher = async (url, options) => {
  const u = new URL(String(url));
  if (u.hostname === 'api.themoviedb.org') return Response.json({ movie_results: [{ id: 550 }], tv_results: [{ id: 1399 }] });
  const res = await fetch(url, options);
  const clone = res.clone();
  const body = await clone.text();
  calls.push({ host: u.hostname, status: res.status, size: body.length,
    embeds: (body.match(/<iframe\b/gi) || []).length,
    media: (body.match(/https?:[^\s"'<>]*\.(?:mp4|m3u8)/gi) || []).length,
    challenge: /captcha|just a moment|cf-chl-/i.test(body),
    expired: /sesi[oó]n del reproductor expir[oó]|contenido no disponible/i.test(body) });
  return res;
};
const config = { direct: ['videoapp'], formats: ['hls', 'mp4'] };
const movie = await getDirectStreams('movie', 'tt0137523', 0, 0, config, fetcher, { TMDB_API_KEY: 'diagnostic-stub' });
const series = await getDirectStreams('series', 'tt0944947', 1, 1, config, fetcher, { TMDB_API_KEY: 'diagnostic-stub' });
for (const c of calls) console.log(`::notice title=VideoApp página::${c.host} HTTP ${c.status}, ${c.size} caracteres, ${c.embeds} iframes, ${c.media} URLs de vídeo visibles${c.challenge ? ', posible desafío' : ''}${c.expired ? ', mensaje de sesión expirada o contenido no disponible' : ''}`);
if (!calls.length) console.log('::warning title=VideoApp página::No se completó la petición al reproductor (el extractor silenció el error).');
console.log(`::${movie.length ? 'notice' : 'warning'} title=VideoApp película::${movie.length} enlaces HLS/MP4 extraídos. No se descargó ni reprodujo vídeo.`);
console.log(`::${series.length ? 'notice' : 'warning'} title=VideoApp episodio::${series.length} enlaces HLS/MP4 extraídos. No se descargó ni reprodujo vídeo.`);
