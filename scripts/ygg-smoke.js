const base = 'https://www.yggtorrent.my';
try {
  const r = await fetch(base + '/', { method: 'POST', headers: { 'User-Agent': 'StreamFlix/1.0 (connectivity test)', 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ torrentSearch: 'Moulin Rouge' }), signal: AbortSignal.timeout(15000) });
  const html = await r.text();
  console.log(`::notice title=Ygg diagnóstico::URL final ${r.url.split("?")[0]}; longitud ${html.length}; enlaces detalle ${(html.match(/\/detail\/\d+/g) || []).length}`);
  const matches = [...html.matchAll(/<a\b[^>]*href=["'](?:https:\/\/www\.yggtorrent\.my)?(\/detail\/\d+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .filter(m => /moulin/i.test(m[0]));
  console.log(`::notice title=Ygg búsqueda::HTTP ${r.status}; fichas Moulin Rouge ${matches.length}; primera ${matches[0]?.[1] || 'ninguna'}`);
  if (matches.length) {
    const pos = html.indexOf(matches[0][1]);
    console.log(`::notice title=Ygg estructura::${html.slice(Math.max(0, pos - 180), pos + 400).replace(/\s+/g, ' ').replace(/%/g, '%25')}`);
    const detail = await fetch(base + matches[0][1], { signal: AbortSignal.timeout(15000) });
    const body = await detail.text();
    console.log(`::notice title=Ygg ficha::HTTP ${detail.status}; magnets ${(body.match(/magnet:\?xt=urn:btih:[a-f\d]{40}/gi) || []).length}`);
  }
} catch (e) { console.log(`::warning title=Ygg prueba::${e.cause?.code || e.name}: ${e.message}`); }
