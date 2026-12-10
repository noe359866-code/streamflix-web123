const base = process.env.YGG_BASE_URL || 'https://www.yggtorrent.rest';
const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const detailRe = new RegExp(`<a\\b[^>]*href=["'](?:${escapedBase})?(/detail/\\d+)["'][^>]*>([\\s\\S]*?)<\\/a>`, 'gi');
try {
  const searchUrl = `${base}/recherche/${encodeURIComponent('Moulin Rouge')}`;
  const r = await fetch(searchUrl, { headers: { 'User-Agent': 'StreamFlix/1.0 (connectivity test)', Accept: 'text/html' }, signal: AbortSignal.timeout(15000) });
  const html = await r.text();
  const matches = [...html.matchAll(detailRe)].filter(m => /moulin/i.test(m[0]));
  console.log(`::notice title=Ygg búsqueda::HTTP ${r.status}; longitud ${html.length}; fichas Moulin Rouge ${matches.length}; primera ${matches[0]?.[1] || 'ninguna'}`);
  if (matches.length) {
    const detail = await fetch(base + matches[0][1], { redirect: 'error', signal: AbortSignal.timeout(15000) });
    const body = await detail.text();
    console.log(`::notice title=Ygg ficha::HTTP ${detail.status}; magnets ${(body.match(/magnet:\?xt=urn:btih:[a-f\d]{40}/gi) || []).length}`);
  }
} catch (e) { console.log(`::warning title=Ygg prueba::${e.cause?.code || e.name}: ${e.message}`); }
