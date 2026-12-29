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
export const SPANISH_AUDIO = new Set(['latino', 'castellano', 'espanol', 'spa']);

const SPANISH_UMBRA_ALIASES = new Map([
  ['latino', 'latino'], ['latina', 'latino'], ['lat', 'latino'], ['latin', 'latino'], ['latam', 'latino'],
  ['latinoamericano', 'latino'], ['latinoamericana', 'latino'], ['latinoamerica', 'latino'], ['latinoamérica', 'latino'],
  ['hispano', 'latino'], ['hispanoamericano', 'latino'], ['hispanoamericano/a', 'latino'], ['doblaje mexicano', 'latino'],
  ['latino neutro', 'latino'], ['latino neutral', 'latino'], ['espanol neutro', 'latino'], ['español neutro', 'latino'],
  ['espanol (neutro)', 'latino'], ['español (neutro)', 'latino'], ['espanol (latinoamerica)', 'latino'], ['español (latinoamérica)', 'latino'],
  ['espanol (latino)', 'latino'], ['español (latino)', 'latino'], ['espanol (la)', 'latino'], ['español (la)', 'latino'],
  ['espanol (mx)', 'latino'], ['español (mx)', 'latino'], ['espanol (419)', 'latino'], ['español (419)', 'latino'],
  ['espanol (lat)', 'latino'], ['español (lat)', 'latino'], ['espanol (mexico)', 'latino'], ['español (méxico)', 'latino'],
  ['spanish (la)', 'latino'], ['spanish (mx)', 'latino'], ['spanish (419)', 'latino'], ['spanish (lat)', 'latino'],
  ['spanish (latin america)', 'latino'], ['spanish (neutral)', 'latino'], ['latin american', 'latino'], ['latin spanish', 'latino'],
  ['dual lat', 'latino'], ['dual-lat', 'latino'], ['dual_lat', 'latino'], ['dual latino', 'latino'], ['dual-latino', 'latino'],
  ['dual latam', 'latino'], ['dual-latam', 'latino'], ['dual latin', 'latino'], ['dual-latin', 'latino'],
  ['dual la', 'latino'], ['dual-la', 'latino'], ['dual mx', 'latino'], ['dual-mx', 'latino'],
  ['dual 419', 'latino'], ['dual-419', 'latino'], ['dual neutro', 'latino'], ['dual-neutro', 'latino'],
  ['es-419', 'latino'], ['es419', 'latino'], ['es-mx', 'latino'], ['esmx', 'latino'], ['es-la', 'latino'], ['esla', 'latino'],
  ['es-lat', 'latino'], ['eslat', 'latino'], ['es-latam', 'latino'], ['eslatam', 'latino'],
  ['espa-lat', 'latino'], ['spalat', 'latino'], ['spa-la', 'latino'], ['spala', 'latino'], ['spa-mx', 'latino'], ['spamx', 'latino'],
  ['esp-lat', 'latino'], ['esplat', 'latino'], ['esp-la', 'latino'], ['espla', 'latino'], ['esp-mx', 'latino'], ['espmx', 'latino'],
  ['espa-la', 'latino'], ['espala', 'latino'], ['espa-mx', 'latino'], ['espamx', 'latino'],
  ['es-ar', 'latino'], ['esar', 'latino'], ['es-co', 'latino'], ['esco', 'latino'], ['es-cl', 'latino'], ['escl', 'latino'],
  ['es-pe', 'latino'], ['espe', 'latino'], ['es-ve', 'latino'], ['esve', 'latino'], ['es-uy', 'latino'], ['esuy', 'latino'],
  ['es-ec', 'latino'], ['esec', 'latino'], ['es-cr', 'latino'], ['escr', 'latino'], ['es-do', 'latino'], ['esdo', 'latino'],
  ['es-pr', 'latino'], ['espr', 'latino'], ['mx', 'latino'], ['la', 'latino'], ['419', 'latino'], ['spl', 'latino'], ['snl', 'latino'], ['neutro', 'latino'], ['neutral', 'latino'],
  ['castellano', 'castellano'], ['cast', 'castellano'], ['cas', 'castellano'], ['castilian', 'castellano'],
  ['castiliano', 'castellano'], ['castizo', 'castellano'], ['iberico', 'castellano'], ['ibérico', 'castellano'],
  ['iberian', 'castellano'], ['peninsular', 'castellano'], ['castellano neutro', 'castellano'], ['castilian spanish', 'castellano'],
  ['espanol (espana)', 'castellano'], ['español (españa)', 'castellano'], ['espanol (esp)', 'castellano'], ['español (esp)', 'castellano'],
  ['espanol (esp.)', 'castellano'], ['español (esp.)', 'castellano'], ['espanol (es)', 'castellano'], ['español (es)', 'castellano'],
  ['espanol (castizo)', 'castellano'], ['español (castizo)', 'castellano'], ['espanol (iberico)', 'castellano'], ['español (ibérico)', 'castellano'],
  ['spanish (spain)', 'castellano'], ['spanish (es)', 'castellano'], ['spanish (esp)', 'castellano'], ['spanish (castilian)', 'castellano'],
  ['dual cast', 'castellano'], ['dual-cast', 'castellano'], ['dual_cast', 'castellano'],
  ['dual cas', 'castellano'], ['dual-cas', 'castellano'], ['dual_cas', 'castellano'],
  ['dual castellano', 'castellano'], ['dual-castellano', 'castellano'], ['dual_castellano', 'castellano'],
  ['dual castilian', 'castellano'], ['dual-castilian', 'castellano'], ['dual castizo', 'castellano'],
  ['es-es', 'castellano'], ['eses', 'castellano'], ['es-cas', 'castellano'], ['escas', 'castellano'],
  ['es-cast', 'castellano'], ['escast', 'castellano'], ['spa-es', 'castellano'], ['spaes', 'castellano'],
  ['esp-es', 'castellano'], ['espes', 'castellano'], ['spa-cas', 'castellano'], ['spacas', 'castellano'],
  ['spa-cast', 'castellano'], ['spacast', 'castellano'], ['esp-cas', 'castellano'], ['espcas', 'castellano'],
  ['esp-cast', 'castellano'], ['espcast', 'castellano'], ['espa-es', 'castellano'], ['espacas', 'castellano'], ['espacast', 'castellano'], ['sca', 'castellano'],
  ['espanol', 'espanol'], ['español', 'espanol'], ['espanola', 'espanol'], ['española', 'espanol'],
  ['spanish', 'espanol'], ['esp', 'espanol'], ['spa', 'espanol'], ['espa', 'espanol'], ['spn', 'espanol'], ['es', 'espanol'],
  ['dual es', 'espanol'], ['dual-es', 'espanol'], ['dual_es', 'espanol'],
  ['dual esp', 'espanol'], ['dual-esp', 'espanol'], ['dual spa', 'espanol'], ['dual-spa', 'espanol'],
  ['dual espanol', 'espanol'], ['dual-espanol', 'espanol'], ['dual español', 'espanol'], ['dual-español', 'espanol'],
  ['dual spanish', 'espanol'], ['dual-spanish', 'espanol']
]);

/** Normaliza cualquier alias de español (Dual-Lat, ES-419, Cast, Cas, ES-ES, Esp…) a `'latino' | 'castellano' | 'espanol'`. */
export function normalizarIdiomaUmbra(valor) {
  const key = String(valor || '').trim().toLowerCase().replace(/Ã[±‘\u0091]/g, 'n').replace(/ã[‘±]/g, 'n').replace(/\s+/g, ' ');
  if (!key) return '';
  return SPANISH_UMBRA_ALIASES.get(key) || '';
}

/**
 * Clasificación estricta para UMBRA: solo castellano, latino o español.
 *
 * - `'espanol'`: alguna pista es español (latino, castellano o español).
 * - `'no_espanol'`: se sabe el idioma de todas las pistas (`completo`) y
 *   ninguna es español. Solo así se puede afirmar que NO es español.
 * - `'desconocido'`: no se sabe (vacío, con `unknown`, o incompleto sin español).
 *
 * `ids` son los ids internos (`latino`, `ingles`, `otro`…). Un `unknown` deja
 * todo en `desconocido`: lo que no se sabe no se rechaza ni se borra por
 * español. `no_espanol` es la única señal para omitir o purgar.
 */
export function clasificaIdiomas(ids, { completo = false } = {}) {
  const lista = (Array.isArray(ids) ? ids : [])
    .map(id => String(id || '').toLowerCase())
    .filter(Boolean);
  if (lista.some(id => SPANISH_AUDIO.has(id))) return 'espanol';
  // Un «unknown» en la lista la deja incompleta: sin saber todas las pistas no
  // se puede afirmar que falte el español.
  if (!lista.length || lista.some(id => id === 'unknown')) return 'desconocido';
  // «otro» es un idioma conocido que no es nuestro: con la lista completa (o
  // siendo todo «otro»), no hay español.
  if (completo || lista.every(id => id === 'otro')) return 'no_espanol';
  return 'desconocido';
}

/** ¿Se puede afirmar que el audio NO es español? (ver `clasificaIdiomas`). */
export const esNoEspanolConfirmado = (ids, opciones) => clasificaIdiomas(ids, opciones) === 'no_espanol';

const BRACKET_BLOCK_RE = /\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\}/g;
const SUBTITLE_IN_BLOCK_RE = /\b(?:sub|subs|subbed|subtitles?|softsubs?|hardsubs?|subtitulos?|subtitulad[oa]|chs|cht)\b/i;
const AUDIO_IN_BLOCK_RE = /\b(?:audio|dub|dubbed|dublado|doblado|doblaje|dublaj)\b/i;
const AUDIO_CONTEXT_RE = /\b(?:audio|dub|dubbed|dublado|doblado|doblaje|dublaj|idioma|language|langue|lingua|sprak)\b/;
const SLASH_AMP_RE = /[\/&]/g;
const TAMIL_SCRIPT_RE = /தமிழ்/gu;
const HINDI_SCRIPT_RE = /हिन्दी|हिंदी/gu;

const SUBTITLE_MARKER = '(?:sub|subs|subbed|subtitle|subtitles|softsub|softsubs|hardsub|hardsubs|subtitulos|subtitulo|subtitulado|subtitulada)';
// VOSE también describe subtítulos. Se trata por separado para que una marca
// explícita de audio (`audio latino`, `doblado`, etc.) pueda conservarse.
const VOSE_MARKER = '(?:vose|v[\\s._-]+o[\\s._-]+s[\\s._-]+e)';
const EXTERNAL_SUBTITLE_MARKER = `(?:${SUBTITLE_MARKER}|${VOSE_MARKER})`;

const MULTI_AUDIO_RE = /\b(?:multi[\s._-]*(?:audios?|doblajes?)|multiple[\s._-]*audios?|dual[\s._-]*audios?)\b/iu;
const MULTI_SUBTITLE_RE = /\b(?:multi[\s._-]*(?:sub(?:title)?s?|subt[ií]tul\w*)|subs?[\s._-]*multi)\b/iu;
const MULTI_LANGUAGE_RE = /\b(?:multi[\s._-]*(?:lang(?:uage|uages)?|idiomas?|lingua|lenguas?)|multiple[\s._-]*languages?)\b/iu;

/** Marcas genéricas de pistas; no afirman qué idiomas contiene el release. */
export function languageTrackFeatures(name) {
  const raw = String(name || '');
  return {
    multiAudio: MULTI_AUDIO_RE.test(raw),
    multiSubtitles: MULTI_SUBTITLE_RE.test(raw),
    multiLanguage: MULTI_LANGUAGE_RE.test(raw)
  };
}

const HAS_SUBTITLE_MARKER_RE = new RegExp(`\\b${EXTERNAL_SUBTITLE_MARKER}\\b`);
const SUBTITLE_MARKER_FIND_RE = new RegExp(`\\b${EXTERNAL_SUBTITLE_MARKER}\\b`, 'gi');
let STRIP_SUBTITLE_BEFORE_RE;
let STRIP_SUBTITLE_AFTER_RE;

// Las tablas se normalizan una sola vez. Los nombres completos pueden aparecer
// en el release; los códigos de dos letras sólo se aceptan en etiquetas o cuando
// hay una marca explícita de audio, para no confundir palabras ordinarias con audio.
const LANGUAGE_NAMES = {
  latino: [
    'latino', 'latina', 'latam', 'latinoamericano', 'latinoamericana', 'latino neutro',
    'latin american', 'latin america', 'latino americano', 'latino american',
    'spanish latin', 'spanish latam', 'latin spanish', 'latin american spanish',
    'spanish latin america', 'espanol latino', 'espanol latina', 'espanol latam',
    'espanol latinoamerica', 'espanol de latinoamerica', 'espanol latinoamericano', 'espanol neutro',
    'latinoamerica', 'hispanoamericano', 'hispanoamerica', 'espanol hispanoamerica', 'espanol de hispanoamerica',
    'espanol mexico', 'espanol de mexico', 'espanol mexicano', 'spanish mexico', 'mexican spanish',
    'doblaje mexicano', 'doblado mexicano', 'doblaje latino', 'doblado latino',
    'espanol la', 'espanol mx', 'espanol 419', 'espanol lat', 'espanol neutral',
    'spanish la', 'spanish mx', 'spanish 419', 'spanish lat', 'spanish neutral',
    'dual la', 'dual mx', 'dual 419', 'dual neutro', 'dual hispano', 'dual mexicano', 'dual lat',
    'latino cast', 'latino cas', 'latino castellano', 'latino castilian', 'latino espanol', 'latino spanish',
    'latino ingles', 'latino english', 'ingles latino', 'english latino',
    'true latino', 'true latin'
  ],
  castellano: [
    'castellano', 'castilian', 'castiliano', 'castizo', 'iberico', 'iberico castellano',
    'iberian spanish', 'castizo spanish', 'spanish castizo',
    'castellano iberico', 'castellano peninsular', 'castellano castizo', 'castellano neutro',
    'castellano europeo', 'castellano espana', 'castellano de espana', 'castellano castilla',
    'spanish spain', 'spain spanish', 'espanol espana', 'espanol de espana', 'espanol castilla',
    'spanish es', 'spanish esp', 'spanish spa', 'spanish cas', 'spanish cast',
    'espana spanish', 'european spanish', 'spanish european', 'espanol peninsular', 'espanol europeo',
    'espanol iberico', 'espanol castellano', 'espanol castizo',
    'castilian peninsular', 'castilian iberico', 'castilian iberian', 'castilian spain',
    'doblaje castellano', 'doblado castellano', 'doblado espanol', 'doblado espana', 'doblado iberico',
    'spanish castilian', 'castilian spanish', 'dual cast', 'dual castellano', 'dual castilian',
    'dual castizo', 'dual iberico', 'dual peninsular', 'dual espana', 'dual castilla',
    'true castellano', 'true castilian', 'true castiliano', 'true castizo',
    'castellano ingles', 'castellano english', 'castilian ingles', 'castilian english'
  ],
  espanol: [
    'spanish', 'espanol', 'espanola',
    'idioma espanol', 'idioma esp', 'idioma spa', 'idioma es',
    'doblaje espanol',
    'dual espanol', 'dual spanish', 'dual esp', 'dual spa', 'dual espa', 'dual es',
    'es dual', 'esp dual', 'spa dual', 'espa dual'
  ],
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
  italiano: ['italian', 'italiano'],
  japones: ['japanese', 'japones', '日本語', 'にほんご', 'にっぽんご', 'ニホンゴ', 'ニッポンゴ'],
  coreano: ['korean', 'coreano', '한국어', '조선말'],
  ruso: ['russian', 'ruso', 'русский', 'ру́сский'],
  chino: ['chinese', 'chino', 'mandarin', 'cantonese', '中文', '汉语', '漢語', '普通话', '國語'],
  turco: ['turkish', 'turco', 'turkce', 'yerli'],
  arabe: ['arabic', 'arabe', 'arab', 'العربية', 'عربي'],
  polaco: ['polish', 'polski', 'polaco', 'polska'],
  hungaro: ['hungarian', 'magyar', 'hungaro'],
  tailandes: ['thai', 'tailandes', 'phasa thai', 'ไทย'],
  holandes: ['dutch', 'nederlands', 'holandes', 'flemish'],
  sueco: ['swedish', 'svenska', 'sueco'],
  danes: ['danish', 'dansk', 'danes'],
  noruego: ['norwegian', 'norsk', 'noruego', 'bokmal'],
  finlandes: ['finnish', 'suomi', 'finlandes'],
  griego: ['greek', 'ellinika', 'griego', 'ελληνικά'],
  hebreo: ['hebrew', 'ivrit', 'hebreo', 'עברית'],
  ucraniano: ['ukrainian', 'ukrayinska', 'ucraniano', 'ukrajinska', 'українська', 'украинский'],
  rumano: ['romanian', 'romana', 'rumano'],
  checo: ['czech', 'cestina', 'checo'],
  tamil: ['tamil'],
  hindi: ['hindi']
};

// Códigos adicionales que no pertenecen a la tabla ISO del adaptador Torznab.
const LANGUAGE_CODES = {
  latino: ['lat', 'latam', 'esla', 'esmx', 'es419', 'eslat', 'eslatam', 'lati', 'latin', 'spl', 'snl', 'neutro', 'hispano', 'hispanoamericano'],
  castellano: ['cast', 'cas', 'castilian', 'castiliano', 'castizo', 'sca', 'iberico', 'peninsular'],
  espanol: ['sp', 'espa', 'spn'],
  ingles: ['ing'],
  'portugues-br': ['ptbr', 'porbr', 'br', 'bra'],
  portuguesPt: ['ptpt', 'porpt'],
  japones: ['jap'],
  chino: ['chs', 'cht'],
  hebreo: ['iw']
};

// En femenino casi siempre hablan de la obra («La chica danesa») o del país
// («China»), no de la pista: solo valen en una etiqueta o junto a «audio».
const FEMININE_NAMES = {
  italiano: ['italiana'], japones: ['japonesa'], coreano: ['coreana'], ruso: ['rusa'], chino: ['china'], turco: ['turca'],
  hungaro: ['hungara'], tailandes: ['tailandesa'], holandes: ['holandesa'], sueco: ['sueca'], danes: ['danesa'], noruego: ['noruega'],
  finlandes: ['finlandesa'], griego: ['griega'], hebreo: ['hebrea'], ucraniano: ['ucraniana'], rumano: ['rumana'], checo: ['checa']
};

// Estas variantes regionales ya se aceptaban fuera de corchetes en releases
// reales; se conservan como nombres para no perder compatibilidad.
const REGIONAL_NAME_CODES = {
  latino: [
    'dual lat', 'dual latino', 'dual latam', 'es la', 'es mx', 'es 419', 'esp la', 'spa la', 'es lat', 'spa lat', 'esp lat',
    'esp la', 'esp mx', 'esp 419', 'esp lat', 'spa mx', 'spa 419', 'spa latam', 'espa la', 'espa mx', 'espa lat', 'espa 419',
    'spal', 'spalat', 'esplat', 'esla', 'esmx', 'es419', 'eslat', 'eslatam', 'spl', 'snl',
    'lat ing', 'lat eng', 'ing lat', 'eng lat', 'latam ing', 'latam eng', 'ing latam', 'eng latam',
    'lat cast', 'cast lat', 'lat cas',
    'dual neutro', 'dual hispano',
    'dual es la', 'dual es lat', 'dual spa lat', 'dual esp lat', 'espanol latino'
  ],
  castellano: [
    'dual cast', 'dual cas', 'dual castellano', 'dual castilian', 'dual castizo', 'dual iberico', 'dual peninsular',
    'es es', 'esp es', 'spa es', 'espa es', 'eses', 'escas', 'escast', 'spacas', 'spacast', 'espcas', 'espcast', 'sca',
    'cast ing', 'cast eng', 'ing cast', 'eng cast', 'cas ing', 'cas eng', 'ing cas', 'eng cas',
    'lat cast', 'cast lat', 'lat cas', 'cas lat', 'cas cast', 'cast cas',
    'dual es es', 'dual es cast', 'dual es cas', 'spa cast', 'esp cast', 'es cast', 'spa cas', 'esp cas', 'es cas',
    'espa cas', 'espa cast', 'espanol castellano'
  ],
  espanol: ['dual espanol', 'dual spanish', 'dual esp', 'dual spa', 'dual espa', 'espa ing', 'espa eng', 'ing espa', 'eng espa', 'spn', 'espa'],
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
for (const [id, aliases] of Object.entries(FEMININE_NAMES)) {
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
const VOSE_SUBTITLE_GAP_RE = new RegExp(`^${SUBTITLE_LANGUAGE_LIST}$`, 'iu');
const AUDIO_MARKER = '(?:audio|dub|dubbed|dublado|doblado|doblaje|dublaj|idioma|language|langue|lingua|sprak)';
// `\\b` sólo considera ASCII como palabra. Estos bordes Unicode evitan que
// «Русский subtitles», «中文 subtitles» o «日本語 subtitles» se clasifiquen como audio.
const UNICODE_WORD_START = '(?<![\\p{L}\\p{N}_])';
const UNICODE_WORD_END = '(?![\\p{L}\\p{N}_])';
STRIP_SUBTITLE_BEFORE_RE = new RegExp(`${UNICODE_WORD_START}${SUBTITLE_LANGUAGE_LIST}\\s+\\b${SUBTITLE_MARKER}\\b`, 'gu');
// Si una lista termina en «audio», esa última pista es audio, no subtítulo;
// el regex puede retroceder y dejar esa pista fuera de la eliminación.
STRIP_SUBTITLE_AFTER_RE = new RegExp(`\\b${SUBTITLE_MARKER}\\b(?:\\s+(?:in|en|language))?\\s+${SUBTITLE_LANGUAGE_LIST}${UNICODE_WORD_END}(?!\\s+${AUDIO_MARKER}\\b)`, 'gu');
// «Inglés Sub Español» y «Latino Subs Eng» van en el orden del español: el audio
// delante y el subtítulo detrás. En «Spanish subs English audio» es al revés.
const ROMANCE_TERM = '(?:latino|lat|latam|castellano|cast|cas|castilian|castiliano|castizo|espanol|esp|spa|espa|ingles|ing|frances|aleman|italiano|portugues|japones|coreano|chino|ruso)';
const ROMANCE_SUBTITLE_RE = new RegExp(`(?:(${UNICODE_WORD_START}${SUBTITLE_LANGUAGE_TERM})\\s+(?:sub|subtitulos?|subtitulad[oa])|(${UNICODE_WORD_START}${ROMANCE_TERM})\\s+(?:subs|subtitles))(?:\\s+(?:in|en))?\\s+${SUBTITLE_LANGUAGE_LIST}${UNICODE_WORD_END}(?!\\s+${AUDIO_MARKER}\\b)`, 'gu');
// «Ita Eng SubS SPA»: con dos o más idiomas delante, esos son el audio y el de
// detrás, los subtítulos. Con uno solo («Eng Subs Spa») no se puede saber.
const LISTED_AUDIO_SUBTITLE_RE = new RegExp(`(${UNICODE_WORD_START}${SUBTITLE_LANGUAGE_TERM}(?:\\s+${SUBTITLE_LANGUAGE_TERM})+)\\s+(?:subs?|subtitles)\\s+${SUBTITLE_LANGUAGE_LIST}${UNICODE_WORD_END}(?!\\s+${AUDIO_MARKER}\\b)`, 'gu');
const SUBTITLE_KIND_RE = new RegExp(`\\b(${SUBTITLE_MARKER})\\s+(?:forzad[oa]s?|forced|completos?|full)\\b`, 'g');

const esReparto = (tokens, i) => tokens[i] === 'cast' && (
  CAST_BEFORE.has(tokens[i - 1])
  || CAST_AFTER.has(tokens[i + 1])
  || (tokens[i - 2] === 'all' && tokens[i - 1] === 'star')
  || (tokens[i - 1] === 'cast' && tokens[i + 1] === 'crew')
);

/**
 * Códigos ISO de dos letras que también son palabras corrientes: «el» es griego
 * para la ISO, «no» es noruego, «de» alemán, «it» italiano, «he» hebreo, «da»
 * danés, «es» español. En el texto suelto de un release casi nunca son la pista:
 * son el artículo, la preposición o el pronombre del título. Sólo se descartan
 * ahí: entre corchetes o etiquetas («[DE]», «[IT]») siguen valiendo como código.
 */
const BARE_CODE_WORDS = new Set([
  'el', 'la', 'le', 'les', 'lo', 'los', 'las', 'un', 'una', 'unos', 'unas',
  'de', 'del', 'al', 'a', 'y', 'o', 'u', 'e', 'en', 'con', 'sin', 'por', 'para',
  'que', 'no', 'si', 'su', 'sus', 'se', 'es', 'son', 'mi', 'mis', 'tu', 'tus',
  'te', 'me', 'nos', 'os', 'ha', 'he', 'has', 'han', 'da', 'it',
  'the', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'by', 'is', 'as',
  'am', 'be', 'do', 'my', 'we', 'us', 'if', 'so', 'up', 'ok', 'all', 'one',
  'his', 'her', 'him', 'you', 'are', 'was', 'not', 'for', 'with', 'from'
]);
// «sin audio DE» no dice que el alemán esté: dice que no está.
const NEGACION_WORDS = new Set(['no', 'sin', 'not', 'without', 'ni', 'excepto', 'salvo']);

function scanText(value, { names = false, codes = false, soloPalabras = false } = {}) {
  if (!value) return 0;
  const tokens = value.split(' ');
  let flags = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    // «El Protegido … Dual Audio» no está en griego porque su título empiece por
    // «El»: el código suelto sólo cuenta si no es una palabra corriente. Se
    // conserva «EN audio» o «[DE]», y se ignora «sin audio DE».
    if (soloPalabras && BARE_CODE_WORDS.has(token) && CODE_TOKEN_MAP.has(token)) {
      const juntoAAudio = (i > 0 && AUDIO_CONTEXT_RE.test(tokens[i - 1]))
        || AUDIO_CONTEXT_RE.test(tokens[i + 1] || '');
      const negado = NEGACION_WORDS.has(token)
        || tokens.slice(Math.max(0, i - 2), i).some(previo => NEGACION_WORDS.has(previo));
      if (!juntoAAudio || negado) continue;
    }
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
    // «(Full-Cast Edition)» es el reparto de un audiolibro, no el castellano.
    if (codes && !esReparto(tokens, i)) {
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

// ── Cómo escriben los releases lo que no es una palabra completa ────────────

// Banderas: las de las etiquetas del addon y las de más países hispanohablantes.
const FLAG_WORDS = new Map([
  ...Object.entries(LANGUAGE_BADGES).map(([id, label]) => [label.match(/^\p{RI}{2}/u)?.[0], (LANGUAGE_NAMES[id] || [])[0]]),
  ...['🇦🇷', '🇨🇴', '🇨🇱', '🇵🇪', '🇻🇪'].map(flag => [flag, 'latino']), ['🇪🇸', 'castellano'], ['🇺🇸', 'english'], ['🇬🇧', 'english'], ['🇧🇷', 'brazilian']
].filter(([flag, word]) => flag && word));
const FLAG_RE = /\p{RI}{2}/gu;
const HTML_ACCENT_RE = /&([a-z])(?:acute|grave|circ|tilde|uml|cedil);/gi;
const VOS_RE = /(?<![\p{L}\p{N}])V[._ -]?O[._ -]?S(?![._ -]?E(?![\p{L}\p{N}])|[\p{L}\p{N}])/gu;

/** Deja en palabras lo que el resto del detector no ve: banderas, entidades HTML, «Latino5.1»… */
function expandNotation(raw) {
  return raw
    .replace(HTML_ACCENT_RE, '$1')
    // UTF-8 leído como Latin-1: «EspaÃ±ol», «InglÃ©s».
    .replace(/Ã[±‘\u0091]/g, 'n').replace(/ã[‘±]/g, 'n').replace(/Ã©/g, 'e')
    .replace(FLAG_RE, flag => ` ${FLAG_WORDS.get(flag) || ''} `)
    .replace(/(\p{L}{3,})(?=[1257]\.[01](?!\d))/gu, '$1 ')
    .replace(/(?<![\p{L}\p{N}])([1257])\.([01])(?![\p{N}])/gu, ' ch$1x$2 ')
    // Solo en mayúsculas: «vos» es también una palabra.
    .replace(VOS_RE, 'VOSE');
}

const YEAR_TOKEN_RE = /^(?:19|20)\d{2}$/;
const EPISODE_TOKEN_RE = /^(?:[st]\d{1,2}(?:e\d{1,4})*|\d{1,2}x\d{2,4})$/;
const TECH_TOKEN_RE = /^(?:\d{3,4}[pi]|4k|uhd|f?hd|hdr\d*\+?|dovi|10bit|8bit|10b|8b|h26[45]|av1|divx|web|webdl|web-?rip|bluray|blu-ray|bdrip|brrip|bdremux|remux|dvdrip|dvd|hdtv|microhd|multi|proper|repack|ch[1257]x[01]|ddp\+?\d*|dd\+?\d*|ac3|eac3|aac\d*|dts|truehd|atmos|flac|opus|amzn|dsnp|atvp|hmax|hulu|pmtp|pcok|nf|mkv|mp4|avi|m2ts|bd|rip)$/;
// Abreviaturas que en un título son otra cosa; detrás de los datos técnicos, no.
const RELEASE_CODES = { lat: 'latino', latin: 'latino', latam: 'latino', mx: 'latino', neutro: 'latino', hispano: 'latino', cast: 'castellano', castizo: 'castellano', iberico: 'castellano', peninsular: 'castellano', ing: 'ingles' };
// Estas, además, solo junto a otro idioma: «ES-EN», «Lat-Cas-Ing».
const LISTED_CODES = {
  cas: 'castellano', es: 'espanol', esp: 'espanol', spa: 'espanol', espa: 'espanol', en: 'ingles', eng: 'ingles', fr: 'frances', it: 'italiano', de: 'aleman', pt: 'portugues', ja: 'japones', ko: 'coreano'
};
const CAST_BEFORE = new Set(['full', 'original', 'the', 'all', 'star', 'ensemble', 'entire', 'featuring', 'supporting', 'voice', 'main', 'with']);
const CAST_AFTER = new Set(['away', 'commentary', 'commentaries', 'crew', 'interview', 'interviews', 'reunion', 'intro', 'and']);
const GLUED = {
  dual: '', latino: 'latino', latina: 'latino', latam: 'latino', latin: 'latino', neutro: 'latino', hispano: 'latino',
  latinoamericano: 'latino', latinoamerica: 'latino',
  castellano: 'castellano', castilian: 'castellano', castiliano: 'castellano', castizo: 'castellano', cast: 'castellano', cas: 'castellano',
  espanol: 'espanol', espana: 'espanol', espa: 'espanol', esp: 'espanol', spa: 'espanol', spn: 'espanol', es: 'espanol',
  lat: 'latino', ingles: 'ingles', ing: 'ingles', eng: 'ingles', jap: 'japones', fra: 'frances', ita: 'italiano'
};
const GLUED_PART = Object.keys(GLUED).sort((a, b) => b.length - a.length).join('|');
const GLUED_RE = new RegExp(`^(?:${GLUED_PART}){2,}$`);
const GLUED_PART_RE = new RegExp(GLUED_PART, 'g');

/**
 * Abreviaturas de la parte técnica del nombre. `titleRemoved` indica que el título
 * ya no está en el texto; si no, se empieza detrás del año o de la resolución.
 */
function scanReleaseCodes(value, titleRemoved, titleKnown = false) {
  const tokens = value.split(' ').filter(token => token !== 'and');
  const tech = tokens.findIndex(token => TECH_TOKEN_RE.test(token));
  const episode = tokens.findIndex(token => EPISODE_TOKEN_RE.test(token));
  const year = tokens.findIndex((token, i) => i > 0 && YEAR_TOKEN_RE.test(token));
  // Detrás del episodio puede ir su título; si no hay datos técnicos, empieza tras el episodio.
  const marks = (episode >= 0 ? (tech >= 0 ? [tech] : [episode + 1]) : [tech, year]).filter(i => i >= 0);
  const start = episode < 0 && titleRemoved ? 0 : marks.length ? Math.min(...marks) : tokens.length;
  const isLanguage = token => token && (NAME_TOKEN_MAP.has(token) || RELEASE_CODES[token] || LISTED_CODES[token]);
  let flags = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === 'lat' && episode >= 0 && i > episode) flags |= LANGUAGE_BIT.latino;
    if ((token === 'cast' || token === 'cas' || token === 'lat') && episode >= 0 && i === episode + 1 && !esReparto(tokens, i)) {
      flags |= LANGUAGE_BIT[RELEASE_CODES[token] || 'castellano'];
    }
    // «Cas», «Cast», «Lat» a secas tras año/episodio/datos técnicos (p. ej. «Peli.1080p.Cas.mkv», «Peli.Cast.1080p.mkv», «Peli.Lat.1080p.mkv»).
    if ((token === 'cas' || token === 'cast' || token === 'lat') && !esReparto(tokens, i)) {
      const nextIsSub = Boolean(tokens[i + 1] && /^(?:sub|subs|subtitles?|subtitulos?|subtitulad[oa]|subbed|vose)$/.test(tokens[i + 1]));
      if (!nextIsSub) {
        const trasMarca = (tech >= 0 && i > tech) || (year >= 0 && i > year) || (episode >= 0 && i > episode) || titleRemoved || titleKnown;
        const juntoATecnico = tech >= 0 && ((tokens[i + 1] && TECH_TOKEN_RE.test(tokens[i + 1])) || (tokens[i - 1] && TECH_TOKEN_RE.test(tokens[i - 1])));
        if (trasMarca || juntoATecnico) flags |= LANGUAGE_BIT[RELEASE_CODES[token] || 'castellano'];
      }
    }
    if (i < start) {
      // Códigos pegados con «dual» o dos idiomas completos («DualLat», «DualCast», «CastIng»), incluso al principio.
      if (token !== 'casting' && token !== 'casing' && GLUED_RE.test(token)) {
        const parts = token.match(GLUED_PART_RE) || [];
        const hasDual = parts.includes('dual');
        const matchedLangs = parts.map(p => GLUED[p]).filter(Boolean);
        if (hasDual ? matchedLangs.length >= 1 : matchedLangs.length >= 2) {
          for (const part of matchedLangs) flags |= LANGUAGE_BIT[part];
        }
      }
      continue;
    }
    if (RELEASE_CODES[token]) {
      if (esReparto(tokens, i)) continue;
      flags |= LANGUAGE_BIT[RELEASE_CODES[token]];
    } else if (LISTED_CODES[token]) {
      // «es de noche» también son dos códigos: hace falta estar tras la resolución.
      if (tech >= 0 && i > tech && (isLanguage(tokens[i - 1]) || isLanguage(tokens[i + 1]))) flags |= LANGUAGE_BIT[LISTED_CODES[token]];
    } else if (token !== 'casting' && token !== 'casing' && GLUED_RE.test(token)) {
      const parts = token.match(GLUED_PART_RE) || [];
      const matchedLangs = parts.map(p => GLUED[p]).filter(Boolean);
      if (matchedLangs.length >= 1) {
        for (const part of matchedLangs) flags |= LANGUAGE_BIT[part];
      }
    }
  }
  return flags;
}

const RUN_WORD_RE = new RegExp(`^(?:${AUDIO_MARKER}|${SUBTITLE_MARKER}|vose|dual|multi|and|y|in|en|version|of|de)$`);
const LANGUAGE_TOKENS = new Set(subtitleAliases.flatMap(alias => alias.split(' ')));

/**
 * Quita el título cuando no se sabe cuál es: «The Italian Job 2003» no está en
 * italiano. Lo que va pegado al año o a la resolución («Peli Latino 2023») sí es
 * una etiqueta.
 */
function dropUnknownTitle(value) {
  const tokens = value.split(' ');
  const end = tokens.findIndex((token, i) => i > 0 && (YEAR_TOKEN_RE.test(token) || EPISODE_TOKEN_RE.test(token) || TECH_TOKEN_RE.test(token)));
  if (end < 0) return value;
  let from = end;
  while (from > 0 && (LANGUAGE_TOKENS.has(tokens[from - 1]) || RUN_WORD_RE.test(tokens[from - 1]))) from -= 1;
  if (tokens.slice(0, from).some(token => AUDIO_CONTEXT_RE.test(token) || HAS_SUBTITLE_MARKER_RE.test(token))) return value;
  return tokens.slice(from).join(' ');
}

// Con artículo es parte de un título, también del de un episodio: «The Spanish
// Princess», «Un italiano en Noruega». `es-la` es el código, no el artículo.
const ARTICLE_LANGUAGE_RE = new RegExp(`${UNICODE_WORD_START}(?<!(?:es|esp|spa|espanol|spanish)\\s+)(?:the|an?|el|la|los|las|una?|le|il|der|die|das)\\s+(?:${[...NAME_TOKEN_MAP.keys()].filter(name => name.length > 3).join('|')})${UNICODE_WORD_END}(?!\\s+${AUDIO_MARKER}\\b)`, 'gu');
const NEGATED_LANGUAGE_RE = new RegExp(`${UNICODE_WORD_START}(?:no|sin)\\s+(?:(?:audio|doblaje|doblado)\\s+)?(?:dual\\s+)?(?:lat(?:ino|am|in)?|cast(?:ellano|iliano|izo)?|cas|espanol|spanish|esp|spa)${UNICODE_WORD_END}`, 'gu');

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
        pattern: new RegExp(`${UNICODE_WORD_START}${normalizedTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}${UNICODE_WORD_END}`, 'gu')
      }
    : null;
  if (TITLE_REGEX_CACHE.size >= MAX_TITLE_REGEX_CACHE) {
    TITLE_REGEX_CACHE.delete(TITLE_REGEX_CACHE.keys().next().value);
  }
  TITLE_REGEX_CACHE.set(rawTitle, entry);
  return entry;
}

// «Cast.Eng.Sub», «Lat.Eng.Sub» o «Cas.Sub.Eng»: subtítulo tras audio español y su idioma.
const TRAILING_SUB_AFTER_AUDIO_RE = new RegExp(`(${UNICODE_WORD_START}(?:latino|lat|latam|castellano|cast|cas|castilian|castiliano|castizo|espanol|esp|spa|dual\\s+(?:latino|lat|castellano|cast|cas|espanol)))\\s+(?:${SUBTITLE_LANGUAGE_LIST})\\s+(?:sub|subs|subtitles?)(?:\\s+(?:${TECH_TOKEN_RE.source.slice(3, -3)}|x26[45]|h26[45]|hevc|aac|ac3|dts|ddp\\d*|dd\\d*|[1257]\\.[01]))*$`, 'iu');
const CODE_SUB_PAIR_RE = new RegExp(`${UNICODE_WORD_START}(?:lat|cast|cas|esp|spa)\\s+(?:${SUBTITLE_LANGUAGE_LIST})\\s+(?:sub|subs|subtitles?)${UNICODE_WORD_END}`, 'giu');

function stripSubtitleLanguages(value) {
  if (!value || !HAS_SUBTITLE_MARKER_RE.test(value)) return value;
  return value
    .replace(SUBTITLE_KIND_RE, '$1')
    .replace(LISTED_AUDIO_SUBTITLE_RE, '$1 ')
    .replace(ROMANCE_SUBTITLE_RE, (_match, first, second) => `${first || second} `)
    .replace(TRAILING_SUB_AFTER_AUDIO_RE, '$1')
    .replace(CODE_SUB_PAIR_RE, ' ')
    .replace(STRIP_SUBTITLE_BEFORE_RE, ' ')
    .replace(STRIP_SUBTITLE_AFTER_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const VOSE_TEST_RE = new RegExp(`\\b${VOSE_MARKER}\\b`, 'i');
const VOSE_BEFORE_RE = new RegExp(`${UNICODE_WORD_START}(${SUBTITLE_LANGUAGE_LIST})\\s+(${VOSE_MARKER})\\b`, 'giu');
const VOSE_AFTER_RE = new RegExp(`\\b(${VOSE_MARKER})\\s+(${SUBTITLE_LANGUAGE_LIST})${UNICODE_WORD_END}(?!\\s+${AUDIO_MARKER}\\b)`, 'giu');
const AUDIO_BEFORE_RE = new RegExp(`\\b${AUDIO_MARKER}\\s+$`, 'i');
const AUDIO_AFTER_RE = new RegExp(`^\\s+${AUDIO_MARKER}\\b`, 'i');
const DUAL_SPANISH_BEFORE_RE = /\bdual\s+(?:lat(?:ino|am|in)?|cast(?:ellano|ilian|iliano)?|cas|espanol|spanish|esp|spa|es)\s*$/i;

// Retira únicamente el idioma adyacente a VOSE. A diferencia de una lista de
// subtítulos, no absorbe idiomas posteriores que puedan declarar otro audio,
// ni borra un «Dual-Lat» / «Dual-Cast» explícito delante de VOSE.
function stripVoseSubtitleLanguages(value) {
  if (!value || !VOSE_TEST_RE.test(value)) return value;
  return value
    .replace(VOSE_BEFORE_RE, (match, language, marker, offset, whole) => {
      const before = whole.slice(0, offset);
      const after = whole.slice(offset + match.length);
      return AUDIO_BEFORE_RE.test(before) || /\baudio\s+$/i.test(language) || AUDIO_AFTER_RE.test(after) || DUAL_SPANISH_BEFORE_RE.test(before) ? match : ` ${marker}`;
    })
    .replace(VOSE_AFTER_RE, (match, marker, language, offset, whole) => {
      const before = whole.slice(0, offset);
      const after = whole.slice(offset + match.length);
      return AUDIO_BEFORE_RE.test(before) || AUDIO_AFTER_RE.test(after) ? match : marker;
    });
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
      // VOSE puede preceder a varios idiomas, también cuando unos van entre
      // corchetes: «VOSE Latino [English]». Una marca de audio explícita tiene
      // prioridad y conserva esa pista como audio.
      const isVose = VOSE_TEST_RE.test(value.slice(marker.index, marker.end));
      const adjacentAudio = AUDIO_BEFORE_RE.test(value.slice(0, start)) || AUDIO_AFTER_RE.test(value.slice(end));
      if (isVose && !adjacentAudio && VOSE_SUBTITLE_GAP_RE.test(normalize(between))) return true;
      // «subs in [EN]» aplica hacia delante; «[EN] subs [FR]» no debe
      // convertir también a FR en subtítulo.
      if ((followsIn || !hasPreviousBracket) && onlyBracketsAndConnectors(between)) return true;
    }
  }
  return false;
}

// «[De Gaulle Résistance]» es un título: «De» delante de un nombre propio no es el
// código del alemán. «[DE]» y «[Es English]» sí lo son.
const PARTICLE_RE = /(?<![\p{L}\p{N}])(?!\p{Lu}{2})\p{L}\p{Ll}\s+(?=(\p{Lu}\p{Ll}{3,}))/gu;
const dropParticles = value => value.replace(PARTICLE_RE, (match, next) => (LANGUAGE_TOKENS.has(normalize(next)) ? match : ''));

// Un bloque «[720p Ita Eng SubS SPA]» habla de los subtítulos, pero también del audio.
const LISTED_AUDIO_IN_BLOCK_RE = new RegExp(LISTED_AUDIO_SUBTITLE_RE.source, 'u');

// Detecta etiquetas habituales sin confundir el idioma de subtítulos con el del audio.
function detectLanguages(name, mediaTitle = '') {
  if (!name) return ['unknown'];
  const raw = expandNotation(String(name));
  if (!raw.trim()) return ['unknown'];

  // Un bloque dedicado a subtítulos no aporta pistas de audio, incluso si
  // enumera varios códigos separados por comas o barras.
  const withoutSubtitleBlocks = raw.includes('[') || raw.includes('(') || raw.includes('{')
    ? raw.replace(BRACKET_BLOCK_RE, (block, a, b, c) => {
        const contents = a ?? b ?? c;
        return SUBTITLE_IN_BLOCK_RE.test(contents) && !AUDIO_IN_BLOCK_RE.test(contents) && !LISTED_AUDIO_IN_BLOCK_RE.test(normalize(contents)) ? ' ' : block;
      })
    : raw;

  const normalizedRaw = withoutSubtitleBlocks
    .replace(TAMIL_SCRIPT_RE, ' Tamil ')
    .replace(HINDI_SCRIPT_RE, ' Hindi ');

  let text = normalize(normalizedRaw.replace(SLASH_AMP_RE, ' and '));
  const titleInfo = getTitlePattern(mediaTitle);
  const titleKnown = Boolean(titleInfo && text.search(titleInfo.pattern) >= 0);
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
      const tag = normalize(dropParticles(contents).replace(SLASH_AMP_RE, ' and '));
      const hasAudio = AUDIO_IN_BLOCK_RE.test(contents);
      const subtitleOutside = externalMarkers.length > 0 && !hasAudio
        && bracketHasExternalSubtitle(normalizedRaw, match, externalMarkers);
      if (tag && !(titleInfo && titleInfo.paddedTitle.includes(` ${tag} `)) && !subtitleOutside) {
        bracketParts.push(tag);
      }
    }
    bracketText = bracketParts.join(' ');
  }

  text = text.replace(NEGATED_LANGUAGE_RE, ' ').replace(ARTICLE_LANGUAGE_RE, ' ').replace(/\s+/g, ' ').trim();
  text = stripVoseSubtitleLanguages(text);
  freeText = stripVoseSubtitleLanguages(freeText).replace(NEGATED_LANGUAGE_RE, ' ').replace(ARTICLE_LANGUAGE_RE, ' ').replace(/\s+/g, ' ').trim();
  bracketText = stripVoseSubtitleLanguages(bracketText).replace(NEGATED_LANGUAGE_RE, ' ').replace(/\s+/g, ' ').trim();
  text = stripSubtitleLanguages(text);
  freeText = stripSubtitleLanguages(freeText);
  if (!text && !bracketText && !freeText) return ['unknown'];
  const tags = stripSubtitleLanguages(bracketText);

  // Los nombres completos se leen del release completo; los códigos ambiguos
  // sólo del texto fuera de etiquetas o de las etiquetas propiamente dichas.
  // `text` conserva las frases partidas por un paréntesis: «Portuguese (Brazil)».
  let flags = scanText(titleKnown ? text : dropUnknownTitle(text), { names: true });
  flags |= scanReleaseCodes(freeText, titleKnown, titleKnown);
  flags |= scanText(freeText, { codes: AUDIO_CONTEXT_RE.test(freeText), soloPalabras: true });
  flags |= scanText(tags, { names: true, codes: true });
  // «Dublado» solo lo dicen los releases brasileños.
  if (!flags && /\bdublado\b/.test(text)) flags = LANGUAGE_BIT['portugues-br'];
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
