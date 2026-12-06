// Sonda temporal: mide cuántos embeds de la API de SpinFlix resuelven a HLS.
const API = 'https://lamoviebot.tvymas.workers.dev';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function say(title, message) {
  console.log(`::notice title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
function warn(title, message) {
  console.log(`::warning title=${title.replace(/[\r\n]/g, ' ')}::${String(message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
}
function host(url) {
  try { return new URL(url).hostname; } catch { return '?'; }
}
function redact(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch { return String(url).slice(0, 80); }
}
async function json(url) {
  const response = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

let embeds = 0;
let withHls = 0;
const hosts = new Map();
const samples = [];

try {
  const lists = ['/peliculas?page=1', '/series?page=1', '/animes?page=1'];
  for (const list of lists) {
    let data;
    try { data = await json(`${API}${list}`); } catch (error) { warn(`Lista ${list}`, error.message); continue; }
    const items = (data.movies || data.series || data.animes || data.results || data.data || []).slice(0, 3);
    for (const item of items) {
      let detail;
      try { detail = await json(item.url || `${API}${list.replace(/\?.*/, '')}/${item.slug}`); } catch (error) { warn(`Detalle ${item.slug || item.title}`, error.message); continue; }
      const videoEmbeds = detail.embeds?.video || [];
      for (const embed of videoEmbeds) {
        embeds++;
        const embedHost = host(embed.link);
        hosts.set(embedHost, (hosts.get(embedHost) || 0) + 1);
        let resolved = null;
        try { resolved = await json(embed.stream_url); } catch (error) { warn(`Stream ${embedHost}`, error.message); }
        const hls = resolved?.videos?.hls || [];
        if (hls.length) {
          withHls++;
          samples.push(`${item.title || item.slug}: ${hls.length} HLS en ${embedHost} → ${redact(hls[0])}`);
        }
        const statuses = (resolved?.videos?.hls_status || []).length;
        say(`Embed ${embedHost}`, `${item.title || item.slug}: type=${embed.type}, hls=${hls.length}, status=${statuses}`);
      }
    }
  }
  say('Resumen', `embeds=${embeds}, conHLS=${withHls}, hosts=${[...hosts].map(([h, n]) => `${h}:${n}`).join(',')}`);
  if (samples.length) say('Muestras HLS', samples.slice(0, 5).join(' | '));
  else warn('Muestras HLS', 'Ningún embed devolvió HLS.');
} catch (error) {
  warn('Sonda API', `${error.name}: ${error.message}`);
}
