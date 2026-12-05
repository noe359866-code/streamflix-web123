import { getStreams } from '../addon/index.js';

const available = [];
if (process.env.TMDB_API_KEY) available.push('videoapp');
if (process.env.VIMEUS_VIEW_KEY) available.push('vimeus');
if (!available.length) {
  console.log('::warning title=Prueba en vivo omitida::No hay claves configuradas; solo se ejecutaron pruebas con proveedores simulados.');
} else {
  let total = 0;
  for (const source of available) {
    const config = { providers: [], direct: [source], formats: ['hls', 'mp4'], limit: 30 };
    const streams = await getStreams('movie', 'tt0816692', fetch, config);
    const valid = streams.every(s => !s.infoHash && typeof s.url === 'string' && /^https:\/\//.test(s.url) && /\.(m3u8|mp4)$/i.test(new URL(s.url).pathname));
    if (!valid) { console.error('::error title=Formato inválido::El addon devolvió un recurso que no es HLS o MP4'); process.exitCode = 1; }
    total += streams.length;
    console.log(`::${streams.length ? 'notice' : 'warning'} title=Fuente de vídeo::${streams.length} enlaces encontrados; no se verificó la reproducción`);
  }
  if (!total) { console.error('::error title=Sin resultados::No se encontraron enlaces para la película probada'); process.exitCode = 1; }
}
