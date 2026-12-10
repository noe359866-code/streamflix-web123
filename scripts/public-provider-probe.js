// Public, fixed example queries only. No cookies, proxies, challenge solving or secrets.
// A successful response is a point-in-time observation, not a guarantee about the host.
const probes = [
  { name: 'DMHY RSS', url: 'https://share.dmhy.org/topics/rss/rss.xml?keyword=Big%20Buck%20Bunny&sort_id=2&team_id=0&order=date-desc', kind: 'rss' },
  { name: 'Torrentsome búsqueda', url: 'https://torrentsome276.com/search/index?keywords=Striking%20Rescue&search_type=0&order=time&page=1', kind: 'html' },
  { name: 'Torrentsome ficha', url: 'https://torrentsome276.com/v/312468', kind: 'detail' },
  { name: '52BT búsqueda', url: 'https://7e1o9rbz.529075.xyz/search-sintel-1-2-1.html?lang=en', kind: 'html' },
  { name: 'Bangumi.moe RSS', url: 'https://bangumi.moe/rss/search/Big%20Buck%20Bunny', kind: 'rss' },
  { name: 'Mikan RSS', url: 'https://mikanani.me/RSS/Search?searchstr=Big%20Buck%20Bunny', kind: 'rss' },
  { name: '1337x búsqueda', url: 'https://1337x.to/search/Big%20Buck%20Bunny/1/', kind: 'html' },
  { name: '1337x ficha', url: 'https://1337x.to/torrent/1041689/Big-Buck-Bunny-4K-UHD-HFR-60-fps-FLAC-WEBRip-2160p-X265-ZMachine/', kind: 'detail' },
  { name: 'EXT búsqueda', url: 'https://ext.to/browse/?q=big%20buck%20bunny', kind: 'html' },
  { name: 'EXT ficha', url: 'https://ext.to/big-buck-bunny-2008-1080p-60fps-23556612/', kind: 'detail' }
];
const MAX_BYTES = 2_000_000;
const challengePattern = /cf-chl-|just a moment|checking your browser|verify you are human|captcha|ddos-guard|attention required|access denied/i;

async function readBounded(response) {
  if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('respuesta demasiado grande');
  if (!response.body) return '';
  const reader = response.body.getReader();
  const parts = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) { await reader.cancel(); throw new Error('respuesta demasiado grande'); }
      parts.push(value);
    }
    return Buffer.concat(parts, bytes).toString('utf8');
  } finally { reader.releaseLock(); }
}

async function inspect(probe) {
  try {
    const response = await fetch(probe.url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
      headers: { 'User-Agent': 'StreamFlix/1.0 (public metadata connectivity test)', Accept: 'application/rss+xml, application/xml, text/html, application/json;q=0.9, */*;q=0.5' }
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      return { name: probe.name, status: response.status, verdict: 'redirección no seguida', server: response.headers.get('server') || 'no indicado' };
    }
    const body = await readBounded(response);
    const challenge = challengePattern.test(body.slice(0, 150_000));
    const rss = /<rss\b/i.test(body) && /<\/rss\s*>/i.test(body);
    const count = (body.match(/<item\b/gi) || []).length;
    const magnets = (body.match(/magnet:\?xt=urn:btih:/gi) || []).length;
    const hashes = (body.match(/\b[a-f0-9]{40}\b/gi) || []).length;
    const html = /<html\b|<!doctype html/i.test(body);
    const marker = probe.kind === 'rss' ? rss : probe.kind === 'detail' ? magnets > 0 || hashes > 0 : html;
    const verdict = challenge ? 'posible desafío o bloqueo' : !response.ok ? 'HTTP no exitoso' : !marker ? 'formato no confirmado' : 'respuesta esperada';
    return { name: probe.name, status: response.status, verdict, server: response.headers.get('server') || 'no indicado', type: (response.headers.get('content-type') || '').split(';')[0], bytes: Buffer.byteLength(body), ...(probe.kind === 'rss' ? { items: count } : {}), ...(probe.kind === 'detail' ? { magnets, hashes } : {}) };
  } catch (error) {
    return { name: probe.name, verdict: 'error de red o plazo', error: error.cause?.code || error.name };
  }
}

const results = await Promise.all(probes.map(inspect));
console.log('Resultados de una consulta pública fija desde GitHub Actions:');
for (const result of results) {
  console.log(JSON.stringify(result));
  const detail = [`HTTP ${result.status ?? '—'}`, result.verdict, `server: ${result.server || '—'}`, `tipo: ${result.type || '—'}`, ...(result.items !== undefined ? [`items: ${result.items}`] : []), ...(result.magnets !== undefined ? [`magnets: ${result.magnets}`, `hashes: ${result.hashes}`] : []), ...(result.error ? [`error: ${result.error}`] : [])].join('; ');
  console.log(`::notice title=${result.name}::${detail}`);
}
console.log('Nota: una respuesta exitosa no prueba ausencia de protección, compatibilidad sostenida ni reproducción.');
if (process.env.GITHUB_STEP_SUMMARY) {
  const { appendFile } = await import('node:fs/promises');
  const rows = results.map(r => `| ${r.name} | ${r.status ?? '—'} | ${r.verdict} | ${r.type || '—'} | ${r.server} |`).join('\n');
  await appendFile(process.env.GITHUB_STEP_SUMMARY, `## Prueba de proveedores públicos\n\n| Prueba | HTTP | Resultado | Tipo | Cabecera Server |\n|---|---:|---|---|---|\n${rows}\n\nUna respuesta puntual no garantiza que no exista protección, ni disponibilidad o reproducción. No se usaron cookies ni se sortearon desafíos.\n`);
}
