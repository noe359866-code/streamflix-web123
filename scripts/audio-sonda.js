#!/usr/bin/env node
/**
 * Sonda de RemuxDB desde GitHub Actions: solo lecturas, nada de UMBRA. Dice si
 * responde, cuántos títulos conoce y cómo etiqueta las pistas en español.
 */
import { randomUUID } from 'node:crypto';

const TITULOS = [
  ['White Christmas', 'tt0047673', '8c45b68ca396466f6e5a441975d1e370e507babd'],
  ['Age of Ultron', 'tt2395427', '21215de259c5a37f56cde05705392bbf94985576'],
  ['The Holdovers', 'tt14849194', 'a9f1a5825671cb0d144c845f295a88f1d85d0a16'],
  ['Muppet Christmas Carol', 'tt0104940', '6e7c7c2657e81fb7b7cf3b9c6f1dfd2b2a959b63'],
  ['Rocky', 'tt0075148', 'b71af3d4001e47c449346c6bca0468e7467bd859'],
  ['Shawshank', 'tt0111161', '84729aecfccd94c19d117e91df59bb2edca6dfdb'],
  ['A Christmas Story', 'tt0085334', '6a0522811e7fe40b43f7c33533abc5ab8501f805'],
  ['Hunger Games', 'tt1392170', 'ba74bfa58c36a10e49ab4ea29a431d1c7a45d44d'],
  ['Krampus', 'tt3850590', '9c7eca602347b6f310537a3268eafb4500bc3d95'],
  ['Harry Potter 1', 'tt0241527', 'b47882a62eedec7767aa86b7a866f1dd846c5357'],
  ['A Christmas Carol', 'tt0087056', '3ae48bd15bf9823d5ba937937d17b08354231567'],
  ['Deadpool & Wolverine', 'tt6263850', '5932c85fb90a2cc31a026adf887c4fd4f5d2729a'],
  ['Interstellar', 'tt0816692', '86bb6ae15a5cec1a3be3cf8b1eba1f15a48b9913'],
  ['Hershey', 'tt17055444', '3463d182549d2b26f60b68b01414ed29021d6509'],
  ['Fjord', 'tt35410859', 'a1781dd4fab5c91cc3a3f8d1f657a12d11f06c71'],
  ['Narnia', 'tt0363771', 'a3baee4634bece6c5a8abfe4a49e7e59ed56a400'],
  ['Gifted', 'tt4481414', 'b093bb626634892364efb0d11cc94ff57f8b074f'],
  ['Breaking Bad 1x01', 'tt0903747:1:1', '']
];
const base = 'https://remuxdb.1632022.xyz';
const id = randomUUID();
const lineas = [];
const etiquetas = new Map();
for (const [titulo, imdb, hash] of TITULOS) {
  const inicio = Date.now();
  try {
    const r = await fetch(`${base}/api/media/${encodeURIComponent(imdb)}/versions`, { headers: { 'X-Client-Id': id, Accept: 'application/json', 'User-Agent': 'streamflix-web123/1.0' }, signal: AbortSignal.timeout(20_000) });
    const texto = await r.text();
    let v = []; try { v = JSON.parse(texto); } catch { /* no es JSON */ }
    if (!Array.isArray(v)) { lineas.push(`${titulo}: ${r.status} no-lista ${texto.slice(0, 200)}`); continue; }
    const audio = item => (item.tracks || []).filter(t => /audio/i.test(t.kind));
    const es = item => audio(item).filter(t => /^(es|sp)/i.test(t.language || '') || /latin|castel|espa|spanish/i.test(t.title || ''));
    for (const item of v) for (const t of es(item)) { const k = `${t.language}|${t.title}`; etiquetas.set(k, (etiquetas.get(k) || 0) + 1); }
    const mio = v.filter(item => (item.sources || []).some(s => String(s.torrent_info_hash || '').toLowerCase() === hash));
    const conHash = v.filter(item => (item.sources || []).some(s => s.torrent_info_hash)).length;
    lineas.push(`${titulo}: ${r.status} ${texto.length}B ${Date.now() - inicio}ms versiones=${v.length} torrent=${conHash} es=${v.filter(i => es(i).length).length} MIO=${mio.length ? mio.map(i => audio(i).map(t => `${t.language}/${t.title}`).join(',')).join(' || ') : 'no'}`);
    if (titulo === 'Interstellar' && v[0]) lineas.push(`EJEMPLO fuentes=${JSON.stringify(v[0].sources).slice(0, 500)} pista=${JSON.stringify(audio(v[0])[0]).slice(0, 600)} dur=${v[0].duration} size=${v[0].size}`);
    if (r.status !== 200 && r.status !== 404) lineas.push(texto.slice(0, 200));
  } catch (error) { lineas.push(`${titulo}: ${error?.name} ${error?.cause?.code || error?.message}`); }
}
const total = [...etiquetas].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([k, n]) => `${n}x ${k}`);
const nota = (titulo, texto) => console.log(`::notice title=${titulo}::${texto.replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
nota('RemuxDB titulos', lineas.join('\n'));
nota('RemuxDB etiquetas', total.join('\n'));
