// Metadatos y hashes únicamente: no se descargan torrents ni vídeo.
import { defaults, getStreams } from '../addon/index.js';
// Keep Node alive while fetch timeouts and their promises settle.
const keepAlive = setInterval(() => {}, 1000);
const allProviders = defaults.providers.filter(p => p !== 'archive');
const group = Number(process.env.AUDIT_GROUP || 0);
if (!Number.isInteger(group) || group < 0 || group > 3) throw Error('Invalid audit group');
const groupSize = Math.ceil(allProviders.length / 4);
const providers = allProviders.slice(group * groupSize, (group + 1) * groupSize);
const samples = [
  { type: 'movie', id: 'tt1727587', meta: { name: 'Sintel', year: 2010 } },
  { type: 'series', id: 'tt0903747:1:1', meta: { name: 'Breaking Bad', year: 2008 } },
];
const animeSample = {
  type: 'series', id: 'tt20869502:1:1',
  meta: { name: 'Frieren: Beyond Journey\'s End', year: 2023, genres: ['Animation', 'Adventure'] }
};
async function check(provider, sample) {
  const stats = { http: {}, errors: 0, requests: 0 };
  const fetcher = async (url, opts) => {
    if (new URL(String(url)).hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { ...sample.meta } });
    stats.requests++;
    try {
      const response = await fetch(url, opts);
      stats.http[response.status] = (stats.http[response.status] || 0) + 1;
      return response;
    } catch (e) { stats.errors++; throw e; }
  };
  const streams = await getStreams(sample.type, sample.id, fetcher, { providers: [provider], limit: 30 });
  const hashes = streams.filter(s => /^[a-f0-9]{40}$/i.test(s.infoHash || '')).length;
  const status = Object.entries(stats.http).map(([k,v]) => `${k}:${v}`).join(',') || 'ninguna';
  return `${sample.type}: hashes=${hashes}, peticiones=${stats.requests}, HTTP=${status}, errores=${stats.errors}`;
}
// Each group creates at most four simultaneous provider checks, one title at a time.
for (let i = 0; i < providers.length; i += 4) {
  const group = providers.slice(i, i + 4);
  const results = await Promise.all(group.map(async provider => {
    const findings = [];
    const providerSamples = provider === 'tsukihime' ? [animeSample] : samples;
    // TorrentClaw solo entrega hashes con clave: sin ella no se audita para no apuntar un falso fallo.
    if (provider === 'torrentclaw' && !String(process.env.TORRENTCLAW_API_KEY || '').trim()) {
      return { provider, findings: ['sin TORRENTCLAW_API_KEY: fuente inactiva por diseño'] };
    }
    for (const sample of providerSamples) {
      try { findings.push(await check(provider, sample)); }
      catch (e) { findings.push(`${sample.type}: error ${e.name}`); }
    }
    return { provider, findings };
  }));
  for (const { provider, findings } of results) console.log(`::notice title=Auditoría ${provider}::${findings.join('; ')}. Cero resultados no demuestra fallo general.`);
}

clearInterval(keepAlive);
