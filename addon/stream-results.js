import { extractMediaSpecs, formatStreamPresentation, isValidStreamStyle } from './presentation.js';
import {
  ADULT_RELEASE_TITLE,
  PUBLIC_TRACKERS,
  comparableTitle,
  hashOf,
  magnetUri,
  matchesWithPreparedTitle,
  normalize,
  safeBytes,
  safeSeeders,
  sanitizeTrackers
} from './common.js';
import { magnetTrackerList } from './providers/support.js';
import { LANGUAGE_BADGES, SPANISH_AUDIO, languageTrackFeatures, languagesOf } from './languages.js';
import { defaults } from './config.js';
import { otroAnio, otroPais, pareceOtraSerie } from './series-title.js';
import { episodeMatches, seasonNumbers } from './episodes.js';
import { copiasFalsas, esPackDePeliculas, noEsLaPelicula } from './release-sanity.js';
import { esOtraPelicula } from './otras-peliculas.js';

const QUALITY_2160_RE = /\b(2160[pi]?|4k|uhd)\b/i;
const QUALITY_1080_RE = /\b1080[pi]?\b/i;
const QUALITY_720_RE = /\b720[pi]?\b/i;
const LOW_SOURCE_RE = /\b(?:hdcam|camrip|telesync|hdts|tsrip|telecine|hdtc|workprint|dvdscr)\b/i;
const RICH_TOKEN_RE = /\b(?:remux|bluray|blu-ray|bdrip|web-?dl|webrip|hevc|x265|h\.?265|av1|x264|h\.?264|hdr10\+?|dolby[.\s_-]?vision|dovi|10bit|atmos|truehd|dts(?:-?hd)?|ddp|eac3|ac3|aac|flac|5\.1|7\.1)\b/gi;
const SUBTITLE_BRACKET_RE = /\[\s*Subs?\s+([^\]\r\n]{1,40})\]/gi;
const COMPOUND_SUBTITLE_MARKERS = [
  [/\b(?:vostfr|subfrench)\b/i, 'frances'],
  [/\bkorsub\b/i, 'coreano'],
  [/\b(?:espsub|subesp)\b/i, 'espanol'],
  [/\b(?:engsub|subeng)\b/i, 'ingles'],
  [/\bjapsub\b/i, 'japones'],
  [/\b(?:chssub|chtsub)\b/i, 'chino'],
  [/\b(?:chs|cht)\b/i, 'chino']
];
const RESOLUTION_RANK = { '2160p': 3, '1080p': 2, '720p': 1, other: 0 };
const EMPTY_LIST = Object.freeze([]);
const EXPLICIT_EPISODE_RE = /\b[ST]\d{1,3}[\s._-]*[EC]\d{1,4}(?!\d)|\b\d{1,3}x\d{1,4}(?!\d|p\b)/gi;

function normalizeRawLangsField(languages) {
  if (typeof languages === 'string') return languages.trim();
  if (Array.isArray(languages)) {
    return languages
      .map(entry => (typeof entry === 'string' ? entry : (entry?.label || entry?.id || '')))
      .filter(Boolean)
      .join(' ')
      .trim();
  }
  return '';
}

// El campo del proveedor se analiza por separado para que una etiqueta de
// subtítulos al final del título no absorba una declaración de audio posterior.
function itemLanguages(item, mediaTitle, cache = null) {
  const rawName = item.name || '';
  const rawLangs = normalizeRawLangsField(item.languages);
  // mediaTitle es constante dentro de selectStreams. La caché local evita
  // repetir todo el detector cuando varias fuentes publican el mismo release.
  // Si se encontró por su título en español, ese es el que hay que apartar: sin él,
  // «Juego de Tronos» parecía alemán por el «de».
  const titulo = item.titulo || mediaTitle;
  const key = `${rawName.length}:${rawName}\u0000${rawLangs.length}:${rawLangs}\u0000${titulo}`;
  if (cache?.has(key)) return cache.get(key);
  const fromName = languagesOf(rawName, titulo);
  let result = fromName;
  if (rawLangs) {
    const fromField = languagesOf(rawLangs);
    const merged = [];
    for (const lang of fromName) {
      if (lang !== 'unknown' && !merged.includes(lang)) merged.push(lang);
    }
    for (const lang of fromField) {
      if (lang !== 'unknown' && !merged.includes(lang)) merged.push(lang);
    }
    const hasSpecificSpanish = merged.includes('latino') || merged.includes('castellano');
    const clean = hasSpecificSpanish ? merged.filter(lang => lang !== 'espanol') : merged;
    result = clean.length ? clean : ['unknown'];
  }
  // La caché es privada de la selección: los consumidores no reciben este
  // arreglo y no pueden mutarlo desde fuera.
  cache?.set(key, result);
  return result;
}

function itemTrackFeatures(item) {
  const rawLanguages = normalizeRawLangsField(item.languages);
  // La fusión de varias fuentes no prueba que una misma Torrent tenga varios
  // audios. Los flags ya muestran los idiomas detectados en cada release; sólo
  // una marca explícita «multi audio» añade este metadato genérico.
  return languageTrackFeatures(`${item.name || ''} ${rawLanguages}`);
}

function mergeLanguages(first, second) {
  const merged = [];
  for (const lang of first) {
    if (lang !== 'unknown' && !merged.includes(lang)) merged.push(lang);
  }
  for (const lang of second) {
    if (lang !== 'unknown' && !merged.includes(lang)) merged.push(lang);
  }
  const hasSpecificSpanish = merged.includes('latino') || merged.includes('castellano');
  const clean = hasSpecificSpanish ? merged.filter(lang => lang !== 'espanol') : merged;
  return clean.length ? clean : ['unknown'];
}

// Descarta spam adulto inyectado por indexadores genéricos sin bloquear obras legítimas
// cuyo título propio contenga «xXx» o «Adult» (p. ej. «xXx», «Young Adult»).
function isAdultRelease(name, normMediaTitle) {
  if (!ADULT_RELEASE_TITLE.test(name)) return false;
  if (!normMediaTitle) return true;
  const normRelease = ` ${normalize(name)} `;
  const stripped = normRelease.split(` ${normMediaTitle} `).join(' ');
  return ADULT_RELEASE_TITLE.test(stripped);
}

function resolveCandidateHash(item) {
  const declaredHash = hashOf(item.hash);
  const magnetHash = item.magnet ? hashOf(item.magnet) : null;
  if (declaredHash && magnetHash && declaredHash !== magnetHash) return null;
  return declaredHash || magnetHash;
}

function collectTrackersFromMagnets(magnets) {
  if (!magnets.length) return [];
  const raw = [];
  for (const magnet of magnets) {
    const list = magnetTrackerList(magnet);
    for (let i = 0; i < list.length; i++) raw.push(list[i]);
  }
  return raw.length ? sanitizeTrackers(raw) : [];
}

function cleanSourceLabel(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

function addSourceLabel(list, rawSource, promoteFirst = false) {
  const clean = cleanSourceLabel(rawSource);
  if (!clean) return;
  const existingIdx = list.findIndex(s => s.toLowerCase() === clean.toLowerCase());
  if (existingIdx >= 0) {
    if (promoteFirst && existingIdx > 0) {
      const [picked] = list.splice(existingIdx, 1);
      list.unshift(picked);
    }
    return;
  }
  if (promoteFirst) {
    list.unshift(clean);
    if (list.length > 8) list.length = 8;
  } else if (list.length < 8) {
    list.push(clean);
  }
}

export function formatFusedSource(sourceNames) {
  if (!Array.isArray(sourceNames) || !sourceNames.length) return '';
  if (sourceNames.length === 1) return sourceNames[0];
  return `${sourceNames[0]} +${sourceNames.length - 1}`;
}

function releaseRichnessScore(name, lowSource) {
  const raw = String(name || '');
  const matches = raw.match(RICH_TOKEN_RE);
  const specScore = matches ? Math.min(24, new Set(matches.map(t => t.toLowerCase())).size * 4) : 0;
  const resScore = QUALITY_2160_RE.test(raw) || QUALITY_1080_RE.test(raw) || QUALITY_720_RE.test(raw) ? 2 : 0;
  const lenScore = Math.min(3, Math.floor(raw.length / 24));
  return specScore + resScore + lenScore - (lowSource ? 5 : 0);
}

function mergedSwarmSpecs(names) {
  const seen = new Set();
  const merged = [];
  for (const name of names) {
    for (const spec of extractMediaSpecs(name)) {
      if (!seen.has(spec)) {
        seen.add(spec);
        merged.push(spec);
      }
    }
  }
  return merged.slice(0, 8);
}

export { safeSeeders };

function buildStream(entry, style) {
  const { infoHash, item, fileIdx, detected, resolution, effectiveSeeders, effectiveSize, effectiveTotalSize, magnets, sourceNames, multiAudio, multiLanguage } = entry;
  const size = effectiveSize;
  const totalSize = effectiveTotalSize;
  const seeders = effectiveSeeders;
  const fusedSource = formatFusedSource(sourceNames) || cleanSourceLabel(item.source);
  const badges = detected.filter(l => LANGUAGE_BADGES[l]).map(l => LANGUAGE_BADGES[l]);
  const trackBadges = [
    multiAudio ? '🎵 Multi audio' : '',
    multiLanguage ? '🌐 Multi idioma' : ''
  ].filter(Boolean);
  const presentationBadges = [...badges, ...trackBadges];
  const sizeLabel = size > 0
    ? `💾 ${(size / 1073741824).toFixed(2)} GB${totalSize > size * 1.05 ? ` (pack ${(totalSize / 1073741824).toFixed(2)} GB)` : ''}`
    : '';
  const metaLine = [
    badges.length ? `🔊 ${badges.join(' · ')}` : '',
    trackBadges.length ? trackBadges.join(' · ') : '',
    fusedSource ? `⚡ ${fusedSource}` : '',
    seeders !== undefined ? `👤 ${seeders}` : '',
    sizeLabel
  ].filter(Boolean).join('  |  ');
  const details = [item.name, metaLine].filter(Boolean).join('\n');
  const cleanTrackers = collectTrackersFromMagnets(magnets);
  const sources = cleanTrackers.map(tr => `tracker:${tr}`);
  const hasFileIdx = Number.isInteger(fileIdx) && fileIdx >= 0;
  const presentationInput = (
    seeders !== safeSeeders(item.seeders)
    || size !== safeBytes(item.size)
    || totalSize !== safeBytes(item.totalSize)
    || fusedSource !== item.source
  )
    ? {
        ...item,
        ...(fusedSource ? { source: fusedSource } : {}),
        ...(seeders !== undefined ? { seeders } : {}),
        ...(size > 0 ? { size } : {}),
        ...(totalSize > 0 ? { totalSize } : {})
      }
    : item;
  const formatted = style && style !== 'classic' && isValidStreamStyle(style)
    ? formatStreamPresentation(presentationInput, { style, resolution, audio: presentationBadges })
    : { name: 'Magnetar', title: details };
  const primaryLang = detected[0] || 'unknown';
  return {
    ...formatted,
    infoHash,
    ...(hasFileIdx ? { fileIdx } : {}),
    ...(sources.length ? { sources } : {}),
    behaviorHints: {
      bingeGroup: `magnetar-${resolution}-${primaryLang}`,
      ...(size > 0 ? { videoSize: size } : {})
    },
    _spanishAudio: entry.spanishAudio
  };
}

function quality(item) {
  const name = item.name || '';
  // 1080i, 1080 y HD sin sufijo son Full HD igual que 1080p: antes caían en «otra» y se perdían
  // cuando el usuario marcaba solo las resoluciones concretas.
  // «UHD BDRip 1080p» o «4K Remastered 1080p» se copiaron de un 4K, pero no lo son.
  if (/\b2160[pi]?\b/i.test(name)) return '2160p';
  if (QUALITY_1080_RE.test(name)) return '1080p';
  if (QUALITY_720_RE.test(name)) return '720p';
  return QUALITY_2160_RE.test(name) ? '2160p' : 'other';
}

function subtitleBadges(raw) {
  if (typeof raw !== 'string') return [];
  const out = [];
  const seen = new Set();
  for (const [, body] of raw.matchAll(SUBTITLE_BRACKET_RE)) {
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
  for (const [re, id] of COMPOUND_SUBTITLE_MARKERS) {
    if (seen.has(id) || !LANGUAGE_BADGES[id] || !re.test(raw)) continue;
    seen.add(id);
    out.push({ id: `sub-${id}`, label: `Sub ${LANGUAGE_BADGES[id]}` });
  }
  if (languageTrackFeatures(raw).multiSubtitles && !seen.has('multi')) {
    seen.add('multi');
    out.push({ id: 'sub-other', label: 'Sub Multi' });
  }
  return out.slice(0, 6);
}

// Fecha de publicación real cuando una fuente la publica (celda de fecha o
// `pubDate` RSS): se normaliza a ISO y cualquier valor dudoso se descarta en
// vez de estimarse.
function itemPublishedAt(item) {
  const raw = typeof item?.publishedAt === 'string' ? item.publishedAt
    : typeof item?.pubDate === 'string' ? item.pubDate : '';
  const text = raw.trim();
  if (!text) return null;
  const time = Date.parse(text);
  if (!Number.isFinite(time)) return null;
  const date = new Date(time);
  const year = date.getUTCFullYear();
  // Date.parse rueda las fechas ISO imposibles (31 de febrero → 3 de marzo).
  // Si el valor trae prefijo ISO en UTC o es solo fecha, los componentes
  // UTC deben coincidir con los publicados; en otro formato (RSS con zona
  // propia) manda el parseo, como hasta ahora.
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?=$|[T\s])/);
  const utcIso = text.endsWith('Z') || /^\d{4}-\d{2}-\d{2}$/.test(text);
  if (iso && utcIso && (year !== Number(iso[1]) || date.getUTCMonth() + 1 !== Number(iso[2]) || date.getUTCDate() !== Number(iso[3]))) {
    return null;
  }
  // ISO completa: las fuentes con hora (RARBG, RSS) conservan la hora real
  // para que la edad pueda decir «hace 3 horas»; las de solo fecha llegan a
  // medianoche UTC y el cliente las muestra por días.
  return year >= 1990 && year <= 2100 ? date.toISOString() : null;
}

// Edad relativa tal cual la publica la fuente («6 months ago»); sin esa forma
// exacta no se conserva nada para no inventar una fecha.
function itemAgeText(item) {
  const raw = typeof item?.ageText === 'string' ? item.ageText.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
  return raw && /\b(?:minute|hour|day|week|month|year)s?\s+ago\b/i.test(raw) ? raw : null;
}

/**
 * Vista estructurada SOLO para `/api/torrent-search`: conserva bytes, seeders nulos,
 * especificaciones técnicas verificadas, fuentes fusionadas, subtítulos y un magnet
 * reconstruido con trackers públicos (reutilizando los trackers ya saneados en `builtStream`).
 * Nunca se adjunta al objeto stream de Stremio.
 */
function webTorrentDetail(entry, builtStream) {
  const { infoHash, item, detected, resolution, effectiveSeeders, effectiveLeechers, publishedAt, ageText, effectiveSize, effectiveTotalSize, rawLanguages, allNames, sourceNames, providerNames = [], perfilEspanol, multiAudio, multiLanguage } = entry;
  const name = String(item.name || '').slice(0, 300);
  const size = effectiveSize;
  const totalSize = effectiveTotalSize;
  const seeders = effectiveSeeders;
  const alreadySanitized = Array.isArray(builtStream.sources)
    ? builtStream.sources.filter(s => typeof s === 'string' && s.startsWith('tracker:')).map(s => s.slice(8))
    : [];
  const fusedSource = formatFusedSource(sourceNames) || cleanSourceLabel(item.source);
  const subtitleContext = `${rawLanguages.join('\n').slice(0, 1024)}\n${allNames.join('\n').slice(0, 1024)}`;
  const languageBadges = detected.map(id => ({ id, label: LANGUAGE_BADGES[id] || 'Idioma sin etiqueta' }));
  if (multiAudio) languageBadges.push({ id: 'multi-audio', label: '🎵 Multi audio' });
  if (multiLanguage) languageBadges.push({ id: 'multi-language', label: '🌐 Multi idioma' });
  return {
    infoHash,
    name,
    magnet: magnetUri(infoHash, name, [...alreadySanitized, ...PUBLIC_TRACKERS]),
    quality: resolution,
    specs: mergedSwarmSpecs(allNames),
    sizeBytes: size > 0 ? size : null,
    totalSizeBytes: totalSize > 0 ? totalSize : null,
    seeders: seeders ?? null,
    leechers: effectiveLeechers ?? null,
    publishedAt: publishedAt || null,
    ageText: ageText || null,
    languages: languageBadges,
    subtitles: subtitleBadges(subtitleContext),
    source: fusedSource ? fusedSource.slice(0, 80) : null,
    sources: sourceNames.length ? [...sourceNames] : (fusedSource ? [fusedSource] : []),
    // Id de la fuente que encontró el torrent (`torrentio`, `magnetio`, `knaben`…)
    // y todas las que devolvieron el mismo info-hash. `null` si la fuente no se
    // identificó (resultados antiguos o de un proveedor sin id).
    provider: providerNames[0] || cleanSourceLabel(item.provider).toLowerCase() || null,
    providers: providerNames.length ? [...providerNames] : (cleanSourceLabel(item.provider) ? [cleanSourceLabel(item.provider).toLowerCase()] : []),
    // El español de este torrent no lo dice el release, lo declara el perfil del
    // addon (Magnetio `languages=es`). El informe lo usa como «idioma según».
    ...(perfilEspanol === true ? { perfilEspanol: true } : {}),
    fileIdx: Number.isInteger(builtStream.fileIdx) ? builtStream.fileIdx : null
  };
}

function pickQuotaEntries(entries, limit) {
  if (!Number.isInteger(limit) || limit <= 0) return [];
  if (entries.length <= limit) return entries;
  if (limit < 3) return entries.slice(0, limit);
  // Los indexadores en castellano/latino no publican seeders: reservamos hasta 1/3 del cupo para que no queden ocultos tras el doblaje en español ausente de semillas.
  const quota = Math.ceil(limit / 3);
  const topSpanish = [];
  for (const entry of entries) {
    if (!entry.spanishAudio) continue;
    topSpanish.push(entry);
    if (topSpanish.length >= quota) break;
  }
  if (!topSpanish.length) return entries.slice(0, limit);
  const reserved = new Set(topSpanish);
  const picked = entries.slice(0, limit);
  const pickedSet = new Set(picked);
  for (const spanish of topSpanish) {
    if (pickedSet.has(spanish)) continue;
    for (let i = picked.length - 1; i >= 0; i--) {
      if (!reserved.has(picked[i]) && !picked[i].spanishAudio) {
        reserved.add(spanish);
        pickedSet.delete(picked[i]);
        picked[i] = spanish;
        pickedSet.add(spanish);
        break;
      }
    }
  }
  return picked;
}

const firstYear = value => Number(String(value ?? '').match(/(?:19|20)\d{2}/)?.[0]) || 0;

export function selectStreams(candidates, { meta, type, season, episode, config, collect = null, extraLimit = 0, extraOut = null, otrasPeliculas = [], titleAliases = null }) {
  const allowedLanguages = config.languages || defaults.languages;
  const allowedLangSet = new Set(allowedLanguages);
  const allowedQualities = new Set(config.qualities);
  const mediaTitle = meta?.name || '';
  const mediaYear = meta?.year;
  const normMediaTitle = normalize(mediaTitle);
  const compMediaTitle = comparableTitle(mediaTitle);
  const paddedMediaTitle = compMediaTitle ? ` ${compMediaTitle} ` : '';
  const yearStr = mediaYear ? String(mediaYear) : '';
  // Títulos alternativos en español (IMDb/Wikidata), p. ej. «Duna» por «Dune» o
  // «Juego de Tronos» por «Game of Thrones»: un addon anidado ya resolvió la
  // obra por IMDb, pero su nombre puede venir localizado y sin verificar no
  // superaba la guarda de título. Valen con la misma guarda de año/episodio;
  // el resto de filtros (otra serie, pack, tamaño) no cambia.
  const preparedAliases = [];
  {
    const vistos = new Set([compMediaTitle]);
    const fuente = Array.isArray(titleAliases) ? titleAliases : meta?.titleAliases;
    for (const titulo of Array.isArray(fuente) ? fuente : []) {
      const comp = comparableTitle(String(titulo || ''));
      if (comp.length < 3 || vistos.has(comp)) continue;
      vistos.add(comp);
      preparedAliases.push({ titulo: String(titulo).trim(), comp, padded: ` ${comp} ` });
      if (preparedAliases.length >= 4) break;
    }
  }

  // Contener el título no basta en una serie: «Dragon Ball Super» no es «Dragon Ball».
  // Lo que un proveedor ya comprobó (por IMDb, por ejemplo) no se discute.
  const anioSerie = type === 'series' ? firstYear(mediaYear ?? meta?.releaseInfo) : 0;
  const anioEpisodio = anioSerie && Array.isArray(meta?.videos)
    ? firstYear(meta.videos.find(video => Number(video?.season) === Number(season) && Number(video?.episode ?? video?.number) === Number(episode))?.released) : 0;
  const esAjeno = name => type === 'series' && (pareceOtraSerie(name, mediaTitle) || otroPais(name, mediaTitle, meta?.country) || otroAnio(name, mediaTitle, anioSerie, anioEpisodio));

  // Los addons Stremio pueden poner un filename localizado y mantener el título
  // original en title/description. Esos títulos son evidencia adicional, nunca
  // una verificación automática: cada alternativa pasa las mismas guardas.
  const titleMatch = name => {
    if (matchesWithPreparedTitle(compMediaTitle, paddedMediaTitle, name, type, season, episode, yearStr)) return { titulo: mediaTitle };
    const alias = preparedAliases.find(a => matchesWithPreparedTitle(a.comp, a.padded, name, type, season, episode, yearStr));
    return alias ? { titulo: alias.titulo } : null;
  };
  const validIdentity = (name, match, item) => {
    if (!match || esAjeno(name)) return false;
    if (type === 'movie' && noEsLaPelicula(name, safeBytes(item.totalSize) || safeBytes(item.size), mediaTitle, meta?.runtime, item.languages)) return false;
    if (type === 'movie' && (esOtraPelicula(name, otrasPeliculas)
      || (!Number.isInteger(item.fileIdx) && esPackDePeliculas(name, mediaTitle)))) return false;
    return true;
  };
  const conflictingIdentity = (name, item, hasFileIdx) => {
    if (type === 'series') {
      const explicit = [...String(name).matchAll(EXPLICIT_EPISODE_RE)];
      const seasons = seasonNumbers(name);
      if (explicit.length === 1 && !episodeMatches(name, season, episode)) return true;
      if (seasons.length && !seasons.includes(Number(season))) return true;
      // Un pack sin fileIdx no debe suplirse con el título de un episodio.
      if (!hasFileIdx && (explicit.length > 1 || (explicit.length === 0 && seasons.length))) return true;
      return esAjeno(name);
    }
    const years = String(name).match(/\b(?:19|20)\d{2}\b/g) || [];
    if (yearStr && years.length && !years.includes(yearStr)) return true;
    return esOtraPelicula(name, otrasPeliculas)
      || noEsLaPelicula(name, safeBytes(item.totalSize) || safeBytes(item.size), mediaTitle, meta?.runtime, item.languages);
  };

  // 1) Validar candidatos, extraer infoHash y fusionar de forma conmutativa todos los metadatos del enjambre.
  const fusedByHash = new Map();
  const languageCache = new Map();
  const releaseCache = new Map();
  for (const item of candidates) {
    if (!item || typeof item !== 'object' || typeof item.name !== 'string' || !item.name.length || item.name.length > 512
      || (typeof item.languages === 'string' && item.languages.length > 1024)) continue;
    if (isAdultRelease(item.name, normMediaTitle)) continue;
    const infoHash = resolveCandidateHash(item);
    if (!infoHash) continue;
    const hasFileIdx = Number.isInteger(item.fileIdx) && item.fileIdx >= 0;
    let tituloDelRelease = item.titulo || mediaTitle;
    if (!item.verified) {
      const primaryMatch = titleMatch(item.name);
      const alternatives = Array.isArray(item._releaseTitles)
        ? item._releaseTitles.filter(name => typeof name === 'string' && name.length <= 250 && name !== item.name).slice(0, 4)
        : [];
      let identityMatch = primaryMatch;
      if (!primaryMatch && alternatives.length) {
        if (conflictingIdentity(item.name, item, hasFileIdx)) continue;
        identityMatch = alternatives.find(name => {
          const match = titleMatch(name);
          return match && validIdentity(name, match, item) ? match : null;
        }) || null;
        if (!identityMatch) continue;
      } else if (!identityMatch || !validIdentity(item.name, identityMatch, item)) {
        continue;
      }
      tituloDelRelease = identityMatch.titulo || mediaTitle;
    }

    const detected = itemLanguages(item, tituloDelRelease, languageCache);
    const tracks = itemTrackFeatures(item);
    let metrics = releaseCache.get(item.name);
    if (!metrics) {
      const lowSource = LOW_SOURCE_RE.test(item.name) ? 1 : 0;
      metrics = {
        resolution: quality(item),
        lowSource,
        richness: releaseRichnessScore(item.name, lowSource)
      };
      releaseCache.set(item.name, metrics);
    }
    const { resolution, lowSource, richness } = metrics;
    const seeders = safeSeeders(item.seeders);
    const leechers = safeSeeders(item.leechers);
    const size = safeBytes(item.size);
    const totalSize = safeBytes(item.totalSize);

    const existing = fusedByHash.get(infoHash);
    if (!existing) {
      const sourceNames = [];
      addSourceLabel(sourceNames, item.source);
      fusedByHash.set(infoHash, {
        infoHash,
        item,
        fileIdx: hasFileIdx ? item.fileIdx : undefined,
        hasFileIdx,
        richness,
        resolution,
        detected,
        multiAudio: tracks.multiAudio,
        multiSubtitles: tracks.multiSubtitles,
        multiLanguage: tracks.multiLanguage,
        effectiveSeeders: seeders,
        effectiveLeechers: leechers,
        publishedAt: itemPublishedAt(item),
        ageText: itemAgeText(item),
        sortSeeders: seeders ?? 0,
        effectiveSize: size,
        effectiveTotalSize: totalSize,
        lowSource,
        spanishAudio: false,
        verificado: Boolean(item.verified),
        sourceNames,
        providerNames: cleanSourceLabel(item.provider) ? [cleanSourceLabel(item.provider).toLowerCase()] : [],
        perfilEspanol: item.perfilEspanol === true,
        allNames: [item.name],
        magnets: typeof item.magnet === 'string' && item.magnet ? [item.magnet] : EMPTY_LIST,
        rawLanguages: typeof item.languages === 'string' && item.languages ? [item.languages] : EMPTY_LIST
      });
      continue;
    }

    if (typeof item.magnet === 'string' && item.magnet) {
      if (existing.magnets === EMPTY_LIST) existing.magnets = [];
      if (!existing.magnets.includes(item.magnet) && existing.magnets.length < 8) existing.magnets.push(item.magnet);
    }
    if (typeof item.languages === 'string' && item.languages) {
      if (existing.rawLanguages === EMPTY_LIST) existing.rawLanguages = [];
      if (!existing.rawLanguages.includes(item.languages) && existing.rawLanguages.length < 4) existing.rawLanguages.push(item.languages);
    }
    if (!existing.allNames.includes(item.name) && existing.allNames.length < 6) {
      existing.allNames.push(item.name);
    }

    const proveedor = cleanSourceLabel(item.provider).toLowerCase();
    if (proveedor && !existing.providerNames.includes(proveedor) && existing.providerNames.length < 8) {
      existing.providerNames.push(proveedor);
    }
    existing.perfilEspanol ||= item.perfilEspanol === true;
    existing.detected = mergeLanguages(existing.detected, detected);
    existing.verificado ||= Boolean(item.verified);
    existing.multiAudio ||= tracks.multiAudio;
    existing.multiSubtitles ||= tracks.multiSubtitles;
    existing.multiLanguage ||= tracks.multiLanguage;
    if (RESOLUTION_RANK[resolution] > RESOLUTION_RANK[existing.resolution]) {
      existing.resolution = resolution;
    }
    if (seeders !== undefined) {
      existing.effectiveSeeders = existing.effectiveSeeders === undefined ? seeders : Math.max(existing.effectiveSeeders, seeders);
      existing.sortSeeders = Math.max(existing.sortSeeders, seeders);
    }
    if (leechers !== undefined) {
      existing.effectiveLeechers = existing.effectiveLeechers === undefined ? leechers : Math.max(existing.effectiveLeechers, leechers);
    }
    // Entre fuentes del mismo hash manda la fecha publicada más antigua (el
    // alta original); la edad relativa se conserva tal cual si aún no hay.
    const publishedAt = itemPublishedAt(item);
    if (publishedAt && (!existing.publishedAt || publishedAt < existing.publishedAt)) {
      existing.publishedAt = publishedAt;
    }
    if (!existing.ageText) existing.ageText = itemAgeText(item);
    if (totalSize > existing.effectiveTotalSize) {
      existing.effectiveTotalSize = totalSize;
    }

    if (type === 'series' && item.verified && hasFileIdx && !existing.hasFileIdx) {
      addSourceLabel(existing.sourceNames, item.source, true);
      existing.item = item;
      existing.fileIdx = item.fileIdx;
      existing.hasFileIdx = true;
      existing.richness = richness;
      if (size > 0) existing.effectiveSize = size;
      existing.lowSource = lowSource;
    } else {
      addSourceLabel(existing.sourceNames, item.source, false);
      if (!existing.hasFileIdx) {
        if (size > existing.effectiveSize) existing.effectiveSize = size;
        if (richness > existing.richness) {
          existing.item = item;
          existing.richness = richness;
        }
      } else if (hasFileIdx && item.fileIdx === existing.fileIdx) {
        if (size > existing.effectiveSize) existing.effectiveSize = size;
        if (richness > existing.richness) {
          existing.item = item;
          existing.richness = richness;
        }
      }
      if (lowSource < existing.lowSource) {
        existing.lowSource = lowSource;
      }
    }
  }

  // 2) Filtrar por resolución e idioma tras la fusión por infoHash.
  const falsas = copiasFalsas([...fusedByHash.values()].filter(entry => !entry.verificado)
    .map(entry => ({ infoHash: entry.infoHash, bytes: entry.effectiveSize, idiomas: entry.detected })));
  const entries = [];
  for (const entry of fusedByHash.values()) {
    if (falsas.has(entry.infoHash)) continue;
    if (!allowedQualities.has(entry.resolution)) continue;
    if (!entry.detected.some(language => allowedLangSet.has(language))) continue;
    entry.spanishAudio = entry.detected.some(l => SPANISH_AUDIO.has(l));
    entries.push(entry);
  }

  // 3) Ordenar con desempate determinista por calidad real y fuente no-CAM.
  entries.sort((a, b) => config.sort === 'quality'
    ? RESOLUTION_RANK[b.resolution] - RESOLUTION_RANK[a.resolution]
      || a.lowSource - b.lowSource
      || b.sortSeeders - a.sortSeeders
    : b.sortSeeders - a.sortSeeders
      || RESOLUTION_RANK[b.resolution] - RESOLUTION_RANK[a.resolution]
      || a.lowSource - b.lowSource);

  // 4) Aplicar límite y cuota de 1/3 para audio en español ANTES de construir URLs/trackers/presentación.
  const pickedEntries = pickQuotaEntries(entries, config.limit);

  // 5) Formatear únicamente los resultados seleccionados (y la ventana extra de Debrid si aplica, en una sola pasada).
  const wantCollect = Array.isArray(collect);
  const builtByHash = new Map();
  const output = [];
  for (const entry of pickedEntries) {
    const built = buildStream(entry, config.streamStyle);
    if (wantCollect) collect.push(webTorrentDetail(entry, built));
    const clean = stripInternal(built);
    builtByHash.set(entry.infoHash, clean);
    output.push(clean);
  }
  if (Array.isArray(extraOut) && extraLimit > output.length && output.length > 0) {
    const extraEntries = pickQuotaEntries(entries, extraLimit);
    for (const entry of extraEntries) {
      const reused = builtByHash.get(entry.infoHash);
      extraOut.push(reused || stripInternal(buildStream(entry, config.streamStyle)));
    }
  }
  return output;
}

function stripInternal({ _spanishAudio, ...streamObject }) {
  return streamObject;
}
