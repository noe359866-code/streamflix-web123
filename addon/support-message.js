// El idioma habitual de una región es una aproximación, no una preferencia personal.
// En regiones con varios idiomas se usa el idioma predeterminado de CLDR; el
// selector de idioma de la página y los filtros de audio no se envían aquí.
const messages = {
  es: ['☕ Apóyanos en Ko-fi', 'Meta VPS', 'estimado'],
  en: ['☕ Support us on Ko-fi', 'VPS goal', 'estimated'],
  pt: ['☕ Apoie-nos no Ko-fi', 'Meta do VPS', 'estimado'],
  fr: ['☕ Soutenez-nous sur Ko-fi', 'Objectif VPS', 'estimé'],
  de: ['☕ Unterstütze uns auf Ko-fi', 'VPS-Ziel', 'geschätzt'],
  it: ['☕ Sostienici su Ko-fi', 'Obiettivo VPS', 'stimato'],
  ja: ['☕ Ko-fiで応援する', 'VPS目標', '推定'],
  ko: ['☕ Ko-fi에서 후원하기', 'VPS 목표', '예상'],
  zh: ['☕ 在 Ko-fi 支持我们', 'VPS 目标', '估计'],
  ar: ['☕ ادعمنا على Ko-fi', 'هدف VPS', 'تقديري'],
  hi: ['☕ Ko-fi पर हमारा समर्थन करें', 'VPS लक्ष्य', 'अनुमानित'],
  ru: ['☕ Поддержите нас на Ko-fi', 'Цель VPS', 'приблизительно'],
  uk: ['☕ Підтримайте нас на Ko-fi', 'Мета VPS', 'приблизно'],
  tr: ['☕ Ko-fi üzerinden destek ol', 'VPS hedefi', 'tahmini'],
  nl: ['☕ Steun ons op Ko-fi', 'VPS-doel', 'geschat'],
  pl: ['☕ Wesprzyj nas na Ko-fi', 'Cel VPS', 'szacunkowo'],
  sv: ['☕ Stöd oss på Ko-fi', 'VPS-mål', 'uppskattat'],
  da: ['☕ Støt os på Ko-fi', 'VPS-mål', 'anslået'],
  no: ['☕ Støtt oss på Ko-fi', 'VPS-mål', 'anslag'],
  nb: ['☕ Støtt oss på Ko-fi', 'VPS-mål', 'anslag'],
  fi: ['☕ Tue meitä Ko-fissa', 'VPS-tavoite', 'arvio'],
  el: ['☕ Υποστηρίξτε μας στο Ko-fi', 'Στόχος VPS', 'εκτίμηση'],
  he: ['☕ תמכו בנו ב-Ko-fi', 'יעד VPS', 'הערכה'],
  cs: ['☕ Podpořte nás na Ko-fi', 'Cíl VPS', 'odhad'],
  ro: ['☕ Susține-ne pe Ko-fi', 'Obiectiv VPS', 'estimat'],
  hu: ['☕ Támogass minket a Ko-fin', 'VPS-cél', 'becslés'],
  th: ['☕ สนับสนุนเราบน Ko-fi', 'เป้าหมาย VPS', 'โดยประมาณ'],
  id: ['☕ Dukung kami di Ko-fi', 'Target VPS', 'perkiraan'],
  vi: ['☕ Ủng hộ chúng tôi trên Ko-fi', 'Mục tiêu VPS', 'ước tính']
};

export function supportLanguage(region = 'NI') {
  try {
    if (!/^[A-Z]{2}$/.test(region)) return 'en';
    const language = new Intl.Locale(`und-${region}`).maximize().language;
    return Object.hasOwn(messages, language) ? language : 'en';
  } catch { return 'en'; }
}

export function supportTitle(region, percent) {
  const language = supportLanguage(region);
  const [intro, goal, estimated] = messages[language];
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0) return intro;
  const value = new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(Math.min(percent, 100));
  return `${intro}\n${goal}: ${value}% (${estimated})`;
}
