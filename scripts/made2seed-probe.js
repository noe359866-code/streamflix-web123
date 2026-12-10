// Sonda de evaluación de made2seed.org: averigua qué manda el servidor de verdad
// (sin JavaScript) antes de escribir un adaptador. Solo páginas públicas.
const BASE = 'https://made2seed.org';
const UA = 'StreamFlix/1.0 (public metadata connectivity test)';

import { writeFileSync } from 'node:fs';
const out = [];
function say(line) { out.push(line); console.log(line); }
function window_(body, index, before = 200, after = 1200) {
  const start = Math.max(0, index - before);
  return body.slice(start, index + after).replace(/\s+/g, ' ');
}
function count(body, re) { return (body.match(re) || []).length; }

async function get(url) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(20000),
    headers: { 'User-Agent': UA, Accept: 'text/html, application/json, application/xml;q=0.9, */*;q=0.5' },
    redirect: 'follow'
  });
  return { status: r.status, type: (r.headers.get('content-type') || '').split(';')[0], body: await r.text() };
}

try {
  const search = await get(`${BASE}/search?q=tt0848228`);
  const links = [...new Set([...search.body.matchAll(/href="((?:https:\/\/made2seed\.org)?\/(?:movies|series)\/[^"#?]+)"/g)].map(m => m[1]))];
  say(`BUSQUEDA HTTP ${search.status}; tipo ${search.type}; ${search.body.length} caracteres; fichas ${links.length}`);
  say(`FICHAS ${links.slice(0, 5).join(' | ')}`);
  const challenge = /just a moment|checking your browser|cf-chl-|captcha/i.test(search.body);
  say(`DESAFIO ${challenge ? 'si' : 'no'}`);

  const target = links.find(link => link.includes('/movies/')) || links[0];
  if (!target) {
    say('FICHA sin destinos que seguir');
  } else {
    const page = await get(target.startsWith('http') ? target : `${BASE}${target}`);
    say(`FICHA ${target} HTTP ${page.status}; tipo ${page.type}; ${page.body.length} caracteres`);
    say(`MAGNETS ${count(page.body, /magnet:\?[^"'<> ]+/gi)}`);
    say(`TORRENTFILES ${count(page.body, /\/torrent\/[a-f0-9]{40}\.torrent/gi)}`);
    say(`HEX40 ${count(page.body, /\b[a-f0-9]{40}\b/gi)}`);
    say(`DATAHASH ${count(page.body, /data-(?:hash|infohash|info-hash|torrent-hash)=/gi)}`);
    say(`XDATA ${count(page.body, /x-data=/gi)}`);
    say(`AJAXREF ${[...new Set([...page.body.matchAll(/\/ajax\/[a-z0-9/_{}.\-$]+/gi)].map(m => m[0]))].slice(0, 8).join(' | ')}`);

    const firstMagnet = page.body.search(/magnet:\?/i);
    if (firstMagnet >= 0) say(`MUESTRA_MAGNET ${window_(page.body, firstMagnet)}`);
    const firstHash = page.body.search(/\b[a-f0-9]{40}\b/i);
    if (firstHash >= 0) say(`MUESTRA_HASH40 ${window_(page.body, firstHash)}`);
    const firstTorrentFile = page.body.search(/\/torrent\/[a-f0-9]{40}\.torrent/i);
    if (firstTorrentFile >= 0) say(`MUESTRA_TORRENTFILE ${window_(page.body, firstTorrentFile)}`);
    const firstSeeds = page.body.search(/\bseeds?\b/i);
    if (firstSeeds >= 0) say(`MUESTRA_SEEDS ${window_(page.body, firstSeeds)}`);
    const firstQuality = page.body.search(/(?:2160p|1080p|720p)\b/i);
    if (firstQuality >= 0) say(`MUESTRA_CALIDAD ${window_(page.body, firstQuality)}`);
    const firstXdata = page.body.search(/x-data=/i);
    if (firstXdata >= 0) say(`MUESTRA_XDATA ${window_(page.body, firstXdata, 60, 500)}`);
  }

  for (const path of ['/ajax/torrents?q=clayface', '/ajax/search?q=clayface', '/ajax/magnet/470349', '/ajax/torrent/470349']) {
    try {
      const r = await get(`${BASE}${path}`);
      say(`AJAX ${path} HTTP ${r.status}; tipo ${r.type}; ${r.body.length} caracteres; ${r.body.slice(0, 160).replace(/\s+/g, ' ')}`);
    } catch (e) {
      say(`AJAX ${path} ${e.cause?.code || e.name}: ${e.message}`);
    }
  }
} catch (e) {
  say(`ERROR ${e.cause?.code || e.name}: ${e.message}`);
}

writeFileSync('probe-made2seed.txt', `${out.join('\n')}\n`);
