import { normalize } from './common.js';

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
const AUDIO_IN_BLOCK_RE = /\b(?:audio|dub|dubbed|dublado)\b/i;
const SLASH_AMP_RE = /[\/&]/g;
const TAMIL_SCRIPT_RE = /தமிழ்/gu;
const HINDI_SCRIPT_RE = /हिन्दी|हिंदी/gu;

const LANGUAGE_TERM = '(?:spanish\\s+(?:latin|latino|latina|latam)|latin\\s+spanish|espanol\\s+(?:latino|latina|latam)|es\\s+(?:la|mx|419|es)|(?:esp|spa)\\s+lat|(?:esp|spa)\\s+es|brazilian\\s+portuguese|portuguese\\s+(?:(?:from\\s+)?brazil|(?:from\\s+)?portugal|european)|portugues\\s+(?:(?:de|do)\\s+)?(?:brasil|brazil|portugal)|portugues\\s+(?:brasileiro|brasileira|europeu|europeia)|pt\\s+(?:br|pt)|por\\s+(?:br|pt)|ptbr|porbr|ptpt|porpt|truefrench|vff|vfq|vfi|vf2|french|francais|frances|portuguese|portugues|brazilian|german|deutsch|aleman|alemao|italian|italiano|italiana|japanese|japones|japonesa|korean|coreano|coreana|russian|ruso|rusa|chinese|chino|china|mandarin|cantonese|spanish|espanol|espanola|latinoamericano|latinoamericana|latino|latina|latam|castellano|castilian|spain|espana|english|ingles|eng|turkish|turco|turkce|arabic|arabe|arab|polish|polski|polaco|hindi|hungarian|magyar|hungaro|thai|tailandes|dutch|nederlands|holandes|swedish|svenska|sueco|danish|dansk|danes|norwegian|norsk|noruego|finnish|suomi|finlandes|greek|ellinika|griego|hebrew|ivrit|hebreo|ukrainian|ukrayinska|ucraniano|romanian|romana|rumano|czech|cestina|checo|tamil|tam|ta|hin|hi|fra|fre|por|deu|ger|ita|jpn|kor|rus|zho|chi|spa|esp|fr|pt|br|de|it|ja|jp|ko|kr|ru|zh|cn|tr|tur|ar|ara|pl|pol|hu|hun|th|tha|nl|nld|dut|sv|swe|da|dan|no|nor|nb|fi|fin|el|ell|gre|he|heb|uk|ukr|ro|ron|rum|cs|ces|cze)';
const LANGUAGE_LIST = `${LANGUAGE_TERM}(?:\\s+(?:and|y|or|o)\\s+${LANGUAGE_TERM})*`;
const SUBTITLE_MARKER = '(?:sub|subs|subbed|subtitle|subtitles|softsub|softsubs|hardsub|hardsubs|subtitulos|subtitulo|subtitulado|subtitulada)';

const HAS_SUBTITLE_MARKER_RE = new RegExp(`\\b${SUBTITLE_MARKER}\\b`);
const STRIP_SUBTITLE_BEFORE_RE = new RegExp(`\\b${LANGUAGE_LIST}\\s+\\b${SUBTITLE_MARKER}\\b`, 'g');
const STRIP_SUBTITLE_AFTER_RE = new RegExp(`\\b${SUBTITLE_MARKER}\\b(?:\\s+(?:in|en|language))?\\s+${LANGUAGE_LIST}\\b`, 'g');

const compileAudioCode = codes => new RegExp(`\\b(?:audio|dub|dubbed|dublado|idioma|language)\\s+(?:${codes})\\b`);

// Precompilación única de todos los detectores léxicos para evitar recompilar ~33 RegExp por candidato.
const DETECTORS = {
  latinoText: /\b(?:latino|latina|latam|latinoamericano|latinoamericana|spanish\s+latin|spanish\s+latam|latin\s+spanish|espanol\s+latino|espanol\s+latam|(?:es|esp|spa)\s+(?:la|lat|latam|mx|419))\b/,
  latinoTags: /\b(?:lat|latam|latino|latina|latinoamericano|latinoamericana|es\s+(?:la|mx|419)|(?:esp|spa)\s+lat)\b/,
  castellanoText: /\b(?:castellano|castilian|spain\s+spanish|spanish\s+spain|espanol\s+(?:de\s+)?espana|espana\s+spanish|(?:es|esp|spa)\s+es)\b/,
  castellanoTags: /\b(?:cast|castellano|castilian|es\s+es|(?:esp|spa)\s+es)\b/,
  spanishText: /\b(?:spanish|espanol|espanola|spa|esp)\b/,
  spanishAudio: compileAudioCode('es|spa|esp'),
  spanishTags: /\b(?:es|spa|esp)\b/,
  englishText: /\b(?:english|ingles|eng)\b/,
  englishAudio: compileAudioCode('en|eng'),
  englishTags: /\b(?:en|eng)\b/,
  frenchText: /\b(?:truefrench|vff|vfq|vfi|vf2|french|francais|frances|fra|fre)\b/,
  frenchAudio: compileAudioCode('fr|fra|fre|vff|vfq|vfi'),
  frenchTags: /\b(?:fr|fra|fre|truefrench|vff|vfq|vfi|vf2)\b/,
  ptBrText: /\b(?:brazilian(?:\s+portuguese)?|portuguese\s+(?:(?:from\s+)?brazil)|portugues\s+(?:(?:de|do)\s+)?(?:brasil|brazil)|portugues\s+(?:brasileiro|brasileira)|pt\s+br|por\s+br|ptbr|porbr)\b/,
  ptBrAudio: compileAudioCode('pt\\s+br|por\\s+br|ptbr|porbr|br|bra'),
  ptBrTags: /\b(?:pt\s+br|por\s+br|ptbr|porbr|br|bra)\b/,
  ptPtText: /\b(?:european\s+portuguese|portuguese\s+(?:(?:from\s+)?portugal|european)|portugues\s+(?:(?:de|do)\s+)?portugal|portugues\s+(?:europeu|europeia)|pt\s+pt|por\s+pt|ptpt|porpt)\b/,
  ptPtAudio: compileAudioCode('pt\\s+pt|por\\s+pt|ptpt|porpt'),
  ptPtTags: /\b(?:pt\s+pt|por\s+pt|ptpt|porpt)\b/,
  ptText: /\b(?:portuguese|portugues|por)\b/,
  ptAudio: compileAudioCode('pt|por'),
  ptTags: /\b(?:pt|por)\b/,
  germanText: /\b(?:german|deutsch|aleman|alemao|deu|ger)\b/,
  germanAudio: compileAudioCode('de|deu|ger'),
  germanTags: /\b(?:de|deu|ger)\b/,
  italianText: /\b(?:italian|italiano|italiana|ita)\b/,
  italianAudio: compileAudioCode('it|ita'),
  italianTags: /\b(?:it|ita)\b/,
  japaneseText: /\b(?:japanese|japones|japonesa|jpn)\b/,
  japaneseAudio: compileAudioCode('ja|jp|jpn'),
  japaneseTags: /\b(?:ja|jp|jpn)\b/,
  koreanText: /\b(?:korean|coreano|coreana|kor)\b/,
  koreanAudio: compileAudioCode('ko|kr|kor'),
  koreanTags: /\b(?:ko|kr|kor)\b/,
  russianText: /\b(?:russian|ruso|rusa|rus)\b/,
  russianAudio: compileAudioCode('ru|rus'),
  russianTags: /\b(?:ru|rus)\b/,
  chineseText: /\b(?:chinese|chino|china|mandarin|cantonese|zho|chi)\b/,
  chineseAudio: compileAudioCode('zh|zho|chi|cn'),
  chineseTags: /\b(?:zh|zho|chi|cn)\b/,
  turkishText: /\b(?:turkish|turco|turca|turkce|t(?:ur|r)|yerli)\b/,
  turkishAudio: compileAudioCode('tr|tur'),
  turkishTags: /\b(?:tr|tur|yerli)\b/,
  arabicText: /\b(?:arabic|arabe|ara|arb)\b/,
  arabicAudio: compileAudioCode('ar|ara'),
  arabicTags: /\b(?:ar|ara|arb)\b/,
  polishText: /\b(?:polish|polski|polaco|polska)\b/,
  polishAudio: compileAudioCode('pl|pol'),
  polishTags: /\b(?:pl|pol)\b/,
  hungarianText: /\b(?:hungarian|magyar|hungaro|hungara)\b/,
  hungarianAudio: compileAudioCode('hu|hun'),
  hungarianTags: /\b(?:hu|hun)\b/,
  thaiText: /\b(?:thai|tailandes|tailandesa|phasa thai)\b/,
  thaiAudio: compileAudioCode('th|tha'),
  thaiTags: /\b(?:th|tha)\b/,
  dutchText: /\b(?:dutch|nederlands|holandes|holandesa|flemish)\b/,
  dutchAudio: compileAudioCode('nl|nld|dut'),
  dutchTags: /\b(?:nl|nld|dut)\b/,
  swedishText: /\b(?:swedish|svenska|sueco|sueca)\b/,
  swedishAudio: compileAudioCode('sv|swe'),
  swedishTags: /\b(?:sv|swe)\b/,
  danishText: /\b(?:danish|dansk|danes|danesa)\b/,
  danishAudio: compileAudioCode('da|dan'),
  danishTags: /\b(?:da|dan)\b/,
  norwegianText: /\b(?:norwegian|norsk|noruego|noruega|bokmal)\b/,
  norwegianAudio: compileAudioCode('no|nor|nb|nob'),
  norwegianTags: /\b(?:no|nor|nb|nob)\b/,
  finnishText: /\b(?:finnish|suomi|finlandes|finlandesa)\b/,
  finnishAudio: compileAudioCode('fi|fin'),
  finnishTags: /\b(?:fi|fin)\b/,
  greekText: /\b(?:greek|ellinika|griego|griega)\b/,
  greekAudio: compileAudioCode('el|ell|gre'),
  greekTags: /\b(?:el|ell|gre)\b/,
  hebrewText: /\b(?:hebrew|ivrit|hebreo|hebrea)\b/,
  hebrewAudio: compileAudioCode('he|heb'),
  hebrewTags: /\b(?:he|heb|iw)\b/,
  ukrainianText: /\b(?:ukrainian|ukrayinska|ucraniano|ucraniana|ukrajinska)\b/,
  ukrainianAudio: compileAudioCode('uk|ukr'),
  ukrainianTags: /\b(?:uk|ukr)\b/,
  romanianText: /\b(?:romanian|romana|rumano|rumana)\b/,
  romanianAudio: compileAudioCode('ro|ron|rum'),
  romanianTags: /\b(?:ro|ron|rum)\b/,
  czechText: /\b(?:czech|cestina|checo|checa)\b/,
  czechAudio: compileAudioCode('cs|ces|cze'),
  czechTags: /\b(?:cs|ces|cze)\b/,
  tamilText: /\b(?:tamil|tam)\b/,
  tamilAudio: compileAudioCode('ta|tam'),
  tamilTags: /\b(?:ta|tam)\b/,
  hindiText: /\b(?:hindi|hin)\b/,
  hindiAudio: compileAudioCode('hi|hin'),
  hindiTags: /\b(?:hi|hin)\b/
};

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

  let bracketText = '';
  if (normalizedRaw.includes('[') || normalizedRaw.includes('(') || normalizedRaw.includes('{')) {
    const bracketParts = [];
    for (const match of normalizedRaw.matchAll(BRACKET_BLOCK_RE)) {
      const tag = normalize((match[1] ?? match[2] ?? match[3]).replace(SLASH_AMP_RE, ' and '));
      if (tag && !(titleInfo && titleInfo.paddedTitle.includes(` ${tag} `))) bracketParts.push(tag);
    }
    bracketText = bracketParts.join(' ');
  }

  text = stripSubtitleLanguages(text);
  if (!text && !bracketText) return ['unknown'];
  const tags = stripSubtitleLanguages(bracketText);
  const hasTags = tags.length > 0;

  const latino = DETECTORS.latinoText.test(text) || (hasTags && DETECTORS.latinoTags.test(tags));
  const castellano = DETECTORS.castellanoText.test(text) || (hasTags && DETECTORS.castellanoTags.test(tags));
  const spanish = DETECTORS.spanishText.test(text) || DETECTORS.spanishAudio.test(text) || (hasTags && DETECTORS.spanishTags.test(tags));
  const english = DETECTORS.englishText.test(text) || DETECTORS.englishAudio.test(text) || (hasTags && DETECTORS.englishTags.test(tags));
  const french = DETECTORS.frenchText.test(text) || DETECTORS.frenchAudio.test(text) || (hasTags && DETECTORS.frenchTags.test(tags));
  const portugueseBrazil = DETECTORS.ptBrText.test(text) || DETECTORS.ptBrAudio.test(text) || (hasTags && DETECTORS.ptBrTags.test(tags));
  const portuguesePortugal = DETECTORS.ptPtText.test(text) || DETECTORS.ptPtAudio.test(text) || (hasTags && DETECTORS.ptPtTags.test(tags));
  const portuguese = DETECTORS.ptText.test(text) || DETECTORS.ptAudio.test(text) || (hasTags && DETECTORS.ptTags.test(tags));
  const german = DETECTORS.germanText.test(text) || DETECTORS.germanAudio.test(text) || (hasTags && DETECTORS.germanTags.test(tags));
  const italian = DETECTORS.italianText.test(text) || DETECTORS.italianAudio.test(text) || (hasTags && DETECTORS.italianTags.test(tags));
  const japanese = DETECTORS.japaneseText.test(text) || DETECTORS.japaneseAudio.test(text) || (hasTags && DETECTORS.japaneseTags.test(tags));
  const korean = DETECTORS.koreanText.test(text) || DETECTORS.koreanAudio.test(text) || (hasTags && DETECTORS.koreanTags.test(tags));
  const russian = DETECTORS.russianText.test(text) || DETECTORS.russianAudio.test(text) || (hasTags && DETECTORS.russianTags.test(tags));
  const chinese = DETECTORS.chineseText.test(text) || DETECTORS.chineseAudio.test(text) || (hasTags && DETECTORS.chineseTags.test(tags));
  const turkish = DETECTORS.turkishText.test(text) || DETECTORS.turkishAudio.test(text) || (hasTags && DETECTORS.turkishTags.test(tags));
  const arabic = DETECTORS.arabicText.test(text) || DETECTORS.arabicAudio.test(text) || (hasTags && DETECTORS.arabicTags.test(tags));
  const polish = DETECTORS.polishText.test(text) || DETECTORS.polishAudio.test(text) || (hasTags && DETECTORS.polishTags.test(tags));
  const hungarian = DETECTORS.hungarianText.test(text) || DETECTORS.hungarianAudio.test(text) || (hasTags && DETECTORS.hungarianTags.test(tags));
  const thai = DETECTORS.thaiText.test(text) || DETECTORS.thaiAudio.test(text) || (hasTags && DETECTORS.thaiTags.test(tags));
  const dutch = DETECTORS.dutchText.test(text) || DETECTORS.dutchAudio.test(text) || (hasTags && DETECTORS.dutchTags.test(tags));
  const swedish = DETECTORS.swedishText.test(text) || DETECTORS.swedishAudio.test(text) || (hasTags && DETECTORS.swedishTags.test(tags));
  const danish = DETECTORS.danishText.test(text) || DETECTORS.danishAudio.test(text) || (hasTags && DETECTORS.danishTags.test(tags));
  const norwegian = DETECTORS.norwegianText.test(text) || DETECTORS.norwegianAudio.test(text) || (hasTags && DETECTORS.norwegianTags.test(tags));
  const finnish = DETECTORS.finnishText.test(text) || DETECTORS.finnishAudio.test(text) || (hasTags && DETECTORS.finnishTags.test(tags));
  const greek = DETECTORS.greekText.test(text) || DETECTORS.greekAudio.test(text) || (hasTags && DETECTORS.greekTags.test(tags));
  const hebrew = DETECTORS.hebrewText.test(text) || DETECTORS.hebrewAudio.test(text) || (hasTags && DETECTORS.hebrewTags.test(tags));
  const ukrainian = DETECTORS.ukrainianText.test(text) || DETECTORS.ukrainianAudio.test(text) || (hasTags && DETECTORS.ukrainianTags.test(tags));
  const romanian = DETECTORS.romanianText.test(text) || DETECTORS.romanianAudio.test(text) || (hasTags && DETECTORS.romanianTags.test(tags));
  const czech = DETECTORS.czechText.test(text) || DETECTORS.czechAudio.test(text) || (hasTags && DETECTORS.czechTags.test(tags));
  const tamil = DETECTORS.tamilText.test(text) || DETECTORS.tamilAudio.test(text) || (hasTags && DETECTORS.tamilTags.test(tags));
  const hindi = DETECTORS.hindiText.test(text) || DETECTORS.hindiAudio.test(text) || (hasTags && DETECTORS.hindiTags.test(tags));

  const languages = [];
  if (latino) languages.push('latino');
  if (castellano) languages.push('castellano');
  if (spanish && !latino && !castellano) languages.push('espanol');
  if (english) languages.push('ingles');
  if (french) languages.push('frances');
  if (portuguesePortugal || (portuguese && !portugueseBrazil)) languages.push('portugues');
  if (portugueseBrazil) languages.push('portugues-br');
  if (german) languages.push('aleman');
  if (italian) languages.push('italiano');
  if (japanese) languages.push('japones');
  if (korean) languages.push('coreano');
  if (russian) languages.push('ruso');
  if (chinese) languages.push('chino');
  if (turkish) languages.push('turco');
  if (arabic) languages.push('arabe');
  if (polish) languages.push('polaco');
  if (hungarian) languages.push('hungaro');
  if (thai) languages.push('tailandes');
  if (dutch) languages.push('holandes');
  if (swedish) languages.push('sueco');
  if (danish) languages.push('danes');
  if (norwegian) languages.push('noruego');
  if (finnish) languages.push('finlandes');
  if (greek) languages.push('griego');
  if (hebrew) languages.push('hebreo');
  if (ukrainian) languages.push('ucraniano');
  if (romanian) languages.push('rumano');
  if (czech) languages.push('checo');
  if (tamil) languages.push('tamil');
  if (hindi) languages.push('hindi');
  return languages.length ? languages : ['unknown'];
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
