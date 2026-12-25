// Una coincidencia explícita nunca se corrige con un número suelto del título.
// Cuatro cifras: hay series con más de mil episodios seguidos («S01E1085»).
const EXPLICIT = /\b[ST](\d{1,3})[\s._-]*[EX](\d{1,4})(?!\d)|\b(\d{1,3})x(\d{1,4})(?!\d|p\b)/gi;
const SEASON_PATTERNS = [
  /\b(\d{1,3})(?:st|nd|rd|th)\s+season\b/gi,
  /\b(\d{1,3})[ªº]?\s*temporada\b/gi,
  /\b(?:season|temporada|temp|s)[\s._-]*0*(\d{1,3})(?!\d)/gi,
  /\bt0*(\d{1,2})(?![\da-z])/gi,
  // DMHY / releases asiáticos: «第2季» o «第二季» (sin \b: entre puntuación CJK e ideograma
  // JS no hay frontera ASCII) y marcador coreano «시즌 2» / «시즌2».
  /第\s*(\d{1,3}|[零〇一二两三四五六七八九十]{1,3})\s*季/g,
  /시즌\s*0*(\d{1,3})(?!\d)/g
];

const ORDINALES = ['primera', 'segunda', 'tercera', 'cuarta', 'quinta', 'sexta', 's[eé]ptima', 'octava', 'novena', 'd[eé]cima'];
const ORDINAL_RE = new RegExp(`(?<![\\p{L}\\p{N}])(${ORDINALES.join('|')})\\s+temporada(?![\\p{L}\\p{N}])`, 'giu');

/**
 * Escribe igual lo que cada web dice a su manera: «2ª Temporada», «2da
 * temporada», «Segunda temporada» y «2nd Season» → `Temporada 2`; `T01C05` →
 * `T01E05`. Lo demás no se toca.
 */
export function normalizeSeasonWords(value) {
  return String(value || '')
    .replace(ORDINAL_RE, (_, palabra) => `Temporada ${ORDINALES.findIndex(patron => new RegExp(`^${patron}$`, 'i').test(palabra)) + 1}`)
    .replace(/(?<![\p{L}\p{N}])(\d{1,2})[\s._]*(?:ª|º|°|a|ra|da|ta|ma|va|na|er|do|st|nd|rd|th)[\s._]+(?:temporada|season)(?![\p{L}\p{N}])/giu, 'Temporada $1')
    .replace(/(?<![\p{L}\p{N}])(t\d{1,2})[\s._-]*c(\d{1,3})(?![\p{L}\p{N}])/giu, '$1E$2');
}

const CJK_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** Solo se evalúa dentro de marcadores explícitos «第X季» / «第X集»: nunca sobre el título suelto. */
function cjkOrdinal(token) {
  const raw = String(token || '');
  if (/^\d{1,3}$/.test(raw)) return Number(raw);
  if (!raw || raw.length > 3) return NaN;
  const ten = raw.indexOf('十');
  if (ten === -1) {
    if (raw.length !== 1 || !(raw in CJK_DIGITS)) return NaN;
    return CJK_DIGITS[raw];
  }
  const tens = ten === 0 ? 1 : ten === 1 && raw[0] in CJK_DIGITS ? CJK_DIGITS[raw[0]] : NaN;
  const rest = raw.slice(ten + 1);
  const units = rest === '' ? 0 : rest.length === 1 && rest in CJK_DIGITS ? CJK_DIGITS[rest] : NaN;
  if (!Number.isFinite(tens) || !Number.isFinite(units) || tens === 0) return NaN;
  return tens * 10 + units;
}

export function seasonNumbers(value) {
  const numbers = [];
  let remaining = normalizeSeasonWords(value);
  for (const pattern of SEASON_PATTERNS) {
    remaining = remaining.replace(pattern, (_, token) => {
      const n = cjkOrdinal(token);
      if (Number.isInteger(n) && n >= 0 && n <= 999) numbers.push(n);
      return ' ';
    });
  }
  return numbers;
}

function hasEpisodeTail(tail) {
  // S01E02E03 / S01E02-E03 / 1x02-1x03 / 02-03 / 02.03 son packs ambiguos.
  // «S01E05.10bit» y «S01E05-720p» no lo son: detrás va un dato técnico. Tampoco
  // «s10e05 - 5F19 Título»: eso es el código de producción del episodio.
  return /^[\s._-]*E\d{1,4}(?!\d)/i.test(tail)
    || /^[\s._]*[-–]\s*(?:[ST]\d{1,3}[\s._-]*E|\d{1,3}x|E)\s*\d{1,4}(?!\d|p\b)/i.test(tail)
    || /^[\s._]*[-–]\s*\d{1,3}(?!\d|p\b|[a-z]{1,4}\d{2}(?![a-z\d])|[\s._-]*bits?\b)/i.test(tail)
    || /^[-–]1[0-8]\d{2}(?!\d|p\b)/i.test(tail)
    || /^\.(\d{1,3})(?!\d|p\b|[\s._-]*bits?\b)/i.test(tail)
    || /^\s+(?:al|to|a)\s+\d{1,3}(?!\d)/i.test(tail);
}

function absoluteEpisode(value) {
  const explicit = [
    /\b(?:episode|episodio|ep|cap[ií]tulo|cap|e)[.\s_-]*(\d{1,3})(?:v\d+)?(?![\da-z])/gi,
    /[-–]\s*(\d{1,3})(?:v\d+)?(?=$|[\s._\[\]()])/gi,
    /[\[(](\d{1,3})(?:v\d+)?[\])]/gi,
    // Miniseries: «2de4», «2 de 4».
    /(?:^|[\s._\[(-])(\d{1,2})\s?de\s?\d{1,2}(?![\da-z])/gi,
    /第\s*(\d{1,3}|[零〇一二两三四五六七八九十]{1,3})\s*[集话話]/g,
    /제\s*(\d{1,3})\s*화/g
  ];
  let matches = explicit.flatMap(pattern => [...value.matchAll(pattern)])
    .map(match => (/^\d+$/.test(match[1]) ? match : Object.assign([match[0], String(cjkOrdinal(match[1]))], { index: match.index })))
    .filter(match => /^\d{1,3}$/.test(match[1]));
  if (!matches.length) {
    // Solo se usa un número desnudo si es único; nunca 1080p, 10bit o un tamaño decimal.
    matches = [...value.matchAll(/(?:^|[\s._])(\d{1,3})(?:v\d+)?(?=$|[\s._\[\]()])/gi)];
  }
  if (!matches.length) return null;
  const numbers = new Set();
  for (const match of matches) {
    const tail = value.slice(match.index + match[0].length);
    if (hasEpisodeTail(tail) || /^\s*(?:bits?|[kmgt]i?b|fps|khz)\b/i.test(tail)) return null;
    numbers.add(Number(match[1]));
  }
  return numbers.size === 1 ? [...numbers][0] : null;
}

/** Sin temporada declarada solo se admite la primera; no se adivina la numeración absoluta. */
export function episodeMatches(value, season, episode, seasonContext = '') {
  season = Number(season); episode = Number(episode);
  if (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 1) return false;
  const name = normalizeSeasonWords(value).replace(/\.(?:mkv|mp4|m4v|avi|ts|wmv|mov|webm|mpg|mpeg)$/i, '');
  const declarations = [...seasonNumbers(name), ...seasonNumbers(seasonContext)];
  if (declarations.some(number => number !== season)) return false;
  const explicit = [...name.matchAll(EXPLICIT)];
  if (explicit.length) {
    if (explicit.length !== 1) return false;
    const match = explicit[0];
    const tail = name.slice(match.index + match[0].length);
    return Number(match[1] ?? match[3]) === season && Number(match[2] ?? match[4]) === episode && !hasEpisodeTail(tail);
  }
  // Telenovelas y series largas: «Capítulo 120» es el 120 si es justo el pedido.
  // Entre corchetes no, que ahí las webs españolas escriben temporada y episodio.
  if (season === 1 && episode >= 100 && name.match(/(?<!\[\s*)\bcap(?:[ií]tulo)?[.\s_-]*(\d{3,4})(?!\d|\s*[-_]\s*\d)/i)?.[1] === String(episode)) return true;
  // Convención española Cap.102 = temporada 1, episodio 02.
  const compact = name.match(/\bcap(?:[ií]tulo)?[.\s_-]*(\d{3,5})(?!\d)/i);
  if (compact) {
    const digits = compact[1];
    return Number(digits.slice(0, -2)) === season && Number(digits.slice(-2)) === episode
      && !hasEpisodeTail(name.slice(compact.index + compact[0].length));
  }
  if (!declarations.length && (season !== 1 || episode >= 100)) return false;
  let withoutSeason = name;
  for (const pattern of SEASON_PATTERNS) withoutSeason = withoutSeason.replace(pattern, ' ');
  return absoluteEpisode(withoutSeason) === episode;
}
