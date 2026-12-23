#!/usr/bin/env node
/** Sonda temporal, solo lecturas: qué se sabe de los borradores que se quedaron a medias. */
import { writeFileSync } from 'node:fs';
import { runtimeFetch } from '../addon/compat.js';
import { DEFAULT_USER_AGENT, sanitizeCookie } from '../addon/umbra-aportar.js';
import { apiRequest, loadWork } from '../addon/umbra-api.js';
import { REMUXDB_BASE, TORRENTCLAW_BASE, crearConsultorAudio } from '../addon/umbra-audio.js';
import { deducirOrigen } from '../addon/umbra-release.js';
import { lookupWebTitles } from '../addon/web-torrents.js';
import { findTorrent } from './umbra-aportar-api.js';

const ids = String(process.env.IDS).split(/\s+/).filter(Boolean);
const env = process.env;
const context = { base: 'https://umbra-lat.org', userAgent: DEFAULT_USER_AGENT, cookie: sanitizeCookie(env.UMBRA_COOKIE, { host: 'umbra-lat.org' }).header };
const consultor = crearConsultorAudio({ fetcher: runtimeFetch, env });
const out = [];
const pedir = async (url, init = {}) => {
  try {
    const r = await runtimeFetch(url, { ...init, headers: { Accept: 'application/json', 'User-Agent': 'streamflix-web123/1.0', ...init.headers }, signal: AbortSignal.timeout(25000) });
    const t = await r.text();
    try { return { status: r.status, data: JSON.parse(t) }; } catch { return { status: r.status, data: null, texto: t.slice(0, 80) }; }
  } catch (e) { return { status: 0, error: e?.name }; }
};
const base = n => String(n || '').split('/').pop();

for (const id of ids) {
  const d = { id };
  out.push(d);
  try {
    const { data } = await apiRequest(runtimeFetch, { ...context, path: `/api/aportes/${id}` });
    const c = data.contribution; const p = c.payload || {};
    const inc = (p.files || []).filter(f => !f.excluded);
    Object.assign(d, { estado: c.state, rev: c.revision, claves: id === ids[0] ? Object.keys(c) : undefined, work: p.work_id ?? c.work_id, hash: p.source?.identifier, src: p.technical?.source, res: p.technical?.resolution,
      dur: inc[0]?.duration_seconds, audio: (p.technical?.audio || []).map(a => a.language).join(), n: inc.length, archivo: inc[0]?.path?.slice(0, 160), eps: inc.flatMap(f => f.episodes || []).slice(0, 3).map(e => `${e.season}x${e.episode}`).join() });
    const { work } = await loadWork(runtimeFetch, context, d.work);
    Object.assign(d, { titulo: work.title, original: work.original_title, anio: work.year, tipo: work.kind || work.media_type, ext: work.external_id });
    if (id === ids[0]) d.obra_claves = Object.keys(work);
  } catch (e) { d.error = String(e.message).slice(0, 150); if (e.session) break; }
}
const conHash = async d => {
  if (!d.hash) return;
  const serie = /series|tv|show/i.test(d.tipo || '');
  let imdb = /^tt\d+$/.test(d.ext || '') ? d.ext : null;
  for (const q of new Set([d.original, d.titulo].filter(Boolean))) {
    if (imdb) break;
    try {
      const { titles = [] } = JSON.parse((await lookupWebTitles(new URLSearchParams({ q, type: serie ? 'series' : 'movie' }), runtimeFetch, env)).body);
      imdb = titles.find(t => Math.abs(Number(t.year) - Number(d.anio)) <= 1)?.imdbId || null;
    } catch { /* nada */ }
  }
  d.imdb = imdb;
  const [s, e] = (d.eps || '').split(',')[0].split('x');
  const k = await pedir('https://api.knaben.org/v1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: d.hash.toUpperCase(), search_type: '100%', search_field: 'hash', size: 20, hide_unsafe: false }) });
  d.knaben = `${k.status}:${(k.data?.hits || []).filter(h => String(h.hash).toLowerCase() === d.hash).map(h => `${h.tracker}|${h.title}`).slice(0, 4).join(' ## ')}`;
  const a = await pedir(`https://apibay.org/q.php?q=${d.hash}`);
  d.apibay = `${a.status}:${Array.isArray(a.data) ? a.data.map(x => x.name).slice(0, 2).join('##') : a.texto || a.error}`;
  const c = await pedir(`https://torrents-csv.com/service/search?q=${d.hash}&size=5`);
  d.csv = `${c.status}:${(c.data?.torrents || []).map(x => x.name).slice(0, 2).join('##')}`;
  if (!imdb) return;
  const r = await pedir(`${REMUXDB_BASE}/api/media/${encodeURIComponent(serie && s ? `${imdb}:${s}:${e}` : imdb)}/versions`, { headers: { 'X-Client-Id': crypto.randomUUID() } });
  const lista = Array.isArray(r.data) ? r.data : r.data?.versions || [];
  d.remux = `${r.status}:${lista.length}:` + lista.flatMap(v => (v.sources || []).filter(x => String(x.torrent_info_hash).toLowerCase() === d.hash).map(x => x.filename)).slice(0, 3).join(' ## ');
  if (env.TORRENTCLAW_API_KEY) {
    const t = await pedir(`${TORRENTCLAW_BASE}/api/v1/search?imdbid=${imdb}&limit=1${serie && s ? `&season=${s}` : ''}`, { headers: { Authorization: `Bearer ${env.TORRENTCLAW_API_KEY.trim()}` } });
    const todos = (t.data?.results || []).flatMap(o => o.torrents || []);
    d.claw = `${t.status}:${todos.length}:` + todos.filter(x => String(x.infoHash).toLowerCase() === d.hash).map(x => [x.rawTitle, x.sourceType, x.quality, x.scanStatus].join('|')).join(' ## ');
  }
  try {
    const f = await findTorrent(runtimeFetch, { ...env, UMBRA_TITULO: d.original || d.titulo, UMBRA_ANIO: String(d.anio || ''), UMBRA_IMDB: imdb, UMBRA_TIPO: serie ? 'series' : 'movie', ...(s ? { UMBRA_TEMPORADA: s, UMBRA_EPISODIO: e } : {}) }, undefined, consultor);
    d.otros = [f.torrent, ...(f.alternativas || [])].map(t => `${t.infoHash === d.hash ? '=' : ''}${deducirOrigen([], t.name) || '-'}|${(t.languages || []).map(l => l.id).join('+')}|${t.name}`.slice(0, 170));
  } catch (err) { d.otros = `${err.motivo || 'error'}: ${String(err.message).slice(0, 160)}`; }
};
const cola = [...out];
await Promise.all([1, 2, 3].map(async () => { while (cola.length) { const d = cola.shift(); try { await conHash(d); } catch (e) { d.error = String(e.message).slice(0, 120); } } }));
let texto = JSON.stringify({ borradores: out, audio: consultor.resumen() }, null, 1);
for (const s of [env.UMBRA_COOKIE, env.TORRENTCLAW_API_KEY].filter(Boolean)) texto = texto.split(s.trim()).join('***');
const partes = texto.match(/[\s\S]{1,55000}/g);
partes.forEach((p, i) => writeFileSync(`sonda-${i}.md`, `Sonda temporal de borradores (solo lecturas) ${i + 1}/${partes.length}\n\n\`\`\`json\n${p}\n\`\`\`\n`));
console.log(`${out.length} borradores leídos, ${partes.length} parte(s)`);
