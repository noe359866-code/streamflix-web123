import { formatStreamPresentation, isValidStreamStyle } from './presentation.js';
import { hashOf, matches, trackers } from './common.js';
import { LANGUAGE_BADGES, SPANISH_AUDIO, languagesOf } from './languages.js';
import { defaults } from './config.js';

// El campo del proveedor se analiza por separado para que una etiqueta de
// subtítulos al final del título no absorba una declaración de audio posterior.
function itemLanguages(item, mediaTitle) {
  const result = [...new Set([
    ...languagesOf(item.name || '', mediaTitle),
    ...languagesOf(typeof item.languages === 'string' ? item.languages : '')
  ])];
  const known = result.filter(language => language !== 'unknown');
  return known.length ? known : ['unknown'];
}

function stream(item, style, mediaTitle) {
  const declaredHash = hashOf(item.hash);
  const magnetHash = hashOf(item.magnet);
  if (declaredHash && magnetHash && declaredHash !== magnetHash) return null;
  const infoHash = declaredHash || magnetHash;
  if (!infoHash) return null;
  const size = Number(item.size);
  const totalSize = Number(item.totalSize);
  const detected = itemLanguages(item, mediaTitle);
  const badges = detected.filter(l => LANGUAGE_BADGES[l]).map(l => LANGUAGE_BADGES[l]);
  const sizeLabel = size > 0
    ? `💾 ${(size / 1073741824).toFixed(2)} GB${totalSize > size * 1.05 ? ` (pack ${(totalSize / 1073741824).toFixed(2)} GB)` : ''}`
    : '';
  const metaLine = [
    badges.length ? `🔊 ${badges.join(' · ')}` : '',
    item.source ? `⚡ ${item.source}` : '',
    Number.isFinite(Number(item.seeders)) ? `👤 ${Number(item.seeders)}` : '',
    sizeLabel
  ].filter(Boolean).join('  |  ');
  const details = [item.name, metaLine].filter(Boolean).join('\n');
  const sources = trackers(item.magnet);
  const hasFileIdx = Number.isInteger(item.fileIdx) && item.fileIdx >= 0;
  const formatted = style && style !== 'classic' && isValidStreamStyle(style)
    ? formatStreamPresentation(item, { style, resolution: quality(item), audio: badges })
    : { name: 'Torrent Pro', title: details };
  return {
    ...formatted,
    infoHash,
    ...(hasFileIdx ? { fileIdx: item.fileIdx } : {}),
    ...(sources.length ? { sources } : {}),
    _spanishAudio: detected.some(l => SPANISH_AUDIO.has(l))
  };
}

function quality(item) {
  const name = item.name || '';
  // 1080i, 1080 y HD sin sufijo son Full HD igual que 1080p: antes caían en «otra» y se perdían
  // cuando el usuario marcaba solo las resoluciones concretas.
  if (/\b(2160[pi]?|4k|uhd)\b/i.test(name)) return '2160p';
  if (/\b1080[pi]?\b/i.test(name)) return '1080p';
  if (/\b720[pi]?\b/i.test(name)) return '720p';
  return 'other';
}
export function selectStreams(candidates, { meta, type, season, episode, config }) {
  const items = candidates
    .filter(t => t && typeof t === 'object' && typeof t.name === 'string' && t.name.length > 0 && t.name.length <= 512
      && (typeof t.languages !== 'string' || t.languages.length <= 1024)
      && (t.verified || matches(meta.name, t.name, type, season, episode, meta.year)) && config.qualities.includes(quality(t)) && itemLanguages(t, meta.name).some(language => (config.languages || defaults.languages).includes(language)));
  const rank = { '2160p': 3, '1080p': 2, '720p': 1, other: 0 };
  items.sort((a, b) => config.sort === 'quality' ? rank[quality(b)] - rank[quality(a)] || (Number(b.seeders) || 0) - (Number(a.seeders) || 0) : (Number(b.seeders) || 0) - (Number(a.seeders) || 0));
  const streams = [];
  const byHash = new Map();
  for (const item of items) {
    const candidate = stream(item, config.streamStyle, meta.name);
    if (!candidate) continue;
    const previous = byHash.get(candidate.infoHash);
    if (previous === undefined) {
      byHash.set(candidate.infoHash, streams.length);
      streams.push(candidate);
    } else if (type === 'series' && item.verified && candidate.fileIdx !== undefined && streams[previous].fileIdx === undefined) {
      // La misma descarga, pero con archivo verificado: conservar la selección segura.
      streams[previous] = candidate;
    }
  }
  if (streams.length <= config.limit) return streams.map(stripInternal);
  // Los indexadores en castellano/latino no publican seeders: reservamos hasta 1/3 del cupo para que no queden ocultos tras el doblaje en inglés.
  const spanish = streams.filter(s => s._spanishAudio);
  if (!spanish.length || config.limit < 3) return streams.slice(0, config.limit).map(stripInternal);
  const topSpanish = spanish.slice(0, Math.min(spanish.length, Math.ceil(config.limit / 3)));
  const reserved = new Set(topSpanish);
  const picked = [...streams.slice(0, config.limit)];
  const missing = topSpanish.filter(s => !picked.includes(s));
  for (const s of missing) {
    for (let i = picked.length - 1; i >= 0; i--) {
      if (!reserved.has(picked[i]) && !picked[i]._spanishAudio) { reserved.add(s); picked[i] = s; break; }
    }
  }
  return picked.map(stripInternal);
}
function stripInternal({ _spanishAudio, ...streamObject }) {
  return streamObject;
}
