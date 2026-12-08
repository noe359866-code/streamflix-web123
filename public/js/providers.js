/* ============================================================
   StreamFlix — índice de servidores embebidos
   Plantillas de terceros. No confirman disponibilidad, audio ni ausencia de anuncios.
   No existe verificación de reproducción en vivo desde el iframe de otro origen.

   Plantillas: {imdb}, {tmdb}, {s} (temporada), {e} (episodio).
   ============================================================ */

import { getCustomProviders } from './store.js';

export const BUILTIN_PROVIDERS = [
  {
    id: 'playlatinsrc',
    name: 'PlayLatinSRC',
    flag: '🇪🇸',
    spanish: true,
    verificationStatus: 'unknown',
    idType: 'imdb',
    langs: ['Latino', 'Castellano', 'Subtitulado'],
    quality: '1080p',
    description:
      'Reproductor externo con selector de idioma y servidores. En series utiliza su propia lista de episodios; disponibilidad e idiomas no comprobados en vivo.',
    movie: 'https://playlatinsrc.co/movie/{imdb}',
    series: 'https://playlatinsrc.co/serial/{imdb}',
    domains: ['playlatinsrc.co']
  },
  {
    id: 'embedwave',
    name: 'EmbedWave',
    flag: '🌐',
    spanish: true,
    verificationStatus: 'unknown',
    idType: 'tmdb',
    langs: ['Español', 'Latino', 'Subtitulado', 'VO'],
    quality: '4K',
    description:
      'Reproductor externo con opciones de servidor. Requiere un ID de TMDb; contenido y publicidad sujetos al proveedor.',
    movie: 'https://embedwave.cc/embed/movie/{tmdb}',
    series: 'https://embedwave.cc/embed/tv/{tmdb}/{s}/{e}',
    domains: ['embedwave.cc']
  },
  {
    id: 'bingeapi',
    name: 'BingeAPI',
    flag: '🌐',
    spanish: true,
    verificationStatus: 'unknown',
    idType: 'imdb',
    langs: ['Español', 'Latino', 'Subtitulado', 'VO'],
    quality: '1080p',
    description:
      'Reproductor externo por ID de IMDb. El catálogo, los idiomas y la disponibilidad dependen del proveedor.',
    movie: 'https://bingeapi.st/embed/movie/{imdb}',
    series: 'https://bingeapi.st/embed/tv/{imdb}/{s}/{e}',
    domains: ['bingeapi.st']
  },
  {
    id: 'vidcore',
    name: 'VidCore',
    flag: '🌐',
    spanish: true,
    verificationStatus: 'unknown',
    idType: 'tmdb',
    langs: ['Español', 'Subtitulado', 'VO'],
    quality: '4K',
    description:
      'Reproductor externo por ID de TMDb con preferencia de idioma por URL. Calidad y pistas de audio no verificadas en vivo.',
    movie: 'https://vidcore.org/embed/movie/{tmdb}',
    series: 'https://vidcore.org/embed/tv/{tmdb}/{s}/{e}',
    langQuery: 'lang',
    domains: ['vidcore.org']
  }
];

export function getProviders() {
  return [...BUILTIN_PROVIDERS, ...getCustomProviders()].filter(provider =>
    provider && typeof provider.id === 'string' && typeof provider.name === 'string'
  );
}

export function getSpanishProviders() {
  return getProviders().filter(provider => provider.spanish);
}

/** Rechaza esquemas ejecutables, credenciales, placeholders desconocidos y HTTP mixto. */
export function validProviderTemplate(template) {
  if (typeof template !== 'string' || template.length > 2048 || !/\{(?:imdb|tmdb)\}/.test(template)) return false;
  const replaced = template.replace(/\{imdb\}/g, 'tt1234567').replace(/\{(?:tmdb|s|e)\}/g, '1');
  if (/[{}\s]/.test(replaced)) return false;
  try {
    const url = new URL(replaced);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}

export function isProviderCompatible(provider, item = {}, type = item.type || 'movie') {
  return Boolean(buildUrl(provider, { type, imdb: item.id, tmdb: item.tmdbId }));
}

/** La plantilla de cada tipo decide qué ID necesita, también en servidores personalizados. */
export function buildUrl(provider, { type, imdb, tmdb, season = 1, episode = 1, lang = 'es' } = {}) {
  if (!provider || !['movie', 'series'].includes(type)) return null;
  const template = type === 'series' ? provider.series : provider.movie;
  if (!validProviderTemplate(template)) return null;
  if (template.includes('{imdb}') && !/^tt\d{6,10}$/.test(imdb || '')) return null;
  if (template.includes('{tmdb}') && (!Number.isSafeInteger(Number(tmdb)) || Number(tmdb) <= 0)) return null;
  if (type === 'series' && ![season, episode].every(value => Number.isInteger(value) && value >= 1 && value <= 999)) return null;
  const pad = Math.min(3, Math.max(1, Number(provider.padEpisode) || 1));
  const resolved = template
    .replaceAll('{imdb}', imdb || '')
    .replaceAll('{tmdb}', String(tmdb || ''))
    .replaceAll('{s}', String(season))
    .replaceAll('{e}', String(episode).padStart(pad, '0'));
  const url = new URL(resolved);
  if (provider.langQuery && lang) url.searchParams.set(provider.langQuery, lang);
  return url.toString();
}
