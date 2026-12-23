#!/usr/bin/env node
/** Sonda temporal, sin escrituras: qué sabe UMBRA antes de gastar una comprobación. */
import { writeFileSync } from 'node:fs';
import { runtimeFetch } from '../addon/compat.js';
import { DEFAULT_USER_AGENT, sanitizeCookie } from '../addon/umbra-aportar.js';
import { apiRequest, loadWork } from '../addon/umbra-api.js';
import { sessionFromPage } from './umbra-aportar-api.js';

const env = process.env;
const base = 'https://umbra-lat.org';
const out = {};
// Como `conSesion` en el aportador: se adopta la cookie que renueve el sitio.
const galletas = new Map(sanitizeCookie(env.UMBRA_COOKIE, { host: 'umbra-lat.org' }).pairs.map(p => [p.name, p.value]));
out.nombres = [...galletas.keys()];
out.renovadas = 0;
const conSesion = async (url, options = {}) => {
  const r = await runtimeFetch(url, { ...options, headers: { ...options.headers, Cookie: [...galletas].map(([n, v]) => `${n}=${v}`).join('; ') } });
  if (r.status === 401 || (r.status >= 300 && r.status < 400)) return r;
  for (const linea of r.headers.getSetCookie?.() || []) { const [, n, v] = linea.match(/^\s*([^=;\s]+)=([^;]+)/) || []; if (galletas.has(n) && galletas.get(n) !== v) { galletas.set(n, v); out.renovadas += 1; } }
  return r;
};
const context = { base, userAgent: DEFAULT_USER_AGENT };
const paso = async (nombre, tarea) => { try { out[nombre] = await tarea(); } catch (e) { out[nombre] = `error ${e.status || ''} ${String(e.message).slice(0, 200)} espera=${e.retryAfterMs || ''}`; } };
const recorta = (v, n = 900) => JSON.stringify(v ?? null).slice(0, n);

out.sesion_antes = (await conSesion(`${base}/api/sesion`, { headers: { Accept: 'application/json', 'User-Agent': DEFAULT_USER_AGENT } })).status;
const pagina = await conSesion(`${base}/aportar`, { headers: { Accept: 'text/html', 'User-Agent': DEFAULT_USER_AGENT }, redirect: 'manual' });
const { token, ...sesion } = sessionFromPage(await pagina.text(), `${base}/aportar`);
context.csrf = token;
out.pagina = [pagina.status, sesion];
out.csrf = Boolean(context.csrf);

const todos = [];
await paso('lista', async () => {
  for (let page = 1; page <= 8; page++) {
    const { data } = await apiRequest(conSesion, { ...context, path: '/api/aportes', query: { page } });
    const items = data.contributions || [];
    if (page === 1) out.claves_lista = [Object.keys(data), Object.keys(items[0] || {})];
    todos.push(...items);
    if (items.length < 50) break;
  }
  const cuenta = {};
  for (const i of todos) cuenta[i.state] = (cuenta[i.state] || 0) + 1;
  const dias = {};
  for (const i of todos) { const d = String(i.created_at).slice(0, 13); dias[d] = (dias[d] || 0) + 1; }
  return { total: todos.length, cuenta, por_hora: dias };
});
for (const id of env.IDS.split(' ')) await paso(`a${id}`, async () => {
  const { data } = await apiRequest(conSesion, { ...context, path: `/api/aportes/${id}` });
  const c = data.contribution; const p = c.payload || {};
  const f = (p.files || []).filter(x => !x.excluded);
  return [c.state, p.work_id, p.technical?.resolution, p.source?.identifier, f[0]?.size_bytes, f[0]?.path?.slice(-90), String(c.review_reason || '').slice(0, 120)].join(' | ');
});
const aprobado = await apiRequest(conSesion, { ...context, path: `/api/aportes/${env.IDS.split(' ')[0]}` }).then(r => r.data.contribution).catch(() => null);
if (aprobado) {
  const p = aprobado.payload;
  await paso('obra', async () => {
    const { work, limits } = await loadWork(conSesion, context, p.work_id);
    return { runtime: work.runtime, total: work.versions_total, version: recorta(work.versions?.[0], 2500), limits };
  });
  const dup = (nombre, files, source = p.source) => paso(nombre, async () => recorta((await apiRequest(conSesion, { ...context, path: '/api/aportes/duplicados/comprobar', method: 'POST', body: { work_id: p.work_id, kind: 'version', source, files } })).data));
  const archivos = p.files.map(f => ({ path: f.path, size_bytes: f.size_bytes, excluded: Boolean(f.excluded), episodes: (f.episodes || []).map(e => ({ season: e.season, episode: e.episode })) }));
  await dup('dup_completo', archivos);
  await dup('dup_sin_archivos', []);
  await dup('dup_archivo_cualquiera', [{ path: 'x.mkv', size_bytes: 1e9, excluded: false, episodes: [] }]);
  await dup('dup_hash_nuevo', [], { kind: 'torrent', identifier: 'a1'.repeat(20) });
  // Una fuente que UMBRA ya comprobó: «puedes seguir usando las ya comprobadas».
  await paso('ya_comprobada', async () => recorta((await apiRequest(conSesion, { ...context, path: '/api/aportes/fuente/verificar', method: 'POST', esperaMaxMs: 0, body: p.source })).data, 700));
}
for (const id of [2691, 61]) await paso(`w${id}`, async () => { const { work } = await loadWork(conSesion, context, id); return { t: work.title, runtime: work.runtime, total: work.versions_total, v: recorta(work.versions?.slice?.(0, 2), 1800) }; });
let texto = JSON.stringify(out, null, 1);
for (const s of [env.UMBRA_COOKIE, context.csrf, ...galletas.values()].filter(Boolean)) texto = texto.split(s.trim()).join('***');
writeFileSync('sonda.md', `Sonda temporal del cupo (solo consultas)\n\n\`\`\`json\n${texto.slice(0, 60000)}\n\`\`\`\n`);
