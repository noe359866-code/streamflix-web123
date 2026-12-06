import { queryYgg } from '../addon/ygg.js';
try {
  const results = await queryYgg(fetch, 'movie', { name: 'Moulin Rouge', year: 2001 }, 0, 0);
  console.log(`::notice title=Integración Yggtorrent.my::${results.length} torrents con infoHash válido; no se descargó ni reprodujo contenido`);
  if (!results.length) process.exitCode = 1;
} catch (e) {
  console.log(`::error title=Integración Yggtorrent.my::${e.cause?.code || e.name}: ${e.message}`);
  process.exitCode = 1;
}
