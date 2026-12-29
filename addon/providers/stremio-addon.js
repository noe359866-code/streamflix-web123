import { AddonError } from '../errors.js';
import { objectRows } from '../provider-support.js';
import { ADULT_RELEASE_TITLE, PUBLIC_TRACKERS, magnetUri, parseSize, safeBytes, safeSeeders, sanitizeTrackers } from '../common.js';
import { json } from './support.js';

/**
 * Addons de Stremio de terceros que devuelven torrents por info-hash.
 * Solo se consulta `/stream/{type}/{id}.json` con IMDb; la respuesta se
 * convierte en magnets y se valida igual que el resto de fuentes torrent.
 * Cada origen puede cambiarse con su variable `*_BASE_URL` (solo HTTPS).
 */
export const STREMIO_ADDON_PROVIDERS = Object.freeze({
  torrentio: Object.freeze({ id: 'torrentio', source: 'Torrentio', urlEnv: 'TORRENTIO_BASE_URL', defaultBase: 'https://torrentio.strem.fun' }),
  peerflix: Object.freeze({ id: 'peerflix', source: 'Peerflix', urlEnv: 'PEERFLIX_BASE_URL', defaultBase: 'https://peerflix.mov' }),
  torrentsdb: Object.freeze({ id: 'torrentsdb', source: 'TorrentsDB', urlEnv: 'TORRENTSDB_BASE_URL', defaultBase: 'https://torrentsdb.com' }),
  freeclaw: Object.freeze({ id: 'freeclaw', source: 'FreeClaw', urlEnv: 'FREECLAW_BASE_URL', defaultBase: 'https://freeclaw.duckbuck812.workers.dev' }),
  // Magnetio: el perfil por defecto acota el servidor a 4K/1080p y español
  // (`qualities=4k,1080p`, verificado en vivo el 26-dic-2026), que es lo que el
  // aportador admite; el resto de fuentes cubren 720p y otros idiomas en el addon.
  magnetio: Object.freeze({ id: 'magnetio', source: 'Magnetio', urlEnv: 'MAGNETIO_BASE_URL', defaultBase: 'https://magnetio.peterdsp.dev/sort=qualityseeders|limit=10|prewarm=1|prewarmLimit=3|qualities=4k,1080p|languages=es|subtitleLanguages=es' }),
  // A petición expresa del propietario (26-dic-2026): Comet, MediaFusion y
  // LatinoBox se añaden como fuentes por defecto, como FreeClaw. Comet y
  // MediaFusion son instancias públicas compartidas y rate-limited; la
  // instancia pública de Comet devuelve sobre todo streams debrid (sin clave de
  // debrid pueden no llegar torrents) y la de MediaFusion depende de la
  // configuración del perfil. `off` los omite a todos.
  //
  // LatinoBox (español latino y castellano, P2P sin cuenta): su manifiesto raíz
  // declara `configurationRequired: true` y, verificado en vivo el 26-dic-2026,
  // el `/stream` de la raíz devuelve solo un stream aviso («configura primero»,
  // sin infoHash: el parser lo descarta). El valor por defecto es el perfil P2P
  // público que genera su propio configurador (la ruta `/c/<token>` de
  // «Instalar en Stremio (modo P2P)»: cascada latino→castellano, 2160p/1080p/
  // 720p/480p, sin CAM, sin clave de TorBox — el token no lleva ningún secreto).
  // Con ese perfil la ruta estándar devuelve torrents con infoHash (verificado
  // en vivo). Quien quiera otro perfil (solo latino, TorBox propio…: su clave
  // viajaría en la URL) lo fija con `LATINOBOX_BASE_URL` (origen + ruta `/c/…`,
  // como Magnetio); `off` lo omite.
  comet: Object.freeze({ id: 'comet', source: 'Comet', urlEnv: 'COMET_BASE_URL', defaultBase: 'https://comet.elfhosted.com' }),
  mediafusion: Object.freeze({ id: 'mediafusion', source: 'MediaFusion', urlEnv: 'MEDIAFUSION_BASE_URL', defaultBase: 'https://mediafusion.elfhosted.com' }),
  // TorrentClaw (26-dic-2026, a petición del propietario de «buscar más»): addon
  // público sin cuenta ni clave (plan gratuito: 15 streams por título) con
  // `configurationRequired: false` y streams P2P con infoHash en la raíz
  // `https://torrentclaw.com/api/stremio` (verificado en vivo: película y
  // serie por IMDb). Sirve desde su base agregada de 30+ fuentes (incluidas
  // MejorTorrent, DonTorrent, PelisPanda y DivxTotal), no scrapea por petición.
  // No se usa su API con clave (`TORRENTCLAW_API_KEY`, de uso personal según
  // sus términos): solo este endpoint público de addon, como Torrentio.
  // `TORRENTCLAW_BASE_URL=off` lo omite; con la URL de su configurador se
  // puede fijar un perfil propio (idioma preferido, filtros).
  torrentclaw: Object.freeze({ id: 'torrentclaw', source: 'TorrentClaw', urlEnv: 'TORRENTCLAW_BASE_URL', defaultBase: 'https://torrentclaw.com/api/stremio' }),
  // Meteor (26-dic-2026, a petición del propietario): addon de matching
  // «conservador y consciente de franquicias» verificado en vivo en película y
  // serie por IMDb. Solo devuelve streams P2P con infoHash (más un aviso de
  // donación sin hash, que el parser descarta) y mucho castellano/latino. Su
  // perfil viaja en la ruta `/v2/<token>` (blob opaco/cifrado facilitado por el
  // propietario): ese token es la credencial del perfil, así que si se
  // regenera se fija el nuevo con `METEOR_BASE_URL`; `off` lo omite. Sus stats
  // van en `description` y los seeders en `behaviorHints.seeders` (ver parser).
  meteor: Object.freeze({ id: 'meteor', source: 'Meteor', urlEnv: 'METEOR_BASE_URL', defaultBase: 'https://meteorfortheweebs.midnightignite.me/v2.ey1veyqkCUkgwQMjkuuSFPQ1FIn_sTYe-L-4LFn1OYgUfLNza73WEeDQlVIFeJTjbwaIPyXiLw9_gVT-t2Umz3zLCH4da8nUi4rwXUVITJ2rOAK8SJpCF_9Mj7bY41NvW4taU19mAwYR-qtm44x0PMSCTcnT-VwP54WHykpp4Ps7GJdnCLspqyg8nvwGuBdUmciSSELl3H_MGx3we48v7WHt5HJ8R92zgXoihD87gzsLYhTNq_3cL_KkwrfF1vm2UxeF5yf9xGQk-tb6kKi7Ddisy1mD99CBFlUCZSyHFuCg7nprv6soJiALhLHSTadRRh0hHmvfyROz2qlxdw84O4RLwAhgzFZa_BfMCQkh_cjawNtdOgCiYNMuHyj0qWY6hnsKSa2QN5q8VUnFZ_O0EdMiNFLTiPx5QToJ6VfuNzkUZsWi9kbGVMR0IHfFAo32xJqS_sKJFzyKK-qOxI5-PFKb19lQFiagY-l4AoJhl1ixz8yDEdmYKRTf0wtGjljJvvhqrh93zHKGyeNbJet8sVe0eDYgnsPyDyLnUI1l_torYQZGC1BjVM6AaBzGSENIhvfcJdpj587ITiQymiHqZ_cZ1T2_kVoXPTB-ep04rYs7JQrLpIeCq-Uvjox2o3fmknWNQjd1epPbFr3g-8-auEuxN08__If0EViF__xvz7zi8JuXbg8BkMrDumIHszRDvkLdO40jmzcidHYcA4T1Bh0XKYeEamEI9KSMnG-dxXMxtj9DYpbYxkWxPOVmT8L8PEBrlFiH3xNsY_Q0VAut9gpmbm-ABSH4nLXjNsY' }),
  // Spanish Streams (26-dic-2026, a petición del propietario): addon en
  // Beamup de torrents solo con audio en español (latino/castellano), verificado
  // en vivo en película y serie por IMDb. Mismo contrato `/stream/tt…` que el
  // resto; `SPANISHSTREAMS_BASE_URL=off` lo omite. Sus catálogos no se
  // proxifican (solo se consumen los streams, como con el resto de anidados).
  spanishstreams: Object.freeze({ id: 'spanishstreams', source: 'Spanish Streams', urlEnv: 'SPANISHSTREAMS_BASE_URL', defaultBase: 'https://965d83ef8484-stremio-latino.baby-beamup.club' }),
  // StremThru Torz (26-dic-2026): perfil facilitado por el propietario con
  // `indexers: null` y almacén P2P sin token. La ruta contiene la
  // configuración codificada, no un manifiesto público de Magnetar.
  // Disponibilidad del tercero pendiente de comprobar en despliegue.
  stremthru: Object.freeze({ id: 'stremthru', source: 'StremThru Torz', urlEnv: 'STREMTHRU_BASE_URL', defaultBase: 'https://stremthru.13377001.xyz/stremio/torz/eyJpbmRleGVycyI6bnVsbCwic3RvcmVzIjpbeyJjIjoicDJwIiwidCI6IiJ9XX0=' }),
  latinobox: Object.freeze({ id: 'latinobox', source: 'LatinoBox', urlEnv: 'LATINOBOX_BASE_URL', defaultBase: 'https://latinobox.daleplay.biz/c/eyJ1c2VyS2V5IjoidXNyX3AycF9jZDRjMTg0MzgyY2RlNTQxYzBhIiwidG9yYm94QXBpS2V5IjoiIiwicmVzb2x1dGlvbnMiOlsiMjE2MHAiLCIxMDgwcCIsIjcyMHAiLCI0ODBwIl0sIm1heFNpemVHQiI6MTIwLCJhbGxvd0NhbSI6ZmFsc2UsIm9ubHlDYWNoZWQiOmZhbHNlLCJsYW5nTW9kZSI6ImNhc2NhZGVfbGF0aW5vIn0' })
});

const MAX_STREAMS = 100;
const AUDIO_LINE_RE = /^(?:🔊|🌐|🎙️)/u;
// FreeClaw pone las banderas antes de «🎧 Multi-audio»: el icono no abre la
// línea. Para la evidencia de audio aceptamos esos iconos en cualquier parte,
// pero nunca una línea que declare subtítulos.
const AUDIO_EVIDENCE_RE = /(?:🔊|🌐|🎙️|🎧)/u;
const SUBTITLE_LINE_RE = /^💬|\b(?:subs?|subt[ií]tulos?)\b/i;
const spanishAudioEvidence = line => /\p{Regional_Indicator}/u.test(line)
  && /\b(?:latino|castellano|español|espanol|spanish)\b/i.test(line);
// Torrentio a veces pone las banderas en una línea propia, sin 🔊/🎧.
// Las banderas solas son evidencia de audio; una línea de subtítulos no lo es.
const flagAudioEvidence = line => /\p{Regional_Indicator}/u.test(line) && !SUBTITLE_LINE_RE.test(line);

export function validStremioBase(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export function stremioBase(spec, env = process.env) {
  const configured = String(env?.[spec.urlEnv] ?? '').trim();
  if (configured) return validStremioBase(configured);
  return validStremioBase(spec.defaultBase);
}

/**
 * Perfiles que ya fijan el español en la propia URL del addon (`languages=es`
 * en Magnetio). El addon filtra en su servidor por audio español, pero sus
 * `streams` no lo repiten en `name`/`title`: sin esta marca, el filtro estricto
 * del aportador los descartaba como «idioma sin etiqueta» y Magnetio parecía
 * una fuente muda. La marca dice de dónde viene la declaración; la
 * verificación de audio (RemuxDB/TorrentClaw/pistas) sigue mandando después.
 */
const PERFIL_ESPANOL_RE = /\blanguages=(?:[^|&]*,)?es(?:[,|&_-]|$)/i;
const MARCA_PERFIL_ES = '🌐 Español (perfil del addon)';

export function perfilDeclaraEspanol(spec, env = process.env) {
  const base = stremioBase(spec, env);
  return base ? PERFIL_ESPANOL_RE.test(base) : false;
}

export function marcarPerfilEspanol(items, spec, env = process.env) {
  if (!Array.isArray(items) || !items.length || !perfilDeclaraEspanol(spec, env)) return items;
  return items.map(item => {
    if (!item || typeof item !== 'object') return item;
    const lenguajes = typeof item.languages === 'string' ? item.languages : '';
    if (lenguajes.includes(MARCA_PERFIL_ES)) return item;
    // `perfilEspanol` viaja con el torrent para que el informe pueda decir
    // «idioma según el perfil del addon» y no «según el nombre»: es una
    // declaración del perfil, no una pista del release.
    return { ...item, perfilEspanol: true, languages: [lenguajes, MARCA_PERFIL_ES].filter(Boolean).join(' ').slice(0, 240) };
  });
}

function cleanText(value, max = 250) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Convierte `streams[]` de un addon de Stremio en filas de torrent con BTIH válido. */
export function parseStremioStreams(data, source) {
  if (!data || !Array.isArray(data.streams)) throw new SyntaxError(`Formato de respuesta ${source} inválido`);
  const items = [];
  const seen = new Set();
  for (const entry of objectRows(data.streams)) {
    const hash = typeof entry?.infoHash === 'string' && /^[a-f0-9]{40}$/i.test(entry.infoHash.trim())
      ? entry.infoHash.trim().toLowerCase()
      : null;
    const fileIdx = Number.isSafeInteger(entry?.fileIdx) && entry.fileIdx >= 0 ? entry.fileIdx : null;
    // Un mismo torrent puede aportar archivos distintos (p. ej. episodios de
    // un pack): no colapsamos esos índices, solo el duplicado exacto.
    const streamKey = `${hash}:${fileIdx ?? ''}`;
    if (!hash || seen.has(streamKey)) continue;
    // Meteor pone las stats en `description` (no en `title`) y antepone 📄/📁 al nombre.
    // StremThru/Torz puede llevar el título release en description mientras
    // title contiene solo las stats. Conservamos ambas para no perder el
    // título, el idioma ni la calidad al construir el nombre del candidato.
    const lines = [...new Set([entry.title, entry.description].flatMap(value =>
      String(value || '').split('\n').map(line => cleanText(line)).filter(Boolean)
    ))];
    // Sin filename, el nombre sale del título; si además trae línea de audio
    // («🔊 🇲🇽 Latino…», como Spanish Streams) y el `name` del addon lleva la
    // calidad en una de sus líneas, se conservan: sin eso el release perdería
    // idioma y calidad de cara a los filtros. Una línea de subtítulos nunca se
    // copiará al nombre como si declarase audio.
    const audioLine = lines.find(line => line !== lines[0] && !SUBTITLE_LINE_RE.test(line)
      && (AUDIO_LINE_RE.test(line) || /\p{Regional_Indicator}/u.test(line))) || '';
    const nameLines = String(entry.name || '').split('\n').map(line => cleanText(line)).filter(Boolean);
    const qualityHint = nameLines.find(line => /\b(?:2160p|1080p|720p|480p|4k|uhd|remux|blu-?ray|web-?dl|webrip)\b/i.test(line)) || nameLines[1] || '';
    const fallbackTitle = (lines.find(line => /^[📄📁]/u.test(line)) || lines[0] || '').replace(/^[📄📁]\s*/u, '');
    const fallbackName = [fallbackTitle, audioLine, audioLine ? qualityHint : ''].filter(Boolean).join(' ');
    const filename = cleanText(entry?.behaviorHints?.filename || '', 250);
    // El filename puede estar localizado o ser genérico. Conservamos las líneas
    // de release como evidencia interna para que el validador pueda usar el
    // título original sin perder el nombre de archivo que muestra el cliente.
    const releaseTitles = lines
      .filter(line => !/(?:👤|👥|💾|⚙️|📡|🏆)/u.test(line))
      .slice(0, 4);
    // El filename de Torz identifica el archivo, pero puede no repetir el
    // release completo; conservamos description como evidencia de idioma y
    // calidad aunque el nombre final proceda de behaviorHints.filename.
    const name = cleanText(filename || fallbackName, 250);
    if (!name || ADULT_RELEASE_TITLE.test(name)) continue;
    seen.add(streamKey);
    const stats = lines.join(' ');
    // Meteor no trae 👤 en el texto: sus seeders van en behaviorHints.seeders.
    const seeders = safeSeeders(stats.match(/(?:👤|👥)\s*([\d.,]+)/u)?.[1]?.replace(/[.,]/g, ''))
      ?? safeSeeders(entry?.behaviorHints?.seeders);
    const declaredSize = parseSize(stats.match(/💾\s*([\d.,]+\s*[KMGT]i?B)/iu)?.[1] ?? '');
    // Algunos addons solo informan el tamaño del archivo en behaviorHints.videoSize.
    const videoSize = safeBytes(entry?.behaviorHints?.videoSize);
    const size = declaredSize || videoSize;
    // Evidencia de idioma del título/description que el filename no trae (la
    // línea 🔊/🌐/🎙️ de audio y el folderName de los packs): sin conservarla, un
    // release en español con nombre genérico llegaba como «unknown» y el
    // filtro de idiomas (addon y aportador) lo descartaba. Solo líneas de
    // AUDIO: las de subtítulos (💬) no valen como pista de audio.
    const evidence = [
      ...lines.filter(line => !SUBTITLE_LINE_RE.test(line) && (AUDIO_EVIDENCE_RE.test(line)
        || spanishAudioEvidence(line) || flagAudioEvidence(line)))
        // Sin el título del release, el detector puede tratar las banderas
        // anteriores a «multi»/«Atmos» como parte de un título desconocido.
        // Sólo las líneas nuevas que el filtro anterior descartaba reciben la
        // marca; las evidencias que ya conservaba mantienen su contenido exacto.
        .map(line => !AUDIO_LINE_RE.test(line) && !spanishAudioEvidence(line)
          && (AUDIO_EVIDENCE_RE.test(line) || flagAudioEvidence(line)) ? `audio ${line}` : line),
      cleanText(entry?.behaviorHints?.folderName || '')
    ].filter(Boolean).join(' ').slice(0, 240);
    const trackers = (Array.isArray(entry.sources) ? entry.sources : [])
      .filter(value => typeof value === 'string' && value.startsWith('tracker:'))
      .map(value => value.slice('tracker:'.length).replace(/[\u0000-\u0020\u007f\u200b-\u200d\ufeff]+/g, ''));
    items.push({
      source,
      name,
      hash,
      magnet: magnetUri(hash, name, sanitizeTrackers([...trackers, ...PUBLIC_TRACKERS])),
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {}),
      ...(evidence ? { languages: evidence } : {}),
      ...(fileIdx !== null ? { fileIdx } : {}),
      ...(filename && releaseTitles.length ? { _releaseTitles: releaseTitles } : {})
    });
    if (items.length >= MAX_STREAMS) break;
  }
  return items;
}

/**
 * Instancias de Stremio que pierden su perfil devuelven 200 con un único stream
 * de aviso («not configured», «cuenta suspendida»…) sin infoHash. Eso no es una
 * búsqueda vacía: es una fuente que no puede aportar nada hasta que su dueño la
 * arregle, y no debe costar una petición por título.
 */
const AVISO_INSTANCIA_RE = /(?:not\s+configured|configuration\s+could\s+not\s+be\s+read|unconfigured|no\s+debrid\s+service|suspendid[oa]|bloquead[oa]|cuenta\s+(?:bloqueada|suspendida))/i;

/** Devuelve el aviso de la instancia (sin torrents) o `null` si la respuesta es normal. */
export function avisoDeInstancia(data) {
  const streams = Array.isArray(data?.streams) ? data.streams : [];
  if (!streams.length || streams.some(entry => typeof entry?.infoHash === 'string' && /^[a-f0-9]{40}$/i.test(entry.infoHash.trim()))) return null;
  for (const entry of objectRows(streams)) {
    const texto = [entry?.title, entry?.description, entry?.name].filter(Boolean).join(' ');
    if (!AVISO_INSTANCIA_RE.test(texto)) continue;
    return cleanText(texto, 160) || 'la instancia no está configurada';
  }
  return null;
}

export async function queryStremioAddon(fetcher, spec, { type, imdb, season, episode }, env = process.env) {
  const base = stremioBase(spec, env);
  if (!base || !['movie', 'series'].includes(type)) return [];
  if (typeof imdb !== 'string' || !/^tt\d{1,10}$/.test(imdb)) return [];
  let id = imdb;
  if (type === 'series') {
    const s = Number(season);
    const e = Number(episode);
    if (!Number.isInteger(s) || !Number.isInteger(e) || s < 1 || e < 1 || s > 999 || e > 999) return [];
    id = `${imdb}:${s}:${e}`;
  }
  const data = await json(fetcher, `${base}/stream/${type}/${id}.json`);
  const items = parseStremioStreams(data, spec.source);
  if (!items.length) {
    const aviso = avisoDeInstancia(data);
    if (aviso) {
      // `UPSTREAM_UNCONFIGURED` no inventa torrents: la tanda sigue sin esa fuente
      // y el cortacircuitos de su puerta la deja en paz el resto de la ejecución.
      throw new AddonError('UPSTREAM_UNCONFIGURED', `${spec.source} no puede buscar: ${aviso}`, 503);
    }
  }
  return items;
}
