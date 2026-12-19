// Tabla única de códigos de audio → etiquetas que `languagesOf()` reconoce.
// Antes estaba duplicada en seis adaptadores y ya divergía (p. ej. `pt-br`,
// alias ISO-3 o variantes regionales presentes en unos y ausentes en otros).
export const AUDIO_LANGUAGE_LABELS = Object.freeze({
  es: 'Spanish', spa: 'Spanish', esp: 'Spanish',
  'es-419': 'Latin Spanish', es419: 'Latin Spanish', 'es-la': 'Latin Spanish', esla: 'Latin Spanish', 'es-mx': 'Latin Spanish', esmx: 'Latin Spanish',
  'es-es': 'Castilian Spanish', eses: 'Castilian Spanish',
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
  latino: 'Latin Spanish', 'latin american spanish': 'Latin Spanish', 'spanish (latin america)': 'Latin Spanish',
  'spanish (latino)': 'Latin Spanish', 'spanish (mexico)': 'Latin Spanish', 'español latino': 'Latin Spanish', 'espanol latino': 'Latin Spanish',
  castellano: 'Castilian Spanish', castilian: 'Castilian Spanish', 'spanish (spain)': 'Castilian Spanish',
  'spanish (castilian)': 'Castilian Spanish', 'european spanish': 'Castilian Spanish', 'español': 'Spanish', 'espanol': 'Spanish',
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
  for (const [, raw] of String(name || '').matchAll(/\[([a-z]{2,3}(?:-[a-z0-9]{2,4})?)\]/gi)) {
    if (audioLanguageLabel(raw)) codes.push(raw);
  }
  return audioLanguageTags(codes, labelMap);
}
