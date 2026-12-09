import { feedItems } from '../feed.js';
import { PUBLIC_TRACKERS, decodeXml, hashOf, magnetUri, parseSize, text, urlWith, xmlText } from '../common.js';
import { endpoints } from './support.js';
import { animeReleaseMatches } from './anime.js';

// AcgnX (acgnx.se) es un espejo global de Nyaa: reúne lo publicado en Nyaa/Nyaa Sukebei, ACG.RIP
// y los fansubs chinos, y conserva los nombres originales de los releases. Su RSS es el único de
// sus canales que acepta búsqueda de verdad: `/rss.xml?keyword=<título>` devuelve exactamente los
// items de ese texto (el feed sin parámetros es solo una lista de novedades).
// Cada item ya publica el magnet y el infohash en la <description>, así que no hace falta leer la
// ficha ni descargar el `.torrent`. Tampoco publica seeders: no se inventa un `👤 0`.
// Las categorías son el prefijo del espejo más el nombre de Nyaa («Nyaa» + «Anime» = «NyaaAnime»).
const ACGNX_ALLOWED_CATEGORIES = new Set(['nyaaanime', 'nyaalive']);
// Su categoría va como nombre («NyaaAnime», «NyaaBook»…): cualquier otra cosa queda fuera,
// incluidos libros, música, software e imágenes, y las categorías de adultos por si aparecen.
const ACGNX_BLOCKED = /hentai|sukebei|\bjav\b|adult|book|music|audio|photo|graphic|game|software|application/i;
const MAX_ITEMS = 60;
// Numeración absoluta («Serie - 11») sin etiqueta de temporada: en `matches` de películas
// pasaría como si fuera la obra, así que se descarta explícitamente.
const EPISODE_LIKE = /\bS\d{1,3}[\s._-]*E\d{1,3}\b|\s[-–]\s*\d{1,3}(?:v\d+)?(?=$|[\s._\[\]()])|\b(?:ep|episode|episodio|cap)\s*\.?\s*\d{1,3}\b/i;

// La <description> es «Categoría | Título del release | Tamaño | Grupo | [hash](magnet:?xt=urn:btih:hash)».
// El título puede contener barras, así que el tamaño se toma contando desde el final.
export function parseAcgnxRss(xml) {
  const items = [];
  const seen = new Set();
  for (const block of feedItems(xml)) {
    // Algunos títulos llegan con las entidades escapadas dentro del CDATA (`&amp;`): se decodifican
    // una vez más para que el nombre se parezca al de Cinemeta y `matches` lo encuentre.
    const name = decodeXml(xmlText(block, 'title'));
    const description = decodeXml(xmlText(block, 'description'));
    const fields = description.split('|').map(part => part.trim());
    const category = String(fields[0] || '').trim();
    if (!ACGNX_ALLOWED_CATEGORIES.has(category.toLowerCase()) || ACGNX_BLOCKED.test(category)) continue;
    if (!name || name.length > 512) continue;
    if (!description) continue;
    // El hash sale del magnet de la descripción: ningún item real del feed viene sin él.
    const hash = hashOf(description.match(/magnet:\?[^)\s"'<>]+/i)?.[0] || '');
    if (!hash || seen.has(hash)) continue;
    const size = parseSize(fields[fields.length - 3] || '');
    seen.add(hash);
    items.push({
      source: 'AcgnX',
      name,
      hash,
      // El magnet del feed no trae announce: se completa con los trackers públicos del addon.
      magnet: magnetUri(hash, name, PUBLIC_TRACKERS),
      ...(size > 0 ? { size } : {})
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

export async function queryAcgnx(fetcher, type, meta, season, episode, query) {
  // Se busca por el título sin el episodio: los fansubs numeran de formas distintas
  // («S02E11», «2nd Season - 11») y la etiqueta `SxxExx` en la consulta dejaría fuera a la mitad.
  const search = String(query || meta?.name || '').trim();
  if (!search) return [];
  const body = await text(
    fetcher,
    urlWith(endpoints.acgnx, { keyword: search }),
    'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8'
  );
  if (typeof body !== 'string' || !/<rss\b/i.test(body)) throw new SyntaxError('Respuesta AcgnX inválida');
  return parseAcgnxRss(body).filter(item =>
    animeReleaseMatches(meta.name, item.name, type, season, episode, meta.year)
    && !(type === 'movie' && EPISODE_LIKE.test(item.name)));
}
