/*
 * Sitemap de las rutas públicas. Se sirve dinámicamente (Node y Worker) para
 * publicar siempre URLs absolutas del origen real, sin un XML duplicado en
 * `public/` que pueda quedarse con un host viejo.
 */
import { DEFAULT_WEB_ORIGIN } from './web-links.js';

/* Rutas indexables de la web, con su peso relativo. Las fichas (/torrent/…) no
 * se enumeran: dependen de TMDb y su enlace directo sale de cada ficha. */
export const SITEMAP_ROUTES = [
  { path: '/', changefreq: 'daily', priority: '1.0' },
  { path: '/movies', changefreq: 'daily', priority: '0.9' },
  { path: '/tv', changefreq: 'daily', priority: '0.9' },
  { path: '/anime', changefreq: 'daily', priority: '0.8' },
  { path: '/search', changefreq: 'weekly', priority: '0.8' },
  { path: '/collections', changefreq: 'weekly', priority: '0.7' },
  { path: '/providers', changefreq: 'weekly', priority: '0.7' },
  { path: '/faqs', changefreq: 'monthly', priority: '0.5' },
  { path: '/legal', changefreq: 'yearly', priority: '0.2' },
  { path: '/terms', changefreq: 'yearly', priority: '0.2' },
  { path: '/privacy', changefreq: 'yearly', priority: '0.2' },
  { path: '/cookies', changefreq: 'yearly', priority: '0.2' },
  { path: '/dmca', changefreq: 'yearly', priority: '0.2' }
];

/** Normaliza el origen a `https://host` sin barra final; sin origen válido, el de la web. */
export function sitemapOrigin(origin) {
  const candidate = String(origin || '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[a-z\d.-]+(?::\d{1,5})?$/i.test(candidate) ? candidate : DEFAULT_WEB_ORIGIN;
}

/** XML del sitemap listo para servir con `application/xml`. */
export function buildSitemap(origin = DEFAULT_WEB_ORIGIN) {
  const base = sitemapOrigin(origin);
  const urls = SITEMAP_ROUTES.map(({ path, changefreq, priority }) => [
    '  <url>',
    `    <loc>${base}${path === '/' ? '/' : path}</loc>`,
    `    <changefreq>${changefreq}</changefreq>`,
    `    <priority>${priority}</priority>`,
    '  </url>'
  ].join('\n')).join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urls,
    '</urlset>',
    ''
  ].join('\n');
}
