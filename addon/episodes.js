// Una coincidencia explícita nunca se corrige con un número suelto del título.
const EXPLICIT = /\bS(\d{1,3})[\s._-]*E(\d{1,3})(?!\d)|\b(\d{1,3})x(\d{1,3})(?!\d)/gi;
const SEASON_PATTERNS = [
  /\b(\d{1,3})(?:st|nd|rd|th)\s+season\b/gi,
  /\b(\d{1,3})[ªº]?\s*temporada\b/gi,
  /\b(?:season|temporada|temp|s)[\s._-]*0*(\d{1,3})(?!\d)/gi
];

export function seasonNumbers(value) {
  const numbers = [];
  let remaining = String(value || '');
  for (const pattern of SEASON_PATTERNS) {
    remaining = remaining.replace(pattern, (_, digits) => { numbers.push(Number(digits)); return ' '; });
  }
  return numbers;
}

function hasEpisodeTail(tail) {
  // S01E02E03 / S01E02-E03 / 1x02-1x03 / 02-03 / 02.03 son packs ambiguos.
  return /^[\s._-]*E\d{1,3}(?!\d)/i.test(tail)
    || /^[\s._]*[-–](?:\s*(?:S\d{1,3}[\s._-]*E|\d{1,3}x|E))?\s*\d{1,3}(?!\d|p\b)/i.test(tail)
    || /^\.(\d{1,3})(?!\d|p\b)/i.test(tail)
    || /^\s+(?:al|to|a)\s+\d{1,3}(?!\d)/i.test(tail);
}

function absoluteEpisode(value) {
  const explicit = [
    /\b(?:episode|episodio|ep|cap[ií]tulo|cap|e)[.\s_-]*(\d{1,3})(?:v\d+)?(?![\da-z])/gi,
    /[-–]\s*(\d{1,3})(?:v\d+)?(?=$|[\s._\[\]()])/gi,
    /[\[(](\d{1,3})(?:v\d+)?[\])]/gi,
    /第\s*(\d{1,3})\s*[集话話]/g
  ];
  let matches = explicit.flatMap(pattern => [...value.matchAll(pattern)]);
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
  const name = String(value || '').replace(/\.(?:mkv|mp4|m4v|avi|ts|wmv|mov|webm|mpg|mpeg)$/i, '');
  const declarations = [...seasonNumbers(name), ...seasonNumbers(seasonContext)];
  if (declarations.some(number => number !== season)) return false;
  const explicit = [...name.matchAll(EXPLICIT)];
  if (explicit.length) {
    if (explicit.length !== 1) return false;
    const match = explicit[0];
    const tail = name.slice(match.index + match[0].length);
    return Number(match[1] ?? match[3]) === season && Number(match[2] ?? match[4]) === episode && !hasEpisodeTail(tail);
  }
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
