// Auditoría opt-in: consulta índices y puede descargar metadatos .torrent (máx. 4 MiB),
// pero no descarga vídeo ni contacta peers BitTorrent. Cero hashes no demuestra una caída.
import { AsyncLocalStorage } from 'node:async_hooks';
import { defaults, getStreams } from '../addon/index.js';
import { classifyError } from '../addon/errors.js';

if (process.env.LIVE_PROVIDER_AUDIT !== '1') {
  console.error('Auditoría de red desactivada. Usa LIVE_PROVIDER_AUDIT=1 AUDIT_GROUP=0 node scripts/providers-live-audit.js para autorizarla.');
  process.exitCode = 1;
} else {
  await audit();
}

async function audit() {
  const group = Number(process.env.AUDIT_GROUP || 0);
  if (!Number.isInteger(group) || group < 0 || group > 3) throw Error('Invalid audit group');
  const allProviders = defaults.providers.filter(p => !['archive', 'loc', 'nasa', 'europeana'].includes(p));
  const groupSize = Math.ceil(allProviders.length / 4);
  const providers = allProviders.slice(group * groupSize, (group + 1) * groupSize);
  const samples = [
    { type: 'movie', id: 'tt1727587', meta: { name: 'Sintel', year: 2010, genres: ['Animation'] } },
    { type: 'series', id: 'tt0903747:1:1', meta: { name: 'Breaking Bad', year: 2008 } }
  ];
  const animeSample = {
    type: 'series', id: 'tt20869502:1:1',
    meta: { name: "Frieren: Beyond Journey's End", year: 2023, genres: ['Animation', 'Adventure'] }
  };
  const scope = new AsyncLocalStorage();
  const nativeFetch = globalThis.fetch;
  const keepAlive = setInterval(() => {}, 1000);

  // Se instrumenta el fetch global de ESTE proceso. Así fetcher === fetch sigue siendo
  // verdadero y se ejercitan gates/cooldowns/caché; un wrapper pasado como argumento no lo hacía.
  globalThis.fetch = async (url, options) => {
    const context = scope.getStore();
    if (!context) return nativeFetch(url, options);
    if (new URL(String(url)).hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { ...context.sample.meta } });
    context.stats.requests++;
    try {
      const response = await nativeFetch(url, options);
      context.stats.http[response.status] = (context.stats.http[response.status] || 0) + 1;
      return response;
    } catch (error) { context.stats.networkErrors++; throw error; }
  };

  const check = (provider, sample) => {
    const stats = { http: {}, networkErrors: 0, requests: 0 };
    return scope.run({ sample, stats }, async () => {
      const diagnostics = { errors: [] };
      const streams = await getStreams(sample.type, sample.id, globalThis.fetch, { providers: [provider], limit: 30 }, diagnostics);
      const hashes = streams.filter(s => /^[a-f0-9]{40}$/i.test(s.infoHash || '')).length;
      const status = Object.entries(stats.http).map(([code, count]) => `${code}:${count}`).join(',') || 'ninguna';
      const state = diagnostics.errors.length ? diagnostics.errors.map(error => error.code).join(',')
        : diagnostics.skipped?.includes(provider) ? 'no aplica' : hashes ? 'resultados' : 'vacío válido';
      return `${sample.type}: estado=${state}, hashes=${hashes}, peticiones=${stats.requests}, HTTP=${status}, erroresRed=${stats.networkErrors}`;
    });
  };

  try {
    // A lo sumo cuatro proveedores a la vez; el transporte impone además sus límites globales.
    for (let i = 0; i < providers.length; i += 4) {
      const results = await Promise.all(providers.slice(i, i + 4).map(async provider => {
        const findings = [];
        for (const sample of provider === 'tsukihime' ? [animeSample] : samples) {
          try { findings.push(await check(provider, sample)); }
          catch (error) { findings.push(`${sample.type}: ${classifyError(error).code}`); }
        }
        return { provider, findings };
      }));
      for (const { provider, findings } of results) {
        console.log(`::notice title=Auditoría ${provider}::${findings.join('; ')}. No verifica reproducción ni disponibilidad general.`);
      }
    }
  } finally {
    clearInterval(keepAlive);
    globalThis.fetch = nativeFetch;
  }
}
