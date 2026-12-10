import { queryYgg } from '../addon/ygg.js';
try {
  const results = await queryYgg(fetch, 'movie', { name: 'Moulin Rouge', year: 2001 }, 0, 0);
  const sources = [...new Set(results.map(item => item.source))].join(', ') || 'ninguno';
  console.log(`::notice title=Integración Yggtorrent::${results.length} torrents con infoHash válido (${sources}); no se descargó ni reprodujo contenido`);
  if (!results.length) process.exitCode = 1;
} catch (e) {
  console.log(`::error title=Integración Yggtorrent::${e.cause?.code || e.name}: ${e.message}`);
  process.exitCode = 1;
}
