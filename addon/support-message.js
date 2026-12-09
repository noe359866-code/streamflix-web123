// El idioma habitual de una región es una aproximación, no una preferencia personal.
// En regiones con varios idiomas se usa el idioma predeterminado de CLDR; el
// selector de idioma de la página y los filtros de audio no se envían aquí.
const messages = {
  es: ['☕ Apóyanos en Ko-fi', 'Compra del VPS', 'estimado'],
  en: ['☕ Support us on Ko-fi', 'VPS purchase', 'estimated'],
  pt: ['☕ Apoie-nos no Ko-fi', 'Compra do VPS', 'estimado'],
  fr: ['☕ Soutenez-nous sur Ko-fi', 'Achat du VPS', 'estimé'],
  de: ['☕ Unterstütze uns auf Ko-fi', 'VPS-Kauf', 'geschätzt'],
  it: ['☕ Sostienici su Ko-fi', 'Acquisto del VPS', 'stimato'],
  ja: ['☕ Ko-fiで応援する', 'VPS購入', '推定'],
  ko: ['☕ Ko-fi에서 후원하기', 'VPS 구매', '예상'],
  zh: ['☕ 在 Ko-fi 支持我们', '购买 VPS', '估计'],
  ar: ['☕ ادعمنا على Ko-fi', 'شراء VPS', 'تقديري'],
  hi: ['☕ Ko-fi पर हमारा समर्थन करें', 'VPS खरीद', 'अनुमानित'],
  ru: ['☕ Поддержите нас на Ko-fi', 'Покупка VPS', 'приблизительно'],
  uk: ['☕ Підтримайте нас на Ko-fi', 'Купівля VPS', 'приблизно'],
  tr: ['☕ Ko-fi üzerinden destek ol', 'VPS satın alma', 'tahmini'],
  nl: ['☕ Steun ons op Ko-fi', 'VPS-aankoop', 'geschat'],
  pl: ['☕ Wesprzyj nas na Ko-fi', 'Zakup VPS', 'szacunkowo'],
  sv: ['☕ Stöd oss på Ko-fi', 'VPS-köp', 'uppskattat'],
  da: ['☕ Støt os på Ko-fi', 'VPS-køb', 'anslået'],
  no: ['☕ Støtt oss på Ko-fi', 'VPS-kjøp', 'anslag'],
  nb: ['☕ Støtt oss på Ko-fi', 'VPS-kjøp', 'anslag'],
  fi: ['☕ Tue meitä Ko-fissa', 'VPS-osto', 'arvio'],
  el: ['☕ Υποστηρίξτε μας στο Ko-fi', 'Αγορά VPS', 'εκτίμηση'],
  he: ['☕ תמכו בנו ב-Ko-fi', 'רכישת VPS', 'הערכה'],
  cs: ['☕ Podpořte nás na Ko-fi', 'Nákup VPS', 'odhad'],
  ro: ['☕ Susține-ne pe Ko-fi', 'Cumpărarea VPS', 'estimat'],
  hu: ['☕ Támogass minket a Ko-fin', 'VPS-vásárlás', 'becslés'],
  th: ['☕ สนับสนุนเราบน Ko-fi', 'ซื้อ VPS', 'โดยประมาณ'],
  id: ['☕ Dukung kami di Ko-fi', 'Pembelian VPS', 'perkiraan'],
  vi: ['☕ Ủng hộ chúng tôi trên Ko-fi', 'Mua VPS', 'ước tính']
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
