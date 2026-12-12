import { formatStreamPresentation, isValidStreamStyle } from './presentation.js';
import { PUBLIC_TRACKERS, hashOf, magnetUri, matches, safeBytes, safeSeeders, trackers } from './common.js';
import { magnetTrackerList } from './providers/support.js';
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

export { safeSeeders };

function stream(item, style, detected, resolution) {
  const declaredHash = hashOf(item.hash);
  const magnetHash = hashOf(item.magnet);
  if (declaredHash && magnetHash && declaredHash !== magnetHash) return null;
  const infoHash = declaredHash || magnetHash;
  if (!infoHash) return null;
  const size = safeBytes(item.size);
  const totalSize = safeBytes(item.totalSize);
  const seeders = safeSeeders(item.seeders);
  const badges = detected.filter(l => LANGUAGE_BADGES[l]).map(l => LANGUAGE_BADGES[l]);
  const sizeLabel = size > 0
    ? `💾 ${(size / 1073741824).toFixed(2)} GB${totalSize > size * 1.05 ? ` (pack ${(totalSize / 1073741824).toFixed(2)} GB)` : ''}`
    : '';
  const metaLine = [
    badges.length ? `🔊 ${badges.join(' · ')}` : '',
    item.source ? `⚡ ${item.source}` : '',
    seeders !== undefined ? `👤 ${seeders}` : '',
    sizeLabel
  ].filter(Boolean).join('  |  ');
  const details = [item.name, metaLine].filter(Boolean).join('\n');
  const sources = trackers(item.magnet);
  const hasFileIdx = Number.isInteger(item.fileIdx) && item.fileIdx >= 0;
  const formatted = style && style !== 'classic' && isValidStreamStyle(style)
    ? formatStreamPresentation(item, { style, resolution, audio: badges })
    : { name: 'Magnetar', title: details };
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
function subtitleBadges(raw) {
  if (typeof raw !== 'string') return [];
  const out = [];
  const seen = new Set();
  for (const [, body] of raw.matchAll(/\[\s*Subs?\s+([^\]\r\n]{1,40})\]/gi)) {
    const label = body.trim();
    const ids = languagesOf(label).filter(id => id !== 'unknown' && LANGUAGE_BADGES[id]);
    if (!ids.length) {
      const clean = label.replace(/[<>&"']/g, '').trim().slice(0, 24);
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        out.push({ id: 'sub-other', label: `Sub ${clean}` });
      }
      continue;
    }
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id: `sub-${id}`, label: `Sub ${LANGUAGE_BADGES[id]}` });
    }
  }
  return out.slice(0, 6);
}

/**
 * Vista estructurada SOLO para `/api/torrent-search`: conserva bytes, seeders nulos,
 * subtítulos y un magnet reconstruido con trackers públicos validados (sin `xs`/`dn` ajenos).
 * Nunca se adjunta al objeto stream de Stremio.
 */
function webTorrentDetail(item, candidate, detected, resolution) {
  const name = String(item.name || '').slice(0, 300);
  const size = safeBytes(item.size);
  const totalSize = safeBytes(item.totalSize);
  const seeders = safeSeeders(item.seeders);
  return {
    infoHash: candidate.infoHash,
    name,
    magnet: magnetUri(candidate.infoHash, name, [...magnetTrackerList(item.magnet), ...PUBLIC_TRACKERS]),
    quality: resolution,
    sizeBytes: size > 0 ? size : null,
    totalSizeBytes: totalSize > 0 ? totalSize : null,
    seeders: seeders ?? null,
    languages: detected.map(id => ({ id, label: LANGUAGE_BADGES[id] || 'Idioma sin etiqueta' })),
    subtitles: subtitleBadges(`${typeof item.languages === 'string' ? item.languages.slice(0, 1024) : ''}\n${name}`),
    source: typeof item.source === 'string' && item.source.trim() ? item.source.trim().slice(0, 80) : null,
    fileIdx: Number.isInteger(candidate.fileIdx) ? candidate.fileIdx : null
  };
}

export function selectStreams(candidates, { meta, type, season, episode, config, collect = null }) {
  // Analyze each release once: sorting previously re-ran quality detection on
  // every comparison and rendering repeated the relatively expensive language scan.
  const allowedLanguages = config.languages || defaults.languages;
  const items = [];
  for (const item of candidates) {
    if (!item || typeof item !== 'object' || typeof item.name !== 'string' || !item.name.length || item.name.length > 512
      || (typeof item.languages === 'string' && item.languages.length > 1024)
      || !(item.verified || matches(meta.name, item.name, type, season, episode, meta.year))) continue;
    const resolution = quality(item);
    if (!config.qualities.includes(resolution)) continue;
    const detected = itemLanguages(item, meta.name);
    if (!detected.some(language => allowedLanguages.includes(language))) continue;
    items.push({ item, resolution, detected, seeders: safeSeeders(item.seeders) ?? 0 });
  }
  const rank = { '2160p': 3, '1080p': 2, '720p': 1, other: 0 };
  items.sort((a, b) => config.sort === 'quality'
    ? rank[b.resolution] - rank[a.resolution] || b.seeders - a.seeders
    : b.seeders - a.seeders);
  const streams = [];
  const byHash = new Map();
  const details = Array.isArray(collect) ? new Map() : null;
  for (const { item, detected, resolution } of items) {
    const candidate = stream(item, config.streamStyle, detected, resolution);
    if (!candidate) continue;
    const previous = byHash.get(candidate.infoHash);
    if (previous === undefined) {
      byHash.set(candidate.infoHash, streams.length);
      streams.push(candidate);
      details?.set(candidate.infoHash, { item, candidate, detected, resolution });
    } else if (type === 'series' && item.verified && candidate.fileIdx !== undefined && streams[previous].fileIdx === undefined) {
      // La misma descarga, pero con archivo verificado: conservar la selección segura.
      streams[previous] = candidate;
      details?.set(candidate.infoHash, { item, candidate, detected, resolution });
    }
  }
  const finish = list => {
    if (details) {
      for (const entry of list) {
        const detail = details.get(entry.infoHash);
        if (detail) collect.push(webTorrentDetail(detail.item, detail.candidate, detail.detected, detail.resolution));
      }
    }
    return list.map(stripInternal);
  };
  if (streams.length <= config.limit) return finish(streams);
  // Los indexadores en castellano/latino no publican seeders: reservamos hasta 1/3 del cupo para que no queden ocultos tras el doblaje en inglés.
  const spanish = streams.filter(s => s._spanishAudio);
  if (!spanish.length || config.limit < 3) return finish(streams.slice(0, config.limit));
  const topSpanish = spanish.slice(0, Math.min(spanish.length, Math.ceil(config.limit / 3)));
  const reserved = new Set(topSpanish);
  const picked = [...streams.slice(0, config.limit)];
  const missing = topSpanish.filter(s => !picked.includes(s));
  for (const s of missing) {
    for (let i = picked.length - 1; i >= 0; i--) {
      if (!reserved.has(picked[i]) && !picked[i]._spanishAudio) { reserved.add(s); picked[i] = s; break; }
    }
  }
  return finish(picked);
}
function stripInternal({ _spanishAudio, ...streamObject }) {
  return streamObject;
}
