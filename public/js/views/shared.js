import { esc, emptyHTML } from '../ui.js';

export function sectionHead(title, href) {
  return `<div class="section-head"><h2>${esc(title)}</h2>${href ? `<a class="link" href="${href}">Ver todo →</a>` : ''}</div>`;
}

export function validImdb(id) {
  return /^tt\d{6,10}$/.test(id || '');
}

export function parseSpfxId(id) {
  const match = /^spfx:(pelicula|serie|anime):([a-z0-9_-]+)$/i.exec(String(id || '').trim());
  if (!match) return null;
  return { kind: match[1].toLowerCase(), slug: match[2] };
}

export function validMediaId(id) {
  return validImdb(id) || Boolean(parseSpfxId(id));
}

export function renderNotFound({ view }) {
  document.title = 'No encontrado — StreamFlix';
  view.innerHTML = emptyHTML(
    'Página no encontrada',
    'El enlace no existe o el título ya no está disponible.',
    '<a class="btn btn-primary" href="#/">Volver al inicio</a>'
  );
}


export function validEpisode(value) {
  return Number.isInteger(value) && value >= 1 && value <= 999;
}

export function catalogNoticeHTML(items) {
  if (!items.some(item => item.isDemo)) return '';
  return '<aside class="catalog-notice" role="status">El catálogo no respondió. Mostramos una selección de ejemplo, no estrenos ni disponibilidad confirmada. <button class="btn btn-ghost btn-sm" type="button" data-retry-catalog>Reintentar catálogo</button></aside>';
}

export function bindCatalogNotice(view, reload) {
  view.querySelectorAll('[data-retry-catalog]').forEach(button => button.addEventListener('click', reload));
}
