// Tabla única de códigos de audio → etiquetas que `languagesOf()` reconoce.
// Antes estaba duplicada en seis adaptadores y ya divergía (p. ej. `pt-br`,
// alias ISO-3 o variantes regionales presentes en unos y ausentes en otros).
export const AUDIO_LANGUAGE_LABELS = Object.freeze({
  es: 'Spanish', spa: 'Spanish', esp: 'Spanish', spn: 'Spanish', espa: 'Spanish',
  'es-419': 'Latin Spanish', es419: 'Latin Spanish', 'es-la': 'Latin Spanish', esla: 'Latin Spanish', 'es-mx': 'Latin Spanish', esmx: 'Latin Spanish',
  'es-lat': 'Latin Spanish', eslat: 'Latin Spanish', 'es-latam': 'Latin Spanish', eslatam: 'Latin Spanish',
  'spa-lat': 'Latin Spanish', spalat: 'Latin Spanish', 'spa-la': 'Latin Spanish', spala: 'Latin Spanish', 'spa-mx': 'Latin Spanish', spamx: 'Latin Spanish',
  'esp-lat': 'Latin Spanish', esplat: 'Latin Spanish', 'esp-la': 'Latin Spanish', espla: 'Latin Spanish', 'esp-mx': 'Latin Spanish', espmx: 'Latin Spanish',
  'esp-latam': 'Latin Spanish', esplatam: 'Latin Spanish', 'espa-lat': 'Latin Spanish', espalat: 'Latin Spanish',
  'espa-la': 'Latin Spanish', espala: 'Latin Spanish', 'espa-mx': 'Latin Spanish', espamx: 'Latin Spanish', 'espa-latam': 'Latin Spanish',
  spl: 'Latin Spanish', snl: 'Latin Spanish',
  'es-ar': 'Latin Spanish', esar: 'Latin Spanish', 'es-co': 'Latin Spanish', esco: 'Latin Spanish',
  'es-cl': 'Latin Spanish', escl: 'Latin Spanish', 'es-pe': 'Latin Spanish', espe: 'Latin Spanish',
  'es-ve': 'Latin Spanish', esve: 'Latin Spanish', 'es-uy': 'Latin Spanish', esuy: 'Latin Spanish',
  'es-ec': 'Latin Spanish', esec: 'Latin Spanish', 'es-cr': 'Latin Spanish', escr: 'Latin Spanish',
  'es-do': 'Latin Spanish', esdo: 'Latin Spanish', 'es-pr': 'Latin Spanish', espr: 'Latin Spanish',
  'es-bo': 'Latin Spanish', esbo: 'Latin Spanish', 'es-py': 'Latin Spanish', espy: 'Latin Spanish',
  'es-gt': 'Latin Spanish', esgt: 'Latin Spanish', 'es-hn': 'Latin Spanish', eshn: 'Latin Spanish',
  'es-sv': 'Latin Spanish', essv: 'Latin Spanish', 'es-ni': 'Latin Spanish', esni: 'Latin Spanish',
  'es-cu': 'Latin Spanish', escu: 'Latin Spanish',
  'es-es': 'Castilian Spanish', eses: 'Castilian Spanish',
  'es-cas': 'Castilian Spanish', escas: 'Castilian Spanish', 'es-cast': 'Castilian Spanish', escast: 'Castilian Spanish',
  'spa-es': 'Castilian Spanish', spaes: 'Castilian Spanish', 'esp-es': 'Castilian Spanish', espes: 'Castilian Spanish',
  'spa-cas': 'Castilian Spanish', spacas: 'Castilian Spanish', 'spa-cast': 'Castilian Spanish', spacast: 'Castilian Spanish',
  'esp-cas': 'Castilian Spanish', espcas: 'Castilian Spanish', 'esp-cast': 'Castilian Spanish', espcast: 'Castilian Spanish',
  'espa-es': 'Castilian Spanish', espaes: 'Castilian Spanish', 'espa-cas': 'Castilian Spanish', espacas: 'Castilian Spanish',
  'espa-cast': 'Castilian Spanish', espacast: 'Castilian Spanish', sca: 'Castilian Spanish',
  en: 'English', eng: 'English', enm: 'English', 'en-us': 'English', 'en-gb': 'English',
  pt: 'Portuguese', por: 'Portuguese', 'pt-pt': 'Portuguese', ptpt: 'Portuguese',
  'pt-br': 'Brazilian Portuguese', ptbr: 'Brazilian Portuguese',
  fr: 'French', fra: 'French', fre: 'French', 'fr-fr': 'French', frfr: 'French',
  de: 'German', deu: 'German', ger: 'German', 'de-de': 'German', dede: 'German',
  it: 'Italian', ita: 'Italian', 'it-it': 'Italian', itit: 'Italian',
  ja: 'Japanese', jpn: 'Japanese', jp: 'Japanese',
  ko: 'Korean', kor: 'Korean', kr: 'Korean', 'ko-kr': 'Korean',
  ru: 'Russian', rus: 'Russian', 'ru-ru': 'Russian',
  uk: 'Ukrainian', ukr: 'Ukrainian',
  zh: 'Chinese', zho: 'Chinese', chi: 'Chinese', cn: 'Chinese', yue: 'Chinese',
  'zh-cn': 'Chinese', 'zh-tw': 'Chinese', 'zh-hans': 'Chinese', 'zh-hant': 'Chinese', zhhans: 'Chinese', zhhant: 'Chinese',
  tr: 'Turkish', tur: 'Turkish',
  ar: 'Arabic', ara: 'Arabic', arb: 'Arabic', 'ar-sa': 'Arabic',
  pl: 'Polish', pol: 'Polish',
  hi: 'Hindi', hin: 'Hindi', 'hi-in': 'Hindi',
  ta: 'Tamil', tam: 'Tamil', 'ta-in': 'Tamil',
  cs: 'Czech', ces: 'Czech', cze: 'Czech',
  da: 'Danish', dan: 'Danish',
  nl: 'Dutch', nld: 'Dutch', dut: 'Dutch',
  fi: 'Finnish', fin: 'Finnish',
  el: 'Greek', ell: 'Greek', gre: 'Greek',
  he: 'Hebrew', heb: 'Hebrew',
  hu: 'Hungarian', hun: 'Hungarian',
  no: 'Norwegian', nor: 'Norwegian', nb: 'Norwegian', nob: 'Norwegian',
  ro: 'Romanian', ron: 'Romanian', rum: 'Romanian',
  sv: 'Swedish', swe: 'Swedish',
  th: 'Thai', tha: 'Thai'
});

// nekoBT/AnimeTosho ya mostraban estas variantes en español; se conserva su
// presentación sin mantener otra tabla de códigos independiente.
export const LOCAL_AUDIO_LABELS = Object.freeze({
  'Latin Spanish': 'Latino',
  'Castilian Spanish': 'Castellano',
  Spanish: 'Español',
  'Brazilian Portuguese': 'PT-BR'
});

const LANGUAGE_NAME_ALIASES = Object.freeze({
  latino: 'Latin Spanish', latina: 'Latin Spanish', latam: 'Latin Spanish', 'latino americano': 'Latin Spanish',
  'latino american': 'Latin Spanish', 'latino neutro': 'Latin Spanish', 'latinoamerica': 'Latin Spanish', 'latinoamérica': 'Latin Spanish',
  'latin american': 'Latin Spanish', 'latin america': 'Latin Spanish', 'latin spanish': 'Latin Spanish', 'latin american spanish': 'Latin Spanish',
  'latin spanish audio': 'Latin Spanish', 'spanish latin': 'Latin Spanish', 'spanish latam': 'Latin Spanish', 'spanish neutro': 'Latin Spanish',
  'spanish (latin america)': 'Latin Spanish', 'spanish (latino)': 'Latin Spanish', 'spanish (mexico)': 'Latin Spanish', 'spanish (latin)': 'Latin Spanish',
  'spanish (neutro)': 'Latin Spanish', 'español latino': 'Latin Spanish', 'espanol latino': 'Latin Spanish',
  'español latinoamérica': 'Latin Spanish', 'espanol latinoamerica': 'Latin Spanish', 'español de latinoamérica': 'Latin Spanish',
  'espanol de latinoamerica': 'Latin Spanish', 'español neutro': 'Latin Spanish', 'espanol neutro': 'Latin Spanish',
  'español de méxico': 'Latin Spanish', 'espanol de mexico': 'Latin Spanish', 'español méxico': 'Latin Spanish', 'espanol mexico': 'Latin Spanish',
  'spanish mexico': 'Latin Spanish', 'mexican spanish': 'Latin Spanish', 'hispanoamericano': 'Latin Spanish', 'hispanoamerica': 'Latin Spanish',
  'doblaje mexicano': 'Latin Spanish', 'audio latino': 'Latin Spanish', 'doblaje latino': 'Latin Spanish', 'doblado latino': 'Latin Spanish',
  'dual lat': 'Latin Spanish', 'dual latino': 'Latin Spanish', 'dual latam': 'Latin Spanish', 'dual latin': 'Latin Spanish',
  'dual-la': 'Latin Spanish', 'dual-mx': 'Latin Spanish', 'dual-419': 'Latin Spanish', 'dual-neutro': 'Latin Spanish',
  'dual-lat': 'Latin Spanish', 'dual-latino': 'Latin Spanish', 'dual-latam': 'Latin Spanish', 'dual-latin': 'Latin Spanish',
  'spanish latin america': 'Latin Spanish', 'español latina': 'Latin Spanish', 'espanol latina': 'Latin Spanish', 'español latam': 'Latin Spanish', 'espanol latam': 'Latin Spanish',
  castellano: 'Castilian Spanish', cast: 'Castilian Spanish', castiliano: 'Castilian Spanish', castizo: 'Castilian Spanish',
  'castilian spanish': 'Castilian Spanish', 'castizo spanish': 'Castilian Spanish', 'spanish castizo': 'Castilian Spanish',
  'iberian spanish': 'Castilian Spanish', 'iberico': 'Castilian Spanish', 'ibérico': 'Castilian Spanish',
  'peninsular': 'Castilian Spanish', 'español ibérico': 'Castilian Spanish', 'espanol iberico': 'Castilian Spanish',
  'español peninsular': 'Castilian Spanish', 'espanol peninsular': 'Castilian Spanish', 'castellano ibérico': 'Castilian Spanish',
  'castellano iberico': 'Castilian Spanish', 'castellano peninsular': 'Castilian Spanish', 'castellano de españa': 'Castilian Spanish',
  'castellano espana': 'Castilian Spanish', 'castellano neutro': 'Castilian Spanish', 'español de españa': 'Castilian Spanish',
  'espanol de espana': 'Castilian Spanish', 'español españa': 'Castilian Spanish', 'espanol espana': 'Castilian Spanish',
  'spanish (spain)': 'Castilian Spanish', 'spanish (castilian)': 'Castilian Spanish', 'spanish (castizo)': 'Castilian Spanish',
  'spanish (europe)': 'Castilian Spanish', 'spanish (european)': 'Castilian Spanish', 'spanish (iberian)': 'Castilian Spanish',
  'european spanish': 'Castilian Spanish', 'spanish european': 'Castilian Spanish', 'iberian spanish': 'Castilian Spanish',
  'spain spanish': 'Castilian Spanish', 'espana spanish': 'Castilian Spanish', 'españa spanish': 'Castilian Spanish',
  'castellano castizo': 'Castilian Spanish', 'doblaje castellano': 'Castilian Spanish', 'doblado castellano': 'Castilian Spanish',
  'audio castellano': 'Castilian Spanish', 'dual cast': 'Castilian Spanish', 'dual cas': 'Castilian Spanish',
  'dual-cast': 'Castilian Spanish', 'dual-cas': 'Castilian Spanish', 'dual-castellano': 'Castilian Spanish',
  'dual-castilian': 'Castilian Spanish', 'dual-castizo': 'Castilian Spanish',
  'dual castellano': 'Castilian Spanish', 'dual castilian': 'Castilian Spanish', 'dual castizo': 'Castilian Spanish',
  'dual ibérico': 'Castilian Spanish', 'dual iberico': 'Castilian Spanish', 'dual peninsular': 'Castilian Spanish',
  'castellano castilla': 'Castilian Spanish', 'español castellano': 'Castilian Spanish', 'espanol castellano': 'Castilian Spanish',
  'español europeo': 'Castilian Spanish', 'espanol europeo': 'Castilian Spanish',
  'español': 'Spanish', 'espanol': 'Spanish', 'española': 'Spanish', 'espanola': 'Spanish', 'spanish': 'Spanish', 'latam': 'Latin Spanish',
  'dual español': 'Spanish', 'dual espanol': 'Spanish', 'dual spanish': 'Spanish', 'audio español': 'Spanish', 'audio espanol': 'Spanish',
  'portuguese (brazil)': 'Brazilian Portuguese', 'brazilian portuguese': 'Brazilian Portuguese', brazilian: 'Brazilian Portuguese',
  'português (brasil)': 'Brazilian Portuguese', 'portugues brasileiro': 'Brazilian Portuguese',
  'portuguese (portugal)': 'Portuguese', 'european portuguese': 'Portuguese',
  mandarin: 'Chinese', cantonese: 'Chinese', inglés: 'English', ingles: 'English',
  francés: 'French', frances: 'French', alemán: 'German', aleman: 'German',
  italiano: 'Italian', japonés: 'Japanese', japones: 'Japanese', coreano: 'Korean',
  ruso: 'Russian', 'русский': 'Russian', chino: 'Chinese', '中文': 'Chinese', '汉语': 'Chinese', '漢語': 'Chinese',
  '日本語': 'Japanese', '한국어': 'Korean',
  turco: 'Turkish', polaco: 'Polish', árabe: 'Arabic', arabe: 'Arabic', 'العربية': 'Arabic'
});
const CANONICAL_BY_NAME = new Map([...new Set(Object.values(AUDIO_LANGUAGE_LABELS))].map(label => [label.toLowerCase(), label]));

/** Acepta códigos ISO-2/ISO-3/regionales y nombres habituales de APIs (Torznab, YTS, indexadores). */
export function audioLanguageLabel(code) {
  const key = String(code || '').trim().toLowerCase().replace(/_/g, '-').replace(/\s+/g, ' ');
  if (!key) return '';
  return AUDIO_LANGUAGE_LABELS[key] || AUDIO_LANGUAGE_LABELS[key.replace(/-/g, '')] || LANGUAGE_NAME_ALIASES[key] || CANONICAL_BY_NAME.get(key) || '';
}

export function audioLanguageTags(codes, labelMap = null) {
  const labels = [];
  for (const code of Array.isArray(codes) ? codes : []) {
    const canonical = audioLanguageLabel(code);
    const label = canonical ? (labelMap?.[canonical] || canonical) : '';
    if (label && !labels.includes(label)) labels.push(label);
  }
  return labels.map(label => `[${label}]`).join(' ');
}

/** Une listas `[English] [Latino]` sin duplicados, preservando orden y formato. */
export function mergeLanguageTags(...values) {
  const tags = [];
  const seen = new Set();
  for (const value of values) {
    for (const [, label] of String(value || '').matchAll(/\[([^\]\r\n]{1,60})\]/g)) {
      const clean = label.trim();
      // [Latin Spanish]/[Latino], [Castilian Spanish]/[Castellano] o [Spanish]/[Español] son el mismo audio.
      const key = (audioLanguageLabel(clean) || clean).toLowerCase();
      if (!clean || seen.has(key)) continue;
      seen.add(key);
      tags.push(`[${clean}]`);
    }
  }
  return tags.join(' ');
}

/** Lee códigos `[es]`, `[PT-BR]`, `[es-419]`… ya presentes en el título del release. */
export function bracketLanguageTags(name, labelMap = null) {
  const codes = [];
  for (const [, raw] of String(name || '').matchAll(/\[([a-z]{2,6}(?:-[a-z0-9]{2,6})?)\]/gi)) {
    if (audioLanguageLabel(raw)) codes.push(raw);
  }
  return audioLanguageTags(codes, labelMap);
}
