// Prueba de conectividad y estructura, sin descargar ni reproducir contenido.
const searches = ['Big Buck Bunny', 'Sintel'];
let successful = 0;
for (const query of searches) {
  const url = new URL('https://btdig.com/search');
  url.searchParams.set('q', query);
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(20000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; StreamFlix connectivity test)', Accept: 'text/html' },
      redirect: 'follow'
    });
    const html = await response.text();
    const magnets = [...html.matchAll(/magnet:\?xt=urn:(?:btih|btmh):[^\s"'<>]*/gi)];
    const hashes = new Set(magnets.map(m => m[0].match(/urn:btih:([a-z0-9]+)/i)?.[1]?.toLowerCase()).filter(Boolean));
    const challenge = /captcha|cloudflare|just a moment|access denied/i.test(html);
    console.log(`::notice::${query}: HTTP ${response.status}, ${html.length} caracteres, ${magnets.length} magnets, ${hashes.size} hashes únicos${challenge ? ', posible bloqueo/desafío' : ''}`);
    if (response.ok && hashes.size > 0) successful++;
  } catch (error) {
    console.log(`::notice::${query}: error de conexión: ${error.cause?.code || error.name}: ${error.message}`);
  }
}
if (!successful) {
  console.error('No se pudieron verificar resultados con infoHash desde este entorno.');
  process.exitCode = 1;
} else {
  console.log('Se verificó al menos una búsqueda con magnets. No se verificaron seeders ni reproducción.');
}
