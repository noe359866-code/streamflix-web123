import { normalize } from './common.js';
import { AUDIO_LANGUAGE_LABELS } from './language-codes.js';

export const LANGUAGE_BADGES = {
  latino: '🇲🇽 Latino',
  castellano: '🇪🇸 Castellano',
  espanol: '🇪🇸 Español',
  ingles: '🇬🇧 Inglés',
  frances: '🇫🇷 Francés',
  portugues: '🇵🇹 Portugués',
  'portugues-br': '🇧🇷 Portugués BR',
  aleman: '🇩🇪 Alemán',
  italiano: '🇮🇹 Italiano',
  japones: '🇯🇵 Japonés',
  coreano: '🇰🇷 Coreano',
  ruso: '🇷🇺 Ruso',
  chino: '🇨🇳 Chino',
  turco: '🇹🇷 Turco',
  arabe: '🇸🇦 Árabe',
  polaco: '🇵🇱 Polaco',
  hungaro: '🇭🇺 Húngaro',
  tailandes: '🇹🇭 Tailandés',
  holandes: '🇳🇱 Holandés',
  sueco: '🇸🇪 Sueco',
  danes: '🇩🇰 Danés',
  noruego: '🇳🇴 Noruego',
  finlandes: '🇫🇮 Finlandés',
  griego: '🇬🇷 Griego',
  hebreo: '🇮🇱 Hebreo',
  ucraniano: '🇺🇦 Ucraniano',
  rumano: '🇷🇴 Rumano',
  checo: '🇨🇿 Checo',
  tamil: '🇮🇳 Tamil',
  hindi: '🇮🇳 Hindi'
};
export const SPANISH_AUDIO = new Set(['latino', 'castellano', 'espanol']);

const BRACKET_BLOCK_RE = /\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\}/g;
const SUBTITLE_IN_BLOCK_RE = /\b(?:sub|subs|subbed|subtitles?|softsubs?|hardsubs?|subtitulos?|subtitulad[oa])\b/i;
const AUDIO_IN_BLOCK_RE = /\b(?:audio|dub|dubbed|dublado|doblado|doblaje|dublaj)\b/i;
const AUDIO_CONTEXT_RE = /\b(?:audio|dub|dubbed|dublado|doblado|doblaje|dublaj|idioma|language|langue|lingua|sprak)\b/;
const SLASH_AMP_RE = /[\/&]/g;
const TAMIL_SCRIPT_RE = /தமிழ்/gu;
const HINDI_SCRIPT_RE = /हिन्दी|हिंदी/gu;

const SUBTITLE_MARKER = '(?:sub|subs|subbed|subtitle|subtitles|softsub|softsubs|hardsub|hardsubs|subtitulos|subtitulo|subtitulado|subtitulada)';

const HAS_SUBTITLE_MARKER_RE = new RegExp(`\\b${SUBTITLE_MARKER}\\b`);
const SUBTITLE_MARKER_FIND_RE = new RegExp(`\\b${SUBTITLE_MARKER}\\b`, 'gi');
let STRIP_SUBTITLE_BEFORE_RE;
let STRIP_SUBTITLE_AFTER_RE;

// Las tablas se normalizan una sola vez. Los nombres completos pueden aparecer
// en el release; los códigos de dos letras sólo se aceptan en etiquetas o cuando
// hay una marca explícita de audio, para no confundir palabras ordinarias con audio.
const LANGUAGE_NAMES = {
  latino: [
    'latino', 'latina', 'latam', 'latinoamericano', 'latinoamericana',
    'spanish latin', 'spanish latam', 'latin spanish', 'latin american spanish',
    'spanish latin america', 'espanol latino', 'espanol latina', 'espanol latam'
  ],
  castellano: [
    'castellano', 'castilian', 'spanish spain', 'spain spanish',
    'espanol espana', 'espanol de espana', 'espana spanish'
  ],
  espanol: ['spanish', 'espanol', 'espanola'],
  ingles: ['english', 'ingles'],
  frances: ['french', 'francais', 'frances', 'truefrench'],
  portugues: ['portuguese', 'portugues'],
  'portugues-br': [
    'brazilian', 'brazilian portuguese', 'portuguese brazil', 'portuguese from brazil',
    'portugues brasil', 'portugues brazil', 'portugues from brazil',
    'portugues brasileiro', 'portugues brasileira'
  ],
  portuguesPt: [
    'european portuguese', 'portuguese portugal', 'portuguese from portugal',
    'portugues portugal', 'portugues from portugal', 'portugues europeu', 'portugues europeia'
  ],
  aleman: ['german', 'deutsch', 'aleman', 'alemao'],
  italiano: ['italian', 'italiano', 'italiana'],
  japones: ['japanese', 'japones', 'japonesa'],
  coreano: ['korean', 'coreano', 'coreana'],
  ruso: ['russian', 'ruso', 'rusa'],
  chino: ['chinese', 'chino', 'china', 'mandarin', 'cantonese'],
  turco: ['turkish', 'turco', 'turca', 'turkce', 'yerli'],
  arabe: ['arabic', 'arabe', 'arab'],
  polaco: ['polish', 'polski', 'polaco', 'polska'],
  hungaro: ['hungarian', 'magyar', 'hungaro', 'hungara'],
  tailandes: ['thai', 'tailandes', 'tailandesa', 'phasa thai'],
  holandes: ['dutch', 'nederlands', 'holandes', 'holandesa', 'flemish'],
  sueco: ['swedish', 'svenska', 'sueco', 'sueca'],
  danes: ['danish', 'dansk', 'danes', 'danesa'],
  noruego: ['norwegian', 'norsk', 'noruego', 'noruega', 'bokmal'],
  finlandes: ['finnish', 'suomi', 'finlandes', 'finlandesa'],
  griego: ['greek', 'ellinika', 'griego', 'griega'],
  hebreo: ['hebrew', 'ivrit', 'hebreo', 'hebrea'],
  ucraniano: ['ukrainian', 'ukrayinska', 'ucraniano', 'ucraniana', 'ukrajinska'],
  rumano: ['romanian', 'romana', 'rumano', 'rumana'],
  checo: ['czech', 'cestina', 'checo', 'checa'],
  tamil: ['tamil'],
  hindi: ['hindi']
};

// Códigos adicionales que no pertenecen a la tabla ISO del adaptador Torznab.
const LANGUAGE_CODES = {
  latino: ['lat', 'latam', 'esla', 'esmx', 'es419'],
  castellano: ['cast'],
  espanol: ['sp'],
  'portugues-br': ['ptbr', 'porbr', 'br', 'bra'],
  portuguesPt: ['ptpt', 'porpt'],
  japones: ['jap'],
  hebreo: ['iw']
};

// Estas variantes regionales ya se aceptaban fuera de corchetes en releases
// reales; se conservan como nombres para no perder compatibilidad.
const REGIONAL_NAME_CODES = {
  latino: ['es la', 'es mx', 'es 419', 'esp la', 'spa la', 'es lat', 'spa lat', 'esla', 'esmx', 'es419'],
  castellano: ['es es', 'esp es', 'spa es', 'eses'],
  'portugues-br': ['pt br', 'por br', 'ptbr', 'porbr'],
  portuguesPt: ['pt pt', 'por pt', 'ptpt', 'porpt'],
  frances: ['vff', 'vfq', 'vfi', 'vf2'],
  turco: ['tr']
};

const LANGUAGE_IDS = [
  'latino', 'castellano', 'espanol', 'ingles', 'frances', 'portugues',
  'portugues-br', 'portuguesPt', 'aleman', 'italiano', 'japones', 'coreano',
  'ruso', 'chino', 'turco', 'arabe', 'polaco', 'hungaro', 'tailandes',
  'holandes', 'sueco', 'danes', 'noruego', 'finlandes', 'griego', 'hebreo',
  'ucraniano', 'rumano', 'checo', 'tamil', 'hindi'
];
const LANGUAGE_BIT = Object.fromEntries(LANGUAGE_IDS.map((id, index) => [id, 1 << index]));
const CANONICAL_ID = {
  Spanish: 'espanol', 'Latin Spanish': 'latino', 'Castilian Spanish': 'castellano',
  English: 'ingles', French: 'frances', Portuguese: 'portugues',
  'Brazilian Portuguese': 'portugues-br', German: 'aleman', Italian: 'italiano',
  Japanese: 'japones', Korean: 'coreano', Russian: 'ruso', Chinese: 'chino',
  Turkish: 'turco', Arabic: 'arabe', Polish: 'polaco', Hindi: 'hindi', Tamil: 'tamil',
  Czech: 'checo', Danish: 'danes', Dutch: 'holandes', Finnish: 'finlandes',
  Greek: 'griego', Hebrew: 'hebreo', Hungarian: 'hungaro', Norwegian: 'noruego',
  Romanian: 'rumano', Swedish: 'sueco', Thai: 'tailandes', Ukrainian: 'ucraniano'
};

const NAME_TOKEN_MAP = new Map();
const NAME_PHRASE_MAP = new Map();
const CODE_TOKEN_MAP = new Map();
const CODE_PHRASE_MAP = new Map();
const addToMap = (map, key, bit) => map.set(key, (map.get(key) || 0) | bit);
const addName = (alias, id) => {
  const key = normalize(alias);
  if (!key) return;
  addToMap(key.includes(' ') ? NAME_PHRASE_MAP : NAME_TOKEN_MAP, key, LANGUAGE_BIT[id]);
};
const addCode = (alias, id) => {
  const key = normalize(alias);
  if (!key) return;
  addToMap(key.includes(' ') ? CODE_PHRASE_MAP : CODE_TOKEN_MAP, key, LANGUAGE_BIT[id]);
};

for (const [id, aliases] of Object.entries(LANGUAGE_NAMES)) {
  for (const alias of aliases) addName(alias, id);
}
for (const [id, aliases] of Object.entries(LANGUAGE_CODES)) {
  for (const alias of aliases) addCode(alias, id);
}
for (const [id, aliases] of Object.entries(REGIONAL_NAME_CODES)) {
  for (const alias of aliases) {
    addName(alias, id);
    addCode(alias, id);
  }
}

// La tabla ISO comparte códigos con Torznab, YTS y otros adaptadores. Los códigos
// ISO-3 sin ambigüedad también se aceptan sueltos; los de dos letras no.
for (const [rawCode, label] of Object.entries(AUDIO_LANGUAGE_LABELS)) {
  let id = CANONICAL_ID[label];
  if (!id) continue;
  const code = normalize(rawCode);
  if (id === 'portugues' && ['pt pt', 'por pt', 'ptpt', 'porpt'].includes(code)) id = 'portuguesPt';
  addCode(code, id);
  if (!code.includes(' ') && code.length === 3) addName(code, id);
}
// Los nombres canónicos de la API (por ejemplo, Castilian Spanish) también
// participan en la eliminación de subtítulos, no sólo en la detección de audio.
for (const label of new Set(Object.values(AUDIO_LANGUAGE_LABELS))) {
  const id = CANONICAL_ID[label];
  if (id) addName(label, id);
}

const phraseStarts = map => new Set([...map.keys()].map(key => key.split(' ')[0]));
const NAME_PHRASE_STARTS = phraseStarts(NAME_PHRASE_MAP);
const CODE_PHRASE_STARTS = phraseStarts(CODE_PHRASE_MAP);
const maxPhraseLength = map => {
  let max = 1;
  for (const key of map.keys()) max = Math.max(max, key.split(' ').length);
  return max;
};
const MAX_NAME_PHRASE = maxPhraseLength(NAME_PHRASE_MAP);
const MAX_CODE_PHRASE = maxPhraseLength(CODE_PHRASE_MAP);

// Una sola tabla para retirar subtítulos. Se ordenan las frases más largas para
// no dejar «european», «castilian» o «latin america» como audio suelto.
const subtitleAliases = [...new Set([
  ...NAME_TOKEN_MAP.keys(), ...NAME_PHRASE_MAP.keys(),
  ...CODE_TOKEN_MAP.keys(), ...CODE_PHRASE_MAP.keys()
])].sort((a, b) => b.split(' ').length - a.split(' ').length || b.length - a.length);
const SUBTITLE_LANGUAGE_TERM = `(?:${subtitleAliases.map(alias => alias.replace(/ /g, '\\s+')).join('|')})`;
const SUBTITLE_LANGUAGE_LIST = `${SUBTITLE_LANGUAGE_TERM}(?:\\s+(?:(?:and|y|or|o)\\s+)?${SUBTITLE_LANGUAGE_TERM})*`;
const AUDIO_MARKER = '(?:audio|dub|dubbed|dublado|doblado|doblaje|dublaj|idioma|language|langue|lingua|sprak)';
STRIP_SUBTITLE_BEFORE_RE = new RegExp(`\\b${SUBTITLE_LANGUAGE_LIST}\\s+\\b${SUBTITLE_MARKER}\\b`, 'g');
// Si una lista termina en «audio», esa última pista es audio, no subtítulo;
// el regex puede retroceder y dejar esa pista fuera de la eliminación.
STRIP_SUBTITLE_AFTER_RE = new RegExp(`\\b${SUBTITLE_MARKER}\\b(?:\\s+(?:in|en|language))?\\s+${SUBTITLE_LANGUAGE_LIST}\\b(?!\\s+${AUDIO_MARKER}\\b)`, 'g');

function scanText(value, { names = false, codes = false } = {}) {
  if (!value) return 0;
  const tokens = value.split(' ');
  let flags = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (names) {
      flags |= NAME_TOKEN_MAP.get(token) || 0;
      if (NAME_PHRASE_STARTS.has(token)) {
        let phrase = token;
        for (let j = i + 1; j < tokens.length && j < i + MAX_NAME_PHRASE; j++) {
          phrase += ` ${tokens[j]}`;
          flags |= NAME_PHRASE_MAP.get(phrase) || 0;
        }
      }
    }
    if (codes) {
      flags |= CODE_TOKEN_MAP.get(token) || 0;
      if (CODE_PHRASE_STARTS.has(token)) {
        let phrase = token;
        for (let j = i + 1; j < tokens.length && j < i + MAX_CODE_PHRASE; j++) {
          phrase += ` ${tokens[j]}`;
          flags |= CODE_PHRASE_MAP.get(phrase) || 0;
        }
      }
    }
  }
  return flags;
}

const OTHER_LANGUAGE_IDS = LANGUAGE_IDS.filter(id => !['latino', 'castellano', 'espanol', 'ingles', 'frances', 'portugues', 'portugues-br', 'portuguesPt'].includes(id));
function flagsToLanguages(flags) {
  const has = id => (flags & LANGUAGE_BIT[id]) !== 0;
  const out = [];
  if (has('latino')) out.push('latino');
  if (has('castellano')) out.push('castellano');
  if (has('espanol') && !has('latino') && !has('castellano')) out.push('espanol');
  if (has('ingles')) out.push('ingles');
  if (has('frances')) out.push('frances');
  if (has('portuguesPt') || (has('portugues') && !has('portugues-br'))) out.push('portugues');
  if (has('portugues-br')) out.push('portugues-br');
  for (const id of OTHER_LANGUAGE_IDS) {
    if (has(id)) out.push(id);
  }
  return out.length ? out : ['unknown'];
}

const TITLE_REGEX_CACHE = new Map();
const MAX_TITLE_REGEX_CACHE = 128;

function getTitlePattern(mediaTitle) {
  if (!mediaTitle) return null;
  const rawTitle = String(mediaTitle);
  const cached = TITLE_REGEX_CACHE.get(rawTitle);
  if (cached !== undefined) {
    TITLE_REGEX_CACHE.delete(rawTitle);
    TITLE_REGEX_CACHE.set(rawTitle, cached);
    return cached;
  }
  const normalizedTitle = normalize(rawTitle.replace(SLASH_AMP_RE, ' and '));
  const entry = normalizedTitle
    ? {
        normalizedTitle,
        paddedTitle: ` ${normalizedTitle} `,
        pattern: new RegExp(`\\b${normalizedTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}\\b`, 'g')
      }
    : null;
  if (TITLE_REGEX_CACHE.size >= MAX_TITLE_REGEX_CACHE) {
    TITLE_REGEX_CACHE.delete(TITLE_REGEX_CACHE.keys().next().value);
  }
  TITLE_REGEX_CACHE.set(rawTitle, entry);
  return entry;
}

function stripSubtitleLanguages(value) {
  if (!value || !HAS_SUBTITLE_MARKER_RE.test(value)) return value;
  return value
    .replace(STRIP_SUBTITLE_BEFORE_RE, ' ')
    .replace(STRIP_SUBTITLE_AFTER_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function onlyBracketsAndConnectors(value) {
  const tokens = value.replace(BRACKET_BLOCK_RE, ' ').split(/[\s,;]+/).filter(Boolean);
  return tokens.every(token => /^(?:and|y|or|o)$/i.test(token));
}

// Localiza marcadores fuera de corchetes; los de cada etiqueta se ignoran al
// recorrer el texto externo.
function externalSubtitleMarkers(value) {
  const markers = [];
  let cursor = 0;
  const collect = (start, end) => {
    SUBTITLE_MARKER_FIND_RE.lastIndex = 0;
    for (const match of value.slice(start, end).matchAll(SUBTITLE_MARKER_FIND_RE)) {
      const index = start + match.index;
      markers.push({ index, end: index + match[0].length });
    }
  };
  for (const block of value.matchAll(BRACKET_BLOCK_RE)) {
    collect(cursor, block.index);
    cursor = block.index + block[0].length;
  }
  collect(cursor, value.length);
  return markers;
}

function bracketHasExternalSubtitle(value, match, markers) {
  const start = match.index;
  const end = start + match[0].length;
  for (const marker of markers) {
    if (marker.index >= end) {
      // «[EN] [FR] subtitles»: el marker aplica a todo el grupo anterior.
      if (onlyBracketsAndConnectors(value.slice(end, marker.index))) return true;
    } else if (marker.end <= start) {
      const followsIn = /^\s*(?:in|en|language)\b/i.test(value.slice(marker.end));
      const hasPreviousBracket = /[\[({]/.test(value.slice(0, marker.index));
      const between = value.slice(marker.end, start).replace(/^\s*(?:in|en|language)\b/i, '');
      // «subs in [EN]» aplica hacia delante; «[EN] subs [FR]» no debe
      // convertir también a FR en subtítulo.
      if ((followsIn || !hasPreviousBracket) && onlyBracketsAndConnectors(between)) return true;
    }
  }
  return false;
}

// Detecta etiquetas habituales sin confundir el idioma de subtítulos con el del audio.
function detectLanguages(name, mediaTitle = '') {
  if (!name) return ['unknown'];
  const raw = String(name);
  if (!raw.trim()) return ['unknown'];

  // Un bloque dedicado a subtítulos no aporta pistas de audio, incluso si
  // enumera varios códigos separados por comas o barras.
  const withoutSubtitleBlocks = raw.includes('[') || raw.includes('(') || raw.includes('{')
    ? raw.replace(BRACKET_BLOCK_RE, (block, a, b, c) => {
        const contents = a ?? b ?? c;
        return SUBTITLE_IN_BLOCK_RE.test(contents) && !AUDIO_IN_BLOCK_RE.test(contents) ? ' ' : block;
      })
    : raw;

  const normalizedRaw = withoutSubtitleBlocks
    .replace(TAMIL_SCRIPT_RE, ' Tamil ')
    .replace(HINDI_SCRIPT_RE, ' Hindi ');

  let text = normalize(normalizedRaw.replace(SLASH_AMP_RE, ' and '));
  const titleInfo = getTitlePattern(mediaTitle);
  if (titleInfo) {
    text = text.replace(titleInfo.pattern, ' ').replace(/\s+/g, ' ').trim();
  }

  const hasBrackets = normalizedRaw.includes('[') || normalizedRaw.includes('(') || normalizedRaw.includes('{');
  const freeRaw = hasBrackets ? withoutSubtitleBlocks.replace(BRACKET_BLOCK_RE, ' ') : normalizedRaw;
  let freeText = normalize(freeRaw.replace(SLASH_AMP_RE, ' and '));
  if (titleInfo) freeText = freeText.replace(titleInfo.pattern, ' ').replace(/\s+/g, ' ').trim();
  // Un marcador fuera de corchetes también puede aplicar a una etiqueta anterior
  // o posterior. Si la etiqueta no declara audio, no la convertimos en pista.
  const externalMarkers = hasBrackets && HAS_SUBTITLE_MARKER_RE.test(freeText)
    ? externalSubtitleMarkers(normalizedRaw)
    : [];

  let bracketText = '';
  if (hasBrackets) {
    const bracketParts = [];
    for (const match of normalizedRaw.matchAll(BRACKET_BLOCK_RE)) {
      const contents = match[1] ?? match[2] ?? match[3];
      const tag = normalize(contents.replace(SLASH_AMP_RE, ' and '));
      const hasAudio = AUDIO_IN_BLOCK_RE.test(contents);
      const subtitleOutside = externalMarkers.length > 0 && !hasAudio
        && bracketHasExternalSubtitle(normalizedRaw, match, externalMarkers);
      if (tag && !(titleInfo && titleInfo.paddedTitle.includes(` ${tag} `)) && !subtitleOutside) {
        bracketParts.push(tag);
      }
    }
    bracketText = bracketParts.join(' ');
  }

  text = stripSubtitleLanguages(text);
  freeText = stripSubtitleLanguages(freeText);
  if (!text && !bracketText && !freeText) return ['unknown'];
  const tags = stripSubtitleLanguages(bracketText);

  // Los nombres completos se leen del release completo; los códigos ambiguos
  // sólo del texto fuera de etiquetas o de las etiquetas propiamente dichas.
  let flags = scanText(text, { names: true });
  flags |= scanText(freeText, { codes: AUDIO_CONTEXT_RE.test(freeText) });
  flags |= scanText(tags, { names: true, codes: true });
  return flagsToLanguages(flags);
}

// El detector es puro, pero se repite para el mismo release al fusionar fuentes o
// cambiar los filtros del usuario. Una LRU pequeña evita repetir esos RegExp sin
// crecer indefinidamente con títulos de fuentes externas. Se devuelve siempre un
// arreglo nuevo: los consumidores pueden modificarlo sin contaminar la caché.
const LANGUAGE_RESULT_CACHE = new Map();
const MAX_LANGUAGE_RESULT_CACHE = 512;

export function languagesOf(name, mediaTitle = '') {
  if (!name) return ['unknown'];
  const raw = String(name);
  const media = String(mediaTitle || '');
  const cacheable = raw.length <= 512 && media.length <= 300;
  const key = cacheable ? `${raw.length}:${raw}\u0000${media.length}:${media}` : '';
  if (cacheable) {
    const cached = LANGUAGE_RESULT_CACHE.get(key);
    if (cached) {
      LANGUAGE_RESULT_CACHE.delete(key);
      LANGUAGE_RESULT_CACHE.set(key, cached);
      return cached.slice();
    }
  }
  const result = detectLanguages(raw, media);
  if (cacheable) {
    if (LANGUAGE_RESULT_CACHE.size >= MAX_LANGUAGE_RESULT_CACHE) {
      LANGUAGE_RESULT_CACHE.delete(LANGUAGE_RESULT_CACHE.keys().next().value);
    }
    LANGUAGE_RESULT_CACHE.set(key, result.slice());
  }
  return result;
}
