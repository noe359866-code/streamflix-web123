import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { parseConfig } from '../addon/config.js';
import { openPosterDbUrlForMeta } from '../addon/catalog-options.js';

const scripts = {};
const scriptFiles = ['config-theme.js', 'config-i18n.js', 'config-poster-studio.js', 'config-main.js', 'config-platform.js', 'config-navigation.js'];
for (const file of scriptFiles) scripts[file] = await readFile(new URL(`../public/js/${file}`, import.meta.url), 'utf8');
let html = await readFile(new URL('../public/addon.html', import.meta.url), 'utf8');
for (const file of scriptFiles) html = html.replace(`<script src="/js/${file}"></script>`, () => `<script>${scripts[file]}</script>`);

const base = {
  region: 'NI', linkMode: 'both', qualities: ['1080p'], languages: ['latino'],
  languageVersion: 2, sort: 'seeders', limit: 20
};
const encodeToken = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const readConfig = document => {
  const value = document.querySelector('#url').textContent;
  assert.ok(value, 'se espera un enlace válido');
  const token = new URL(value).pathname.split('/')[1];
  return JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
};

async function setup(url = 'https://example.com/configure') {
  const requests = [];
  const dom = new JSDOM(html, {
    url, runScripts: 'dangerously',
    beforeParse(window) {
      window.fetch = async input => {
        requests.push(String(input));
        if (String(input) === '/api/direct-sources') {
          return { ok: true, json: async () => ({ telegram: { configured: false }, youplex: { configured: false, imdbLookupConfigured: false } }) };
        }
        throw new Error(`Unexpected fetch: ${input}`);
      };
    }
  });
  await new Promise(resolve => dom.window.setTimeout(resolve, 25));
  return { dom, requests };
}
const change = (document, selector, value) => {
  const element = document.querySelector(selector);
  if (element.type === 'checkbox' || element.type === 'radio') element.checked = value ?? true;
  else element.value = value;
  element.dispatchEvent(new element.ownerDocument.defaultView.Event(element.type === 'number' || element.type === 'password' ? 'input' : 'change', { bubbles: true }));
  return element;
};

test('el estudio genera Information/Póster/combinado, opciones sparse y restaura sin cambios legacy', async () => {
  const { dom, requests } = await setup();
  let restored, legacy;
  try {
    const { document } = dom.window;
    assert.equal(document.querySelector('#display-info').checked, true);
    assert.equal(document.querySelector('#display-poster').checked, false);
    assert.equal(document.querySelectorAll('[name="openPosterPosition"]').length, 8);
    assert.equal(document.querySelectorAll('.config-navigation a').length, 9);
    assert.equal(document.querySelector('#poster-mode-badge').textContent, 'Información');
    assert.deepEqual(readConfig(document).displayMode, 'info');
    assert.equal('posterProvider' in readConfig(document), false);
    assert.equal('posterOptions' in readConfig(document), false);

    change(document, '#display-poster', true);
    assert.equal(document.querySelector('#poster-mode-badge').textContent, 'Información + Póster');
    assert.equal(document.querySelector('#poster-provider-panel').hidden, false);
    assert.equal(document.querySelector('#openposterdb-design').hidden, false);
    let config = readConfig(document);
    assert.equal(config.displayMode, 'both');
    assert.equal(config.posterProvider, 'openposterdb');
    assert.equal('posterOptions' in config, false, 'los valores predeterminados se omiten');
    assert.equal(parseConfig(new URL(document.querySelector('#url').textContent).pathname.split('/')[1], {}).posterProvider, 'openposterdb');

    change(document, '[name="openPosterPosition"][value="tr"]', true);
    change(document, '#openposterdb-badge-style', 'v');
    change(document, '#openposterdb-label-style', 'i');
    change(document, '#openposterdb-badge-size', 'xl');
    change(document, '#openposterdb-badge-shape', 'p');
    change(document, '#openposterdb-badge-background', 't');
    change(document, '#openposterdb-ratings-limit', '2');
    change(document, '#openposterdb-backdrops', true);
    config = readConfig(document);
    assert.deepEqual(config.posterOptions, {
      position: 'tr', badgeStyle: 'v', labelStyle: 'i', badgeSize: 'xl',
      badgeShape: 'p', badgeBackground: 't', ratingsLimit: 2, backdrops: true
    });
    assert.match(document.querySelector('#studio-poster-badges').className, /position-tr style-v label-i size-xl shape-p background-t/);
    assert.equal(document.querySelectorAll('#studio-poster-badges .studio-badge').length, 2);
    assert.equal(document.querySelectorAll('#studio-backdrop-badges .studio-badge').length, 2);
    assert.equal(document.querySelector('#studio-poster-image').getAttribute('src'), '/images/studio-poster.jpg');
    assert.equal(document.querySelector('#studio-backdrop-image').getAttribute('src'), '/images/studio-backdrop.jpg');
    assert.equal(requests.some(url => url.includes('openposterdb')), false);

    const url = document.querySelector('#url').textContent;
    restored = await setup(url.replace('/manifest.json', '/configure'));
    const restoredDoc = restored.dom.window.document;
    assert.equal(restoredDoc.querySelector('#display-info').checked, true);
    assert.equal(restoredDoc.querySelector('#display-poster').checked, true);
    assert.equal(restoredDoc.querySelector('[name="openPosterPosition"]:checked').value, 'tr');
    assert.equal(restoredDoc.querySelector('#openposterdb-badge-style').value, 'v');
    assert.equal(restoredDoc.querySelector('#openposterdb-ratings-limit').value, '2');
    assert.equal(restoredDoc.querySelector('#openposterdb-backdrops').checked, true);
    assert.deepEqual(readConfig(restoredDoc).posterOptions, config.posterOptions);

    const legacyToken = encodeToken(base);
    legacy = await setup(`https://example.com/${legacyToken}/configure`);
    const legacyDoc = legacy.dom.window.document;
    assert.equal(legacyDoc.querySelector('#display-info').checked, false);
    assert.equal(legacyDoc.querySelector('#display-poster').checked, false);
    assert.deepEqual(readConfig(legacyDoc), base);
    assert.equal('displayMode' in readConfig(legacyDoc), false);
  } finally {
    legacy?.dom.window.close();
    restored?.dom.window.close();
    dom.window.close();
  }
});

test('la preview sólo carga una imagen real por acción expresa y se recupera de errores', async () => {
  const { dom, requests } = await setup();
  try {
    const { document, Event } = dom.window;
    change(document, '#display-poster', true);
    change(document, '[name="openPosterPosition"][value="br"]', true);
    change(document, '#openposterdb-backdrops', true);
    document.querySelector('[data-studio-view="backdrop"]').click();
    const image = document.querySelector('#studio-backdrop-image');
    const button = document.querySelector('#studio-real-button');
    assert.equal(button.disabled, false);
    assert.equal(image.getAttribute('src'), '/images/studio-backdrop.jpg');
    const realUrl = document.defaultView.magnetarPosterStudio.buildRealUrl('backdrop');
    const parsed = new URL(realUrl);
    assert.equal(parsed.pathname, '/t0-free-rpdb/tmdb/backdrop-default/movie-603.jpg');
    assert.equal(parsed.searchParams.get('position'), 'br');
    assert.equal(parsed.searchParams.get('ratings_limit'), '4');

    button.click();
    assert.equal(image.dataset.pending, 'true');
    assert.equal(image.getAttribute('src'), realUrl);
    assert.equal(requests.some(url => url.includes('openposterdb')), false, 'JSDOM no convierte el img en fetch');
    image.dispatchEvent(new Event('load'));
    assert.equal(image.dataset.real, 'true');
    assert.equal(document.querySelector('#studio-preview-status').textContent, 'Imagen real · OpenPosterDB');
    assert.equal(button.textContent, 'Volver a simulación');

    change(document, '[name="openPosterPosition"][value="tl"]', true);
    assert.equal(image.dataset.real, 'false');
    assert.equal(image.getAttribute('src'), '/images/studio-backdrop.jpg');
    assert.equal(document.querySelector('#studio-preview-status').textContent, 'Simulación local');

    document.querySelector('#studio-real-button').click();
    image.dispatchEvent(new Event('error'));
    assert.equal(image.dataset.error, 'http');
    assert.equal(image.getAttribute('src'), '/images/studio-backdrop.jpg');
    assert.equal(document.querySelector('#studio-real-error').hidden, false);
    assert.match(document.querySelector('#studio-real-error').textContent, /No se pudo cargar/);
    assert.equal(document.querySelector('#studio-preview-status').textContent, 'Imagen real no disponible');
    assert.ok(document.querySelector('#url').textContent, 'un error de preview no invalida el addon');

    document.querySelector('[data-studio-view="info"]').click();
    assert.equal(document.querySelector('#studio-real-button').disabled, true);
    assert.equal(document.querySelector('#studio-preview-status').textContent, 'Simulación local · JSON');
    assert.match(document.querySelector('#studio-real-hint').textContent, /no sustituye el agregador JSON/);
  } finally { dom.window.close(); }
});

test('fuentes incompatibles, límite cero y modo local mantienen el enlace coherente y sin badges externos', async () => {
  const { dom } = await setup();
  try {
    const { document } = dom.window;
    change(document, '#display-poster', true);
    document.querySelector('[data-rating-preset="none"]').click();
    assert.equal(document.querySelector('#copy').disabled, true);
    assert.equal(document.querySelector('#url').textContent, '');
    assert.match(document.querySelector('#status').textContent, /fuente compatible/);

    // Información sigue activa y también exige fuentes; límite cero sólo ayuda en modo póster.
    change(document, '#openposterdb-ratings-limit', '0');
    assert.equal(document.querySelector('#copy').disabled, true);
    change(document, '#display-info', false);
    assert.equal(document.querySelector('#display-poster').checked, true);
    assert.equal(document.querySelector('#copy').disabled, false);
    let config = readConfig(document);
    assert.equal(config.displayMode, 'poster');
    assert.equal(config.posterOptions.ratingsLimit, 0);
    const cleanUrl = new URL(dom.window.magnetarPosterStudio.buildRealUrl('poster'));
    assert.equal(cleanUrl.searchParams.get('ratings_limit'), '0');
    assert.equal(cleanUrl.searchParams.get('ratings_order'), '');
    assert.equal(document.querySelector('#studio-real-button').disabled, false);

    change(document, '#openposterdb-ratings-limit', '4');
    assert.equal(document.querySelector('#copy').disabled, true);
    for (const source of ['filmaffinity', 'metacriticuser']) {
      change(document, `[name="ratingSources"][value="${source}"]`, true);
    }
    assert.equal(document.querySelector('#copy').disabled, true);
    change(document, '[name="ratingSources"][value="imdb"]', true);
    assert.equal(document.querySelector('#copy').disabled, false);
    assert.match(document.querySelector('#openposterdb-source-warning').textContent, /Metacritic User y FilmAffinity/);
    config = readConfig(document);
    assert.deepEqual(config.ratings.sources, ['imdb', 'metacriticuser', 'filmaffinity']);
    const token = new URL(document.querySelector('#url').textContent).pathname.split('/')[1];
    const parsed = parseConfig(token, {});
    const selectedUrl = new URL(openPosterDbUrlForMeta({ id: 'tt0133093', type: 'movie' }, 'poster', parsed));
    assert.equal(selectedUrl.searchParams.get('ratings_order'), 'imdb', 'sólo póster conserva las fuentes elegidas');
    assert.equal(selectedUrl.searchParams.get('ratings_exclude').includes('tmdb'), true);

    change(document, '#ratings-offline', true);
    assert.equal(document.querySelector('#display-info').checked, true);
    assert.equal(document.querySelector('#display-poster').checked, false);
    assert.equal(document.querySelector('#display-poster').disabled, true);
    assert.equal(document.querySelector('#studio-real-button').disabled, true);
    config = readConfig(document);
    assert.equal(config.displayMode, 'info');
    assert.equal(config.ratings.offline, true);
    assert.equal('posterProvider' in config, false);
    assert.equal(document.querySelector('#studio-poster-image').getAttribute('src'), '/images/studio-poster.jpg');
  } finally { dom.window.close(); }
});

test('el estudio y los estados dinámicos se traducen en ES/EN/PT/FR', async () => {
  const { dom } = await setup();
  try {
    const { document } = dom.window;
    change(document, '#display-poster', true);
    const expectations = {
      es: ['Estudio de póster y ficha', 'Información', 'Arriba a la izquierda', 'Cargar imagen real', 'OpenPosterDB (clave pública)'],
      en: ['Poster & details studio', 'Information', 'Top left', 'Load real image', 'OpenPosterDB (public key)'],
      pt: ['Estúdio de pôster e ficha', 'Informações', 'Superior à esquerda', 'Carregar imagem real', 'OpenPosterDB (chave pública)'],
      fr: ['Studio d’affiche et de fiche', 'Informations', 'En haut à gauche', 'Charger l’image réelle', 'OpenPosterDB (clé publique)']
    };
    for (const [locale, expected] of Object.entries(expectations)) {
      change(document, '#page-language', locale);
      assert.equal(document.documentElement.lang, locale);
      assert.equal(document.querySelector('#poster-title').textContent, expected[0]);
      assert.equal(document.querySelector('#display-info').closest('label').querySelector('strong').textContent, expected[1]);
      assert.equal(document.querySelector('[data-position="tl"] .sr-only').textContent, expected[2]);
      assert.equal(document.querySelector('#studio-real-button').textContent, expected[3]);
      assert.equal(document.querySelector('#summary-posters').textContent, expected[4]);
      assert.equal(document.querySelector('#poster-mode-badge').textContent, locale === 'es' ? 'Información + Póster' : locale === 'en' ? 'Information + Poster' : locale === 'pt' ? 'Informações + Pôster' : 'Informations + Affiche');
    }
  } finally { dom.window.close(); }
});
