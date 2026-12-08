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

// Detecta etiquetas habituales sin confundir el idioma de subtítulos con el del audio.
export function languagesOf(name, mediaTitle = '') {
  const raw = String(name || '');
  // Un bloque dedicado a subtítulos no aporta pistas de audio, incluso si
  // enumera varios códigos separados por comas o barras.
  const withoutSubtitleBlocks = raw.replace(/\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\}/g, (block, a, b, c) => {
    const contents = a ?? b ?? c;
    return /\b(?:sub|subs|subbed|subtitles?|softsubs?|hardsubs?|subtitulos?|subtitulad[oa])\b/i.test(contents)
      && !/\b(?:audio|dub|dubbed|dublado)\b/i.test(contents) ? ' ' : block;
  });
  const normalizedRaw = withoutSubtitleBlocks.replace(/தமிழ்/gu, ' Tamil ').replace(/हिन्दी|हिंदी/gu, ' Hindi ');
  let text = normalize(normalizedRaw.replace(/[\/&]/g, ' and '));
  const normalizedTitle = normalize(String(mediaTitle || '').replace(/[\/&]/g, ' and '));
  if (normalizedTitle) {
    const titlePattern = new RegExp(`\\b${normalizedTitle.replace(/\s+/g, '\\s+')}\\b`, 'g');
    text = text.replace(titlePattern, ' ');
  }
  text = text.replace(/\s+/g, ' ').trim();
  const bracketText = [...normalizedRaw.matchAll(/\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\}/g)]
    .map(match => normalize((match[1] ?? match[2] ?? match[3]).replace(/[\/&]/g, ' and ')))
    .filter(tag => tag && !(normalizedTitle && (` ${normalizedTitle} `).includes(` ${tag} `)))
    .join(' ');
  const languageTerm = '(?:spanish\\s+(?:latin|latino|latina|latam)|latin\\s+spanish|espanol\\s+(?:latino|latina|latam)|es\\s+(?:la|mx|419|es)|(?:esp|spa)\\s+lat|(?:esp|spa)\\s+es|brazilian\\s+portuguese|portuguese\\s+(?:(?:from\\s+)?brazil|(?:from\\s+)?portugal|european)|portugues\\s+(?:(?:de|do)\\s+)?(?:brasil|brazil|portugal)|portugues\\s+(?:brasileiro|brasileira|europeu|europeia)|pt\\s+(?:br|pt)|por\\s+(?:br|pt)|ptbr|porbr|ptpt|porpt|french|francais|frances|portuguese|portugues|brazilian|german|deutsch|aleman|alemao|italian|italiano|italiana|japanese|japones|japonesa|korean|coreano|coreana|russian|ruso|rusa|chinese|chino|china|mandarin|cantonese|spanish|espanol|espanola|latino|latina|latam|castellano|castilian|spain|espana|english|ingles|eng|turkish|turco|turkce|arabic|arabe|arab|polish|polski|polaco|hindi|hungarian|magyar|hungaro|thai|tailandes|dutch|nederlands|holandes|swedish|svenska|sueco|danish|dansk|danes|norwegian|norsk|noruego|finnish|suomi|finlandes|greek|ellinika|griego|hebrew|ivrit|hebreo|ukrainian|ukrayinska|ucraniano|romanian|romana|rumano|czech|cestina|checo|tamil|tam|ta|hindi|hin|hi|fra|fre|por|deu|ger|ita|jpn|kor|rus|zho|chi|spa|esp|fr|pt|br|de|it|ja|jp|ko|kr|ru|zh|cn|tr|tur|ar|ara|pl|pol|hu|hun|th|tha|nl|nld|dut|sv|swe|da|dan|no|nor|nb|fi|fin|el|ell|gre|he|heb|uk|ukr|ro|ron|rum|cs|ces|cze)';
  const languageList = `${languageTerm}(?:\\s+(?:and|y|or|o)\\s+${languageTerm})*`;
  const subtitleMarker = '(?:sub|subs|subbed|subtitle|subtitles|softsub|softsubs|hardsub|hardsubs|subtitulos|subtitulo|subtitulado|subtitulada)';
  const stripSubtitleLanguages = value => value
    .replace(new RegExp(`\\b${languageList}\\s+\\b${subtitleMarker}\\b`, 'g'), ' ')
    .replace(new RegExp(`\\b${subtitleMarker}\\b(?:\\s+(?:in|en|language))?\\s+${languageList}\\b`, 'g'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
  text = stripSubtitleLanguages(text);
  const tags = stripSubtitleLanguages(bracketText);
  const audioCode = codes => new RegExp(`\\b(?:audio|dub|dubbed|dublado|idioma|language)\\s+(?:${codes})\\b`).test(text);
  const latino = /\b(?:latino|latina|latam|spanish\s+latin|spanish\s+latam|latin\s+spanish|espanol\s+latino|espanol\s+latam|(?:es|esp|spa)\s+(?:la|lat|latam|mx|419))\b/.test(text)
    || /\b(?:lat|latam|latino|latina|es\s+(?:la|mx|419)|(?:esp|spa)\s+lat)\b/.test(tags);
  const castellano = /\b(?:castellano|castilian|spain\s+spanish|spanish\s+spain|espanol\s+(?:de\s+)?espana|espana\s+spanish|(?:es|esp|spa)\s+es)\b/.test(text)
    || /\b(?:cast|castellano|castilian|es\s+es|(?:esp|spa)\s+es)\b/.test(tags);
  const spanish = /\b(?:spanish|espanol|espanola|spa|esp)\b/.test(text)
    || audioCode('es|spa|esp')
    || /\b(?:es|spa|esp)\b/.test(tags);
  const english = /\b(?:english|ingles|eng)\b/.test(text)
    || audioCode('en|eng')
    || /\b(?:en|eng)\b/.test(tags);
  const french = /\b(?:french|francais|frances|fra|fre)\b/.test(text)
    || audioCode('fr|fra|fre')
    || /\b(?:fr|fra|fre)\b/.test(tags);
  const portugueseBrazil = /\b(?:brazilian(?:\s+portuguese)?|portuguese\s+(?:(?:from\s+)?brazil)|portugues\s+(?:(?:de|do)\s+)?(?:brasil|brazil)|portugues\s+(?:brasileiro|brasileira)|pt\s+br|por\s+br|ptbr|porbr)\b/.test(text)
    || audioCode('pt\\s+br|por\\s+br|ptbr|porbr|br|bra')
    || /\b(?:pt\s+br|por\s+br|ptbr|porbr|br|bra)\b/.test(tags);
  const portuguesePortugal = /\b(?:european\s+portuguese|portuguese\s+(?:(?:from\s+)?portugal|european)|portugues\s+(?:(?:de|do)\s+)?portugal|portugues\s+(?:europeu|europeia)|pt\s+pt|por\s+pt|ptpt|porpt)\b/.test(text)
    || audioCode('pt\\s+pt|por\\s+pt|ptpt|porpt')
    || /\b(?:pt\s+pt|por\s+pt|ptpt|porpt)\b/.test(tags);
  const portuguese = /\b(?:portuguese|portugues|por)\b/.test(text)
    || audioCode('pt|por')
    || /\b(?:pt|por)\b/.test(tags);
  const german = /\b(?:german|deutsch|aleman|alemao|deu|ger)\b/.test(text)
    || audioCode('de|deu|ger')
    || /\b(?:de|deu|ger)\b/.test(tags);
  const italian = /\b(?:italian|italiano|italiana|ita)\b/.test(text)
    || audioCode('it|ita')
    || /\b(?:it|ita)\b/.test(tags);
  const japanese = /\b(?:japanese|japones|japonesa|jpn)\b/.test(text)
    || audioCode('ja|jp|jpn')
    || /\b(?:ja|jp|jpn)\b/.test(tags);
  const korean = /\b(?:korean|coreano|coreana|kor)\b/.test(text)
    || audioCode('ko|kr|kor')
    || /\b(?:ko|kr|kor)\b/.test(tags);
  const russian = /\b(?:russian|ruso|rusa|rus)\b/.test(text)
    || audioCode('ru|rus')
    || /\b(?:ru|rus)\b/.test(tags);
  const chinese = /\b(?:chinese|chino|china|mandarin|cantonese|zho|chi)\b/.test(text)
    || audioCode('zh|zho|chi|cn')
    || /\b(?:zh|zho|chi|cn)\b/.test(tags);
  // Bloque ampliado: idiomas habituales en releases de trackers internacionales. Se separan de los anteriores
  // para no alterar la detección existente (latino/castellano y los 10 idiomas ya soportados).
  // "Yerli" es el marcador con el que los trackers turcos etiquetan su propio cine
  // ("Yerli Film", "Yerli Dizi"): sin él, el título en turco quedaba como desconocido y se filtraba.
  const turkish = /\b(?:turkish|turco|turca|turkce|t(?:ur|r))\b/.test(text)
    || audioCode('tr|tur')
    || /\b(?:tr|tur|yerli)\b/.test(tags)
    || /\byerli\b/.test(text);
  const arabic = /\b(?:arabic|arabe|ara|arb)\b/.test(text)
    || audioCode('ar|ara')
    || /\b(?:ar|ara|arb)\b/.test(tags);
  const polish = /\b(?:polish|polski|polaco|polska)\b/.test(text)
    || audioCode('pl|pol')
    || /\b(?:pl|pol)\b/.test(tags);
  const hungarian = /\b(?:hungarian|magyar|hungaro|hungara)\b/.test(text)
    || audioCode('hu|hun')
    || /\b(?:hu|hun)\b/.test(tags);
  const thai = /\b(?:thai|tailandes|tailandesa|phasa thai)\b/.test(text)
    || audioCode('th|tha')
    || /\b(?:th|tha)\b/.test(tags);
  const dutch = /\b(?:dutch|nederlands|holandes|holandesa|flemish)\b/.test(text)
    || audioCode('nl|nld|dut')
    || /\b(?:nl|nld|dut)\b/.test(tags);
  const swedish = /\b(?:swedish|svenska|sueco|sueca)\b/.test(text)
    || audioCode('sv|swe')
    || /\b(?:sv|swe)\b/.test(tags);
  const danish = /\b(?:danish|dansk|danes|danesa)\b/.test(text)
    || audioCode('da|dan')
    || /\b(?:da|dan)\b/.test(tags);
  const norwegian = /\b(?:norwegian|norsk|noruego|noruega|bokmal)\b/.test(text)
    || audioCode('no|nor|nb|nob')
    || /\b(?:no|nor|nb|nob)\b/.test(tags);
  const finnish = /\b(?:finnish|suomi|finlandes|finlandesa)\b/.test(text)
    || audioCode('fi|fin')
    || /\b(?:fi|fin)\b/.test(tags);
  const greek = /\b(?:greek|ellinika|griego|griega)\b/.test(text)
    || audioCode('el|ell|gre')
    || /\b(?:el|ell|gre)\b/.test(tags);
  const hebrew = /\b(?:hebrew|ivrit|hebreo|hebrea)\b/.test(text)
    || audioCode('he|heb')
    || /\b(?:he|heb|iw)\b/.test(tags);
  const ukrainian = /\b(?:ukrainian|ukrayinska|ucraniano|ucraniana|ukrajinska)\b/.test(text)
    || audioCode('uk|ukr')
    || /\b(?:uk|ukr)\b/.test(tags);
  const romanian = /\b(?:romanian|romana|rumano|rumana)\b/.test(text)
    || audioCode('ro|ron|rum')
    || /\b(?:ro|ron|rum)\b/.test(tags);
  const czech = /\b(?:czech|cestina|checo|checa)\b/.test(text)
    || audioCode('cs|ces|cze')
    || /\b(?:cs|ces|cze)\b/.test(tags);
  const tamil = /\b(?:tamil|tam)\b/.test(text)
    || audioCode('ta|tam')
    || /\b(?:ta|tam)\b/.test(tags);
  const hindi = /\b(?:hindi|hin)\b/.test(text)
    || audioCode('hi|hin')
    || /\b(?:hi|hin)\b/.test(tags);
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
