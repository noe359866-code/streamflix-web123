import { feedItems } from '../feed.js';
import { requireRss } from '../provider-support.js';
import { assertCompleteResponse, fetchUpstream } from '../request.js';
import { budgetMs } from '../errors.js';
import { consistentHash, safeBytes, safeSeeders, urlWith, xmlAttribute, xmlLink, xmlText } from '../common.js';
import { audioLanguageLabel, mergeLanguageTags } from '../language-codes.js';
import { TORZNAB_PROVIDERS, validTorznabUrl } from '../config.js';

function torznabLanguageTags(values) {
  const tags = [];
  for (const raw of values) {
    for (const token of String(raw || '').split(/[,;|]/).map(part => part.trim()).filter(Boolean)) {
      if (token.length > 60 || /[\[\]\r\n\u0000-\u001f\u007f]/.test(token)) continue;
      const canonical = audioLanguageLabel(token);
      tags.push(`[${canonical || token}]`);
    }
  }
  return mergeLanguageTags(tags.join(' '));
}

export function parseTorznabItems(xml, sourceName = 'Torznab') {
  requireRss(xml);
  const items = [];
  for (const block of feedItems(xml)) {
    const attributes = [];
    for (const [, raw] of block.matchAll(/<(?:[\w.-]+:)?attr\b([^>]*)\/?>/gi)) {
      attributes.push({ name: xmlAttribute(raw, 'name').toLowerCase(), value: xmlAttribute(raw, 'value') });
    }
    const values = name => attributes.filter(attribute => attribute.name === name).map(attribute => attribute.value);
    const link = xmlLink(block);
    const enclosure = block.match(/<enclosure\b([^>]*)\/?\s*>/i);
    const candidates = [link, enclosure && xmlAttribute(enclosure[1], 'url'), ...values('magneturl'), ...values('download')].filter(Boolean);
    const magnets = candidates.filter(value => /^magnet:\?/i.test(value));
    const magnet = magnets[0] || '';
    const declaredHashes = [...values('infohash'), ...values('hash')]
      .map(value => value.replace(/^urn:btih:/i, ''));
    const hash = consistentHash(...declaredHashes, ...magnets);
    const rawSeeders = values('seeders')[0] ?? xmlText(block, 'seeders');
    const seeders = rawSeeders === '' || rawSeeders === undefined ? undefined : safeSeeders(rawSeeders);
    const size = safeBytes(xmlText(block, 'size') || values('size')[0]);
    const name = xmlText(block, 'title');
    if (!name || !hash) continue;
    const languages = torznabLanguageTags([...values('language'), ...values('audiolangs')]);
    items.push({
      source: sourceName,
      name,
      hash,
      ...(magnet ? { magnet } : {}),
      ...(size > 0 ? { size } : {}),
      ...(seeders !== undefined ? { seeders } : {}),
      ...(languages ? { languages } : {})
    });
    if (items.length >= 100) break;
  }
  return items;
}

export async function fetchTorznab(fetcher, type, imdb, meta, season, episode, env = process.env, provider = 'torznab') {
  const settings = TORZNAB_PROVIDERS[provider] || TORZNAB_PROVIDERS.torznab;
  const endpoint = validTorznabUrl(env[settings.urlEnv]);
  if (!endpoint) return [];
  const rawImdb = String(imdb || '').trim();
  const imdbId = /^tt\d{1,12}$/i.test(rawImdb) ? rawImdb.toLowerCase() : '';
  const title = String(meta?.name || '').trim().slice(0, 200);
  if (!title && !imdbId) return [];
  const params = {
    t: type === 'series' ? 'tvsearch' : 'movie',
    limit: '100',
    offset: '0'
  };
  if (title) params.q = title;
  // Nunca enviar `imdbid=undefined` / `imdbid=`: varios indexadores responden 400.
  if (imdbId) params.imdbid = imdbId;
  // `year` pertenece a películas; en tvsearch algunos indexadores excluyen temporadas
  // emitidas después del año de estreno de la serie.
  if (type === 'series') {
    if (Number.isInteger(Number(season)) && Number(season) >= 1) params.season = String(season);
    if (Number.isInteger(Number(episode)) && Number(episode) >= 1) params.ep = String(episode);
  } else if (/^(?:19|20)\d{2}$/.test(String(meta?.year || ''))) {
    params.year = String(meta.year);
  }
  const apiKey = String(env[settings.keyEnv] || '').trim();
  if (apiKey) params.apikey = apiKey;
  const response = await fetchUpstream(fetcher, urlWith(endpoint.toString(), params), {
    maxBytes: 2_000_000,
    allowPrivate: true, // Solo configuración del servidor; nunca un enlace dictado por una web.
    redirect: 'error', // No reenviar la clave a otro origen.
    signal: AbortSignal.timeout(Math.max(1, budgetMs(8000))),
    headers: { Accept: 'application/xml, text/xml;q=0.9, */*;q=0.8' }
  });
  assertCompleteResponse(response, 'Torznab');
  const xml = await response.text();
  if (typeof xml !== 'string' || xml.length > 2_000_000) throw new SyntaxError('Respuesta RSS inválida');
  return parseTorznabItems(xml, settings.label);
}
