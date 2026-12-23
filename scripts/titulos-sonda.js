#!/usr/bin/env node
/** Temporal: ¿encuentra más buscar por el título en español? Solo busca. */
import { runtimeFetch } from '../addon/compat.js';
import { parseImdbSpanishTitles } from '../addon/spanish.js';
import { getCinemetaMetadata } from '../addon/cinemeta-meta.js';
import { matches } from '../addon/common.js';
import { languagesOf } from '../addon/languages.js';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36', 'Accept-Language': 'es-ES' };
const T = [['tt6468322', 2, 4], ['tt0944947', 8, 6], ['tt0096697', 10, 5], ['tt0903747', 5, 14], ['tt0413573', 16, 12], ['tt7134908', 1, 3], ['tt1520211', 3, 2], ['tt0411008', 2, 3], ['tt0108778', 9, 24], ['tt0364845', 5, 3]];
const get = async (url, options = {}) => { const r = await fetch(url, { ...options, signal: AbortSignal.timeout(12000) }); return { status: r.status, text: await r.text() }; };
const lineas = [];
const knaben = async query => { const r = await get('https://api.knaben.org/v1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, search_type: '100%', search_field: 'title', size: 100, hide_xxx: true }) }); return (JSON.parse(r.text).hits || []).map(t => t.title); };
const apibay = async query => JSON.parse((await get(`https://apibay.org/q.php?q=${encodeURIComponent(query)}&cat=200`)).text).map(t => t.name);
for (const [imdb, s, e] of T) {
  const p = n => String(n).padStart(2, '0');
  let linea = imdb;
  try {
    const [meta] = await getCinemetaMetadata('series', imdb, runtimeFetch);
    linea = `${meta.name} ${s}x${e}`;
    try { const r = await get(`https://www.imdb.com/title/${imdb}/releaseinfo/`, { headers: UA }); const t = parseImdbSpanishTitles(r.text); linea += ` | imdb ${r.status} ${[t.originalTitle, ...t.spanishTitles].join('/')}`; } catch (x) { linea += ` | imdb ${x.message}`; }
    let titulos = [];
    try {
      const q = `SELECT ?t ?o WHERE { ?i wdt:P345 "${imdb}". OPTIONAL { ?i wdt:P1476 ?o } OPTIONAL { { ?i rdfs:label ?t } UNION { ?i skos:altLabel ?t } FILTER(LANG(?t) IN ("es","es-419","es-mx")) } } LIMIT 30`;
      const r = await get(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'torrent-pro/1.0 (addon)' } });
      const b = JSON.parse(r.text).results.bindings;
      titulos = [...new Set([...b.map(x => x.o?.value), ...b.map(x => x.t?.value)].filter(Boolean))];
      linea += ` | wd ${r.status} ${titulos.join('/')}`;
    } catch (x) { linea += ` | wd ${x.message}`; }
    for (const titulo of titulos.filter(t => t.toLowerCase() !== meta.name.toLowerCase()).slice(0, 3)) {
      for (const cola of [`S${p(s)}E${p(e)}`, `${s}x${p(e)}`, `Cap ${s}${p(e)}`, `Temporada ${s}`]) {
        for (const [f, fn] of [['kn', knaben], ['ab', apibay]]) {
          try { const n = await fn(`${titulo} ${cola}`); const ok = n.filter(x => matches(titulo, x, 'series', s, e)); const es = ok.filter(x => languagesOf(x).some(l => ['latino', 'castellano', 'espanol'].includes(l))); if (n.length) linea += ` | ${f} «${titulo} ${cola}» ${n.length}/${ok.length}/${es.length} ${(es[0] || ok[0] || n[0] || '').slice(0, 60)}`; } catch (x) { linea += ` | ${f} ERR ${x.message.slice(0, 30)}`; }
        }
      }
    }
  } catch (x) { linea += ` ERROR ${x.message}`; }
  lineas.push(linea);
}
for (let i = 0; i < lineas.length; i += 1) console.log(`::notice title=Titulos ${i}::${lineas.slice(i, i + 1).join('\n').replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
