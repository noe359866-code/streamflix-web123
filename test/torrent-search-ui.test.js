import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';

const H1 = '0123456789abcdef0123456789abcdef01234567';
const H2 = 'a'.repeat(40);
const H3 = 'b'.repeat(40);
const H4 = 'c'.repeat(40);
const magnet = (hash, name = 'Release') => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(name)}&tr=${encodeURIComponent('udp://tracker.opentrackr.org:1337/announce')}`;

const htmlPromise = readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const scriptPromise = readFile(new URL('../public/js/torrent-search.js', import.meta.url), 'utf8');

const jsonResponse = (body, { status = 200, headers = {} } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: name => headers[String(name).toLowerCase()] ?? headers[name] ?? null },
  json: async () => body
});

async function boot(t, handler) {
  const [html, script] = await Promise.all([htmlPromise, scriptPromise]);
  const dom = new JSDOM(html, { url: 'https://app.example/', runScripts: 'outside-only', pretendToBeVisual: true });
  const calls = [];
  dom.window.fetch = async (raw, options = {}) => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push({ url, signal: options.signal });
    return handler(url, options, calls.length);
  };
  dom.window.eval(script);
  t.after(() => {
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    dom.window.close();
  });
  const doc = dom.window.document;
  const submit = () => doc.getElementById('ts-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  const input = (el, value) => { el.value = value; el.dispatchEvent(new dom.window.Event('input', { bubbles: true })); };
  const waitFor = async (predicate, message = 'condición de la UI') => {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await delay(10);
    }
    assert.fail(`No se cumplió: ${message}`);
  };
  return { window: dom.window, doc, calls, submit, input, waitFor };
}

const daysAgoIso = days => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

const basePayload = () => ({
  ok: true,
  status: 'results',
  tmdbLookup: false,
  work: {
    type: 'movie', name: 'The Matrix', year: 1999, imdbId: 'tt0133093', tmdbId: 603,
    poster: 'https://images.metahub.space/poster/medium/tt0133093/img', nameMatch: 'exact'
  },
  torrents: [
    {
      infoHash: H1, name: 'The.Matrix.1999.1080p.BluRay.Latino', magnet: magnet(H1, 'The.Matrix.1999.1080p'),
      quality: '1080p', sizeBytes: 2 * 1024 ** 3, totalSizeBytes: null, seeders: 12,
      leechers: 34, publishedAt: daysAgoIso(3), ageText: null,
      languages: [{ id: 'latino', label: '🇲🇽 Latino' }], subtitles: [{ id: 'sub-coreano', label: 'Sub 🇰🇷 Coreano' }],
      source: 'Knaben', fileIdx: null
    },
    {
      infoHash: H2, name: '<img src=x onerror=alert(1)> The.Matrix.1999.2160p.Castellano.KORSUB', magnet: magnet(H2),
      quality: '2160p', sizeBytes: null, totalSizeBytes: null, seeders: null,
      languages: [{ id: 'castellano', label: '🇪🇸 Castellano' }], subtitles: [{ id: 'sub-coreano', label: 'Sub 🇰🇷 Coreano' }],
      source: 'Torrentio +2', sources: ['Torrentio', 'FreeClaw', 'StremThru Torz'], fileIdx: null
    },
    {
      infoHash: H3, name: 'Magnet que no corresponde al hash', magnet: magnet(H1),
      quality: '1080p', sizeBytes: 10, totalSizeBytes: null, seeders: 99, languages: [{ id: 'latino', label: '🇲🇽 Latino' }], subtitles: [], source: null, fileIdx: null
    },
    {
      infoHash: H4, name: 'The.Matrix.1999.1080p.English', magnet: magnet(H4),
      quality: '1080p', sizeBytes: null, totalSizeBytes: null, seeders: 500, ageText: '2 years ago',
      languages: [{ id: 'ingles', label: '🇬🇧 Inglés' }], subtitles: [], source: 'Knaben', fileIdx: null
    }
  ],
  stats: {
    total: 4, succeeded: 40, failed: 2, skipped: 7, degraded: true,
    failures: [{ source: 'btdirectory', code: 'UPSTREAM_UNAVAILABLE' }, { source: 'torrentsome', code: 'RATE_LIMITED' }]
  }
});

test('la portada ofrece el buscador, filtros locales, estado y navegación legal sin apoyo externo', async () => {
  const [html, css] = await Promise.all([htmlPromise, readFile(new URL('../public/css/torrent-search.css', import.meta.url), 'utf8')]);
  const doc = new JSDOM(html).window.document;
  assert.match(doc.title, /Búsqueda de torrents con ficha y filtros/);
  assert.ok(doc.querySelector('link[href="/css/torrent-search.css"]'));
  assert.ok(doc.querySelector('script[src="/js/torrent-search.js"]'));
  for (const id of ['ts-form', 'ts-name', 'ts-tmdb', 'ts-imdb', 'ts-season', 'ts-episode', 'ts-submit', 'ts-results', 'ts-status']) {
    assert.ok(doc.getElementById(id), id);
  }
  assert.equal(doc.getElementById('ts-episode-fields').hidden, true);
  assert.equal(doc.querySelectorAll('#ts-form input[name="debrid"], #ts-form input[name="token"], #ts-form input[name="providers"]').length, 0);
  assert.equal(doc.querySelector('#ts-filter-source'), null, 'no existe un filtro local por origen');
  for (const id of ['ts-work-backdrop', 'ts-work-genres', 'ts-work-desc']) {
    assert.ok(doc.getElementById(id), id);
  }
  for (const route of ['/legal', '/terms', '/privacy', '/cookies', '/dmca']) {
    assert.ok(doc.querySelector(`.site-footer a[href="${route}"]`), route);
  }
  assert.doesNotMatch(html, /discord|ko-fi|kofi|donation|donaci[oó]n|cripto|crypto/i);
  assert.match(doc.getElementById('ts-heading').textContent, /a tu medida/);
  assert.match(doc.querySelector('.tsearch-language-policy').textContent, /opcional/);
  assert.doesNotMatch(html, /Stremio|stremio:|href="\/configure"|Orden del addon/i);
  assert.doesNotMatch(html, /\bVPS\b/i);
  assert.equal(doc.querySelector('script[src="/js/server-status.js"]'), null);
  assert.doesNotMatch(html, /<script\s*>/i);
  assert.ok(css.length > 3000);
});

test('validación en cliente: vacío, IMDb/TMDb inválidos y episodio fuera de rango no hacen fetch', async t => {
  const ui = await boot(t, async () => jsonResponse(basePayload()));
  const { doc, submit, input, calls } = ui;

  submit();
  assert.equal(doc.getElementById('ts-form-error').hidden, false);
  assert.equal(doc.getElementById('ts-name').getAttribute('aria-invalid'), 'true');
  assert.equal(calls.length, 0);

  input(doc.getElementById('ts-name'), '');
  input(doc.getElementById('ts-imdb'), 'javascript:alert(1)');
  submit();
  assert.match(doc.getElementById('ts-form-error').textContent, /tt0133093/);
  assert.equal(doc.getElementById('ts-imdb').getAttribute('aria-invalid'), 'true');
  assert.equal(calls.length, 0);

  input(doc.getElementById('ts-imdb'), '');
  input(doc.getElementById('ts-tmdb'), '3.14');
  submit();
  assert.equal(doc.getElementById('ts-tmdb').getAttribute('aria-invalid'), 'true');
  assert.equal(calls.length, 0);

  input(doc.getElementById('ts-tmdb'), '');
  const seriesRadio = doc.querySelector('input[name="ts-type"][value="series"]');
  seriesRadio.checked = true;
  seriesRadio.dispatchEvent(new ui.window.Event('change', { bubbles: true }));
  assert.equal(doc.getElementById('ts-episode-fields').hidden, false);
  input(doc.getElementById('ts-name'), 'Example');
  doc.getElementById('ts-episode').value = '0';
  submit();
  assert.equal(doc.getElementById('ts-episode').getAttribute('aria-invalid'), 'true');
  assert.equal(calls.length, 0);
});

test('ordenar por Más recientes pone primero las fechas reales publicadas', async t => {
  const payload = basePayload();
  payload.torrents.push({
    infoHash: 'e'.repeat(40), name: 'The.Matrix.1999.2160p.UHD', magnet: magnet('e'.repeat(40)),
    quality: '2160p', sizeBytes: null, totalSizeBytes: null, seeders: 3,
    publishedAt: new Date(Date.now() - 5 * 3_600_000).toISOString(),
    languages: [], subtitles: [], source: 'RARBG', fileIdx: null
  });
  payload.torrents.push({
    // 31 de febrero no existe: Date.parse lo rodaría a marzo, pero la celda
    // debe decir «Sin dato» en vez de enseñar una fecha inventada.
    infoHash: 'f'.repeat(40), name: 'The.Matrix.1999.720p.WEB', magnet: magnet('f'.repeat(40)),
    quality: '720p', sizeBytes: null, totalSizeBytes: null, seeders: 1,
    publishedAt: '2025-02-31T10:00:00.000Z',
    languages: [], subtitles: [], source: 'RARBG', fileIdx: null
  });
  payload.torrents.push({
    infoHash: '9'.repeat(40), name: 'The.Matrix.1999.720p.WEB-DL', magnet: magnet('9'.repeat(40)),
    quality: '720p', sizeBytes: null, totalSizeBytes: null, seeders: 1,
    publishedAt: '2100-01-01T10:00:00.000Z',
    languages: [], subtitles: [], source: 'RARBG', fileIdx: null
  });
  const ui = await boot(t, async () => jsonResponse(payload));
  const { doc, submit, input, waitFor } = ui;
  input(doc.getElementById('ts-name'), 'The Matrix');
  submit();
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 6, 'resultados iniciales');
  const cardByName = name => [...doc.querySelectorAll('#ts-results .ts-torrent')]
    .find(card => card.querySelector('.ts-torrent-name')?.textContent === name);
  const recentCard = cardByName('The.Matrix.1999.2160p.UHD');
  assert.match(recentCard?.querySelector('.ts-torrent-cell--age')?.textContent || '', /hace 5 horas/, 'la hora real se muestra como en la referencia');
  assert.match(cardByName('The.Matrix.1999.720p.WEB')?.querySelector('.ts-torrent-cell--age')?.textContent || '', /Sin dato/, 'la fecha imposible no se rueda a otro día');
  assert.match(cardByName('The.Matrix.1999.720p.WEB-DL')?.querySelector('.ts-torrent-cell--age')?.textContent || '', /Sin dato/, 'una fecha muy futura no se lee «hoy»');
  const sort = doc.getElementById('ts-sort');
  assert.ok([...sort.options].some(option => option.value === 'recent'), 'la opción Más recientes existe');
  sort.value = 'recent';
  sort.dispatchEvent(new ui.window.Event('change', { bubbles: true }));
  const names = [...doc.querySelectorAll('#ts-results .ts-torrent-name')].map(node => node.textContent);
  assert.match(names[0], /UHD/, 'la fila con la hora más reciente sube primera');
  assert.match(names[1], /Latino/, 'después la de hace días; las sin fecha conservan su orden relativo');
});

test('busca por URL de IMDb + TMDb, pinta sin inyectar HTML, muestra seeders nulos y filtra en local sin nuevas peticiones', async t => {
  const ui = await boot(t, async url => {
    assert.equal(url.pathname, '/api/torrent-search');
    return jsonResponse(basePayload());
  });
  const { doc, submit, input, calls, waitFor } = ui;
  input(doc.getElementById('ts-imdb'), 'https://www.imdb.com/title/tt0133093/?ref_=nv_sr');
  input(doc.getElementById('ts-tmdb'), '603');
  submit();
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 3, 'todos los torrents entran por defecto; solo se rechaza un magnet ajeno');
  assert.equal(doc.querySelector(`[data-infohash="${H3}"]`), null, 'magnet de otro hash se rechaza');
  assert.ok(doc.querySelector(`[data-infohash="${H4}"]`), 'inglés entra sin política estricta');

  assert.equal(calls.length, 1);
  const params = calls[0].url.searchParams;
  assert.equal(params.get('imdb'), 'tt0133093');
  assert.equal(params.get('tmdb'), '603');
  assert.equal(params.get('type'), 'movie');
  assert.equal(params.has('season'), false);
  assert.equal(params.get('languages'), null, 'sin idioma seleccionado no se envía');
  assert.equal(doc.getElementById('ts-imdb').value, 'tt0133093');
  assert.equal(doc.getElementById('ts-form').getAttribute('aria-busy'), 'false');

  // Ficha resuelta con IDs copiables y póster permitido.
  assert.equal(doc.getElementById('ts-work').hidden, false);
  assert.equal(doc.getElementById('ts-work-title').textContent, 'The Matrix');
  assert.match(doc.getElementById('ts-work-ids').textContent, /IMDb tt0133093/);
  assert.match(doc.getElementById('ts-work-ids').textContent, /TMDb 603/);
  assert.doesNotMatch(doc.getElementById('ts-work-ids').textContent, /Stremio/i);
  assert.equal(doc.querySelector('#ts-work-ids a[href^="stremio:"]'), null);
  assert.equal(doc.getElementById('ts-work-poster').src, 'https://images.metahub.space/poster/medium/tt0133093/img');
  assert.ok(doc.getElementById('ts-work-backdrop'), 'la ficha tiene fondo tipo Netflix');
  assert.ok(doc.getElementById('ts-work-desc'), 'la ficha tiene descripción');

  // XSS en el nombre del release queda como texto plano, jamás como <img>.
  const cards = [...doc.querySelectorAll('#ts-results .ts-torrent')];
  assert.equal(cards[1].querySelector('.ts-torrent-name img'), null);
  assert.match(cards[1].querySelector('.ts-torrent-name').textContent, /<img src=x onerror=alert\(1\)>/);
  assert.match(cards[0].textContent, /2\.00 GB/);
  assert.match(cards[0].textContent, /12 seeders/);
  assert.match(cards[0].querySelector('.ts-torrent-cell--leechers')?.textContent || '', /34/, 'leechers reales cuando la fuente los publica');
  assert.match(cards[0].querySelector('.ts-torrent-cell--age')?.textContent || '', /hace 3 días/, 'edad calculada desde la fecha real publicada');
  assert.match(cards[1].querySelector('.ts-torrent-cell--age')?.textContent || '', /Sin dato/, 'sin fecha ni edad publicada no se inventa ninguna');
  assert.match(cards[2].querySelector('.ts-torrent-cell--age')?.textContent || '', /2 years ago/, 'edad relativa literal tal como la publica la fuente');
  assert.match(cards[0].textContent, /💬 Sub 🇰🇷 Coreano/);
  assert.match(cards[1].querySelector('.ts-torrent-cell--seeders')?.textContent || '', /Sin dato/, 'sin seeders publicados la celda muestra el dato ausente, sin repetir la cabecera');
  assert.match(cards[1].textContent, /Castellano/);
  assert.equal(cards[1].querySelector('.ts-badge--source'), null, 'la fuente no se pinta como insignia ni como filtro de diagnóstico');
  assert.equal(doc.getElementById('ts-filter-source'), null, 'no hay filtro por proveedor');
  assert.match(cards[0].querySelector('.ts-torrent-source')?.textContent || '', /Fuente: Knaben/, 'la fuente real sí se muestra como metadato');
  assert.match(cards[1].querySelector('.ts-torrent-source')?.textContent || '', /Fuente: Torrentio \+2/, 'la fuente fusionada se resume sin repetir nombres');
  assert.equal(cards[1].querySelector('.ts-torrent-source')?.title, 'Fuentes fusionadas: Torrentio · FreeClaw · StremThru Torz');
  assert.match(cards[0].querySelector('.ts-torrent-stats')?.textContent || '', /2\.00 GB/, 'tamaño visible sin abrir el detalle');
  assert.ok(cards[0].querySelector('.ts-torrent-actions a.ts-btn--magnet'), 'abrir magnet está visible en la fila');
  assert.ok(cards[0].querySelector('.ts-torrent-actions button'), 'copiar magnet está visible en la fila');
  assert.ok(cards[0].querySelector('details.ts-torrent-detail a.ts-btn--magnet').getAttribute('href').startsWith(`magnet:?xt=urn:btih:${H1}`));
  assert.match(cards[0].querySelector('details.ts-torrent-detail code.ts-hash').textContent, new RegExp(`^${H1}$`));

  // Sin panel de diagnóstico por fuente (las referencias tampoco lo tienen):
  // el aviso de resultado parcial sigue en el estado.
  assert.equal(doc.getElementById('ts-diagnostics'), null);
  assert.match(doc.getElementById('ts-status').textContent, /Resultados parciales/);

  // Filtros cliente: cero peticiones adicionales.
  const quality = doc.getElementById('ts-filter-quality');
  quality.value = '1080p';
  quality.dispatchEvent(new ui.window.Event('change', { bubbles: true }));
  assert.equal(doc.querySelectorAll('#ts-results .ts-torrent').length, 2);
  assert.equal(doc.getElementById('ts-count').textContent, 'Mostrando 2 de 3 torrents');

  quality.value = 'all';
  quality.dispatchEvent(new ui.window.Event('change', { bubbles: true }));
  const seeded = doc.getElementById('ts-filter-seeded');
  seeded.checked = true;
  seeded.dispatchEvent(new ui.window.Event('change', { bubbles: true }));
  assert.equal(doc.querySelectorAll('#ts-results .ts-torrent').length, 2);

  seeded.checked = false;
  seeded.dispatchEvent(new ui.window.Event('change', { bubbles: true }));
  const lang = doc.getElementById('ts-filter-language');
  lang.value = 'sub-coreano';
  lang.dispatchEvent(new ui.window.Event('change', { bubbles: true }));
  assert.equal(doc.querySelectorAll('#ts-results .ts-torrent').length, 2);
  lang.value = 'latino';
  lang.dispatchEvent(new ui.window.Event('change', { bubbles: true }));
  assert.equal(doc.querySelectorAll('#ts-results .ts-torrent').length, 1);

  lang.value = 'all';
  lang.dispatchEvent(new ui.window.Event('change', { bubbles: true }));
  assert.equal(doc.querySelectorAll('#ts-results .ts-torrent').length, 3);

  // Selector de idiomas en chips: visible con las lenguas de los resultados,
  // sincronizado con el desplegable y sin nuevas consultas.
  const languageChips = doc.getElementById('ts-language-chips');
  assert.equal(languageChips.hidden, false);
  const latinoChip = languageChips.querySelector('[data-language="latino"]');
  assert.ok(latinoChip, 'chip del idioma latino presente');
  latinoChip.click();
  assert.equal(lang.value, 'latino');
  assert.equal(latinoChip.classList.contains('is-active'), true);
  assert.equal(doc.querySelectorAll('#ts-results .ts-torrent').length, 1);
  assert.equal(calls.length, 1, 'filtrar en local no vuelve a consultar los proveedores');

  // Sin clipboard ni execCommand: fallback seleccionable con el magnet exacto.
  const magnetRowCopy = [...doc.querySelectorAll('#ts-results .ts-torrent details.ts-torrent-detail .ts-detail-row')]
    .find(row => row.querySelector('.ts-magnet-input'))
    .querySelector('button.ts-btn');
  magnetRowCopy.click();
  await waitFor(() => doc.getElementById('ts-copy-fallback').hidden === false, 'fallback de copia');
  assert.match(doc.getElementById('ts-copy-fallback-input').value, new RegExp(`^magnet:\\?xt=urn:btih:${H1}`));
});

test('nombre ambiguo pide elegir ficha; al editar después el nombre no arrastra los IDs autorrellenados', async t => {
  const ui = await boot(t, async url => {
    if (url.searchParams.get('imdb') === 'tt0087182') {
      return jsonResponse({ ...basePayload(), status: 'empty', torrents: [], work: { type: 'movie', name: 'Dune', year: 1984, imdbId: 'tt0087182', tmdbId: 841, poster: null } });
    }
    return jsonResponse({
      ok: true, status: 'choose', work: null, torrents: [], tmdbLookup: false,
      candidates: [
        { type: 'movie', name: 'Dune', year: 2021, imdbId: 'tt1160419', tmdbId: 438631 },
        { type: 'movie', name: 'Dune', year: 1984, imdbId: 'tt0087182', tmdbId: 841 }
      ]
    });
  });
  const { doc, submit, input, calls, waitFor } = ui;
  input(doc.getElementById('ts-name'), 'Dune');
  submit();
  await waitFor(() => doc.querySelectorAll('#ts-candidate-list .ts-candidate-btn').length === 2, 'candidatos Dune');
  assert.equal(calls.length, 1);
  assert.match(doc.getElementById('ts-status').textContent, /No se consultaron torrents todavía/);

  doc.querySelectorAll('#ts-candidate-list .ts-candidate-btn')[1].click();
  await waitFor(() => calls.length === 2 && doc.getElementById('ts-form').getAttribute('aria-busy') === 'false', 'segunda búsqueda con IDs elegidos');
  assert.equal(calls[1].url.searchParams.get('imdb'), 'tt0087182');
  assert.equal(calls[1].url.searchParams.get('tmdb'), '841');
  assert.match(doc.getElementById('ts-status').textContent, /Sin torrents/);

  input(doc.getElementById('ts-name'), 'The Matrix');
  assert.equal(doc.getElementById('ts-imdb').value, '');
  assert.equal(doc.getElementById('ts-tmdb').value, '');
});

test('enlace TMDb /tv/ cambia a Serie y envía temporada y episodio; /movie/ vuelve a Película', async t => {
  const ui = await boot(t, async () => jsonResponse({ ...basePayload(), torrents: [], status: 'empty' }));
  const { doc, submit, input, calls, waitFor } = ui;
  input(doc.getElementById('ts-tmdb'), 'https://www.themoviedb.org/tv/1399-game-of-thrones');
  assert.equal(doc.querySelector('input[name="ts-type"][value="series"]').checked, true);
  assert.equal(doc.getElementById('ts-episode-fields').hidden, false);
  doc.getElementById('ts-season').value = '2';
  doc.getElementById('ts-episode').value = '3';
  submit();
  await waitFor(() => calls.length === 1 && doc.getElementById('ts-form').getAttribute('aria-busy') === 'false');
  assert.equal(calls[0].url.searchParams.get('tmdb'), '1399');
  assert.equal(calls[0].url.searchParams.get('type'), 'series');
  assert.equal(calls[0].url.searchParams.get('season'), '2');
  assert.equal(calls[0].url.searchParams.get('episode'), '3');

  input(doc.getElementById('ts-tmdb'), 'https://www.themoviedb.org/movie/603-the-matrix');
  assert.equal(doc.querySelector('input[name="ts-type"][value="movie"]').checked, true);
  assert.equal(doc.getElementById('ts-episode-fields').hidden, true);
});

test('autocompletado de Nombre consulta /titles y el teclado elige sugerencia y lanza la búsqueda', async t => {
  const ui = await boot(t, async url => {
    if (url.pathname === '/api/torrent-search/titles') {
      return jsonResponse({
        ok: true, tmdbLookup: false,
        titles: [
          { type: 'movie', name: 'The Matrix Reloaded', year: 2003, imdbId: 'tt0234215', tmdbId: null },
          { type: 'movie', name: 'The Matrix', year: 1999, imdbId: 'tt0133093', tmdbId: 603 }
        ]
      });
    }
    return jsonResponse(basePayload());
  });
  const { doc, input, calls, waitFor } = ui;
  const name = doc.getElementById('ts-name');
  name.focus();
  input(name, 'Matrix');
  await waitFor(() => doc.querySelectorAll('#ts-suggestions .ts-suggestion-btn').length === 2, 'sugerencias tras debounce', 100);
  assert.equal(doc.getElementById('ts-suggestions').hidden, false);
  assert.equal(name.getAttribute('aria-expanded'), 'true');
  assert.equal(calls[0].url.pathname, '/api/torrent-search/titles');
  assert.equal(calls[0].url.searchParams.get('q'), 'Matrix');

  name.dispatchEvent(new ui.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
  name.dispatchEvent(new ui.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
  name.dispatchEvent(new ui.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await waitFor(() => calls.some(c => c.url.pathname === '/api/torrent-search' && c.url.searchParams.get('imdb') === 'tt0133093'), 'búsqueda de la sugerencia elegida');
  assert.equal(doc.getElementById('ts-imdb').value, 'tt0133093');
  assert.equal(doc.getElementById('ts-tmdb').value, '603');
  assert.equal(doc.getElementById('ts-suggestions').hidden, true);
});

test('errores HTTP 409/404/429/503 se distinguen de un vacío y pageshow persisted desbloquea el formulario', async t => {
  let mode = 'conflict';
  let resolveSearch;
  const ui = await boot(t, async (url, options) => {
    if (mode === 'conflict') return jsonResponse({ ok: false, code: 'ID_MISMATCH', error: 'El ID de TMDb y el ID de IMDb pertenecen a títulos distintos.' }, { status: 409 });
    if (mode === 'missing') return jsonResponse({ ok: false, code: 'TITLE_NOT_FOUND', error: 'Sin coincidencia exacta.', candidates: [{ type: 'movie', name: 'The Matrix', year: 1999, imdbId: 'tt0133093', tmdbId: 603 }] }, { status: 404 });
    if (mode === 'limited') return jsonResponse({ ok: false, code: 'RATE_LIMITED', error: 'Demasiadas solicitudes' }, { status: 429, headers: { 'retry-after': '20' } });
    if (mode === 'down') return jsonResponse({ ok: false, code: 'SOURCES_UNAVAILABLE', error: 'Ninguna fuente pudo responder.' }, { status: 503 });
    await new Promise(resolve => { resolveSearch = resolve; options.signal?.addEventListener('abort', () => resolve(jsonResponse(basePayload()))); });
    return jsonResponse(basePayload());
  });
  const { doc, submit, input, waitFor } = ui;
  input(doc.getElementById('ts-imdb'), 'tt0133093');
  input(doc.getElementById('ts-tmdb'), '999');
  submit();
  await waitFor(() => !doc.getElementById('ts-form-error').hidden);
  assert.match(doc.getElementById('ts-form-error').textContent, /títulos distintos/);
  assert.equal(doc.getElementById('ts-submit').disabled, false);

  mode = 'missing';
  input(doc.getElementById('ts-tmdb'), '');
  submit();
  await waitFor(() => doc.querySelectorAll('#ts-candidate-list .ts-candidate-btn').length === 1);

  mode = 'limited';
  submit();
  await waitFor(() => /20 s/.test(doc.getElementById('ts-form-error').textContent));

  mode = 'down';
  submit();
  await waitFor(() => /no es un resultado vacío/.test(doc.getElementById('ts-status').textContent));

  mode = 'slow';
  submit();
  await waitFor(() => doc.getElementById('ts-form').getAttribute('aria-busy') === 'true');
  const pageshow = new ui.window.Event('pageshow');
  Object.defineProperty(pageshow, 'persisted', { value: true });
  ui.window.dispatchEvent(pageshow);
  assert.equal(doc.getElementById('ts-form').getAttribute('aria-busy'), 'false');
  assert.equal(doc.getElementById('ts-submit').disabled, false);
  assert.match(doc.getElementById('ts-status').textContent, /Página restaurada/);
  resolveSearch?.(jsonResponse(basePayload()));

  doc.getElementById('ts-clear').click();
  assert.equal(doc.getElementById('ts-imdb').value, '');
  assert.equal(doc.getElementById('ts-form-error').hidden, true);
});

test('ficha: si la imagen principal no carga, se recorre la cadena de fallbacks antes de ocultar', async t => {
  const payload = basePayload();
  payload.work = {
    ...payload.work,
    poster: 'https://openposterdb.com/t0-free-rpdb/imdb/poster-default/tt0133093.jpg?position=bc&badge_style=h',
    posterFallback: 'https://images.metahub.space/poster/medium/tt0133093/img',
    posterFallbacks: [
      'https://images.metahub.space/poster/medium/tt0133093/img',
      'https://image.tmdb.org/t/p/w500/poster.jpg'
    ],
    backdrop: 'https://images.metahub.space/background/medium/tt0133093/img',
    backdropFallback: 'https://image.tmdb.org/t/p/w780/backdrop.jpg',
    backdropFallbacks: [
      'https://image.tmdb.org/t/p/w780/backdrop.jpg',
      'https://image.tmdb.org/t/p/w1280/backdrop.jpg'
    ]
  };
  const ui = await boot(t, async () => jsonResponse(payload));
  const { doc, submit, input, waitFor } = ui;
  input(doc.getElementById('ts-imdb'), 'tt0133093');
  submit();
  await waitFor(() => doc.getElementById('ts-work').hidden === false, 'ficha visible');
  const poster = doc.getElementById('ts-work-poster');
  const backdrop = doc.getElementById('ts-work-backdrop');
  assert.match(poster.src, /openposterdb\.com/, 'el póster principal es OpenPosterDB');
  assert.equal(backdrop.src, 'https://images.metahub.space/background/medium/tt0133093/img', 'el fondo principal es Cinemeta');
  poster.dispatchEvent(new ui.window.Event('error'));
  assert.equal(poster.src, 'https://images.metahub.space/poster/medium/tt0133093/img', 'el póster cae al primer fallback (MetaHub)');
  assert.equal(poster.hidden, false);
  backdrop.dispatchEvent(new ui.window.Event('error'));
  assert.equal(backdrop.src, 'https://image.tmdb.org/t/p/w780/backdrop.jpg', 'el fondo cae al primer fallback (TMDB)');
  assert.equal(backdrop.hidden, false);
  // La cadena sigue: el siguiente fallo prueba la segunda URL real.
  poster.dispatchEvent(new ui.window.Event('error'));
  assert.equal(poster.src, 'https://image.tmdb.org/t/p/w500/poster.jpg', 'el póster llega al último fallback (TMDB)');
  assert.equal(poster.hidden, false);
  backdrop.dispatchEvent(new ui.window.Event('error'));
  assert.equal(backdrop.src, 'https://image.tmdb.org/t/p/w1280/backdrop.jpg', 'el fondo llega al último fallback (TMDB)');
  assert.equal(backdrop.hidden, false);
  // Agotada la cadena: se oculta sin bucle.
  poster.dispatchEvent(new ui.window.Event('error'));
  assert.equal(poster.hidden, true);
  backdrop.dispatchEvent(new ui.window.Event('error'));
  assert.equal(backdrop.hidden, true);
});

test('ficha instantánea: conserva los fondos w1280 y usa el fallback si la URL principal no es segura', async t => {
  const ui = await boot(t, async () => jsonResponse(basePayload()));
  const { window, doc } = ui;
  const detail = {
    title: 'The Matrix', type: 'movie', tmdb: 603, year: 1999,
    posterPath: '//poster.jpg', backdropPath: '//backdrop.jpg', overview: 'Prueba'
  };
  window.dispatchEvent(new window.CustomEvent('tp:preview-work', { detail }));
  const poster = doc.getElementById('ts-work-poster');
  const backdrop = doc.getElementById('ts-work-backdrop');
  assert.equal(poster.src, 'https://image.tmdb.org/t/p/w500/poster.jpg');
  assert.equal(backdrop.src, 'https://image.tmdb.org/t/p/w1280/backdrop.jpg');
  assert.equal(poster.hidden, false);
  assert.equal(backdrop.hidden, false, 'w1280 no se rechaza por la allowlist');

  window.dispatchEvent(new window.CustomEvent('tp:preview-work', {
    detail: {
      ...detail,
      posterUrl: 'https://evil.example/poster.jpg',
      backdropUrl: 'https://evil.example/backdrop.jpg'
    }
  }));
  assert.equal(poster.src, 'https://image.tmdb.org/t/p/w500/poster.jpg', 'usa el póster TMDB válido');
  assert.equal(backdrop.src, 'https://image.tmdb.org/t/p/w1280/backdrop.jpg', 'usa el fondo TMDB válido');
  assert.equal(poster.hidden, false);
  assert.equal(backdrop.hidden, false);
});

test('pinta torrents reales: el magnet ausente se construye desde el infohash y la vista se desplaza a los resultados', async t => {
  const payload = basePayload();
  payload.torrents = [
    { infoHash: H1, name: 'The.Matrix.1999.1080p.BluRay.Latino', magnet: magnet(H1, 'The.Matrix.1999.1080p'), quality: '1080p', sizeBytes: 2000000000, totalSizeBytes: null, seeders: 25, languages: [{ id: 'castellano', label: 'Castellano' }], subtitles: [], source: 'knaben', fileIdx: null },
    { infoHash: H2, name: 'The.Matrix.1999.2160p.WEB-DL', quality: '2160p', sizeBytes: null, totalSizeBytes: null, seeders: null, languages: [], subtitles: [], source: null, fileIdx: null }
  ];
  payload.stats = { total: 2, succeeded: 1, failed: 0, skipped: 0, degraded: false, failures: [] };
  const { window: win, doc, submit, waitFor } = await boot(t, async () => jsonResponse(payload));
  const scrolled = [];
  win.HTMLElement.prototype.scrollIntoView = function () { scrolled.push(this.id || ''); };

  doc.getElementById('ts-name').value = 'The Matrix';
  submit();
  await waitFor(() => doc.querySelectorAll('#ts-results > li').length === 2, 'los dos torrents pintados');

  const magnets = [...doc.querySelectorAll('.ts-magnet-input')].map(el => el.value);
  assert.ok(magnets[0].startsWith(`magnet:?xt=urn:btih:${H1}`), 'el magnet de la fuente se conserva');
  assert.equal(magnets[1], `magnet:?xt=urn:btih:${H2}`, 'sin magnet en la respuesta se construye desde el infohash');
  assert.ok([...doc.querySelectorAll('.ts-hash--full')].some(el => el.textContent === H2), 'el infohash se muestra');
  assert.ok(scrolled.includes('ts-results-title'), 'la vista se desplaza hasta los resultados');
});

test('ficha completa: reparto con foto/personaje y metadatos de duración y estreno', async t => {
  const payload = basePayload();
  payload.work = {
    ...payload.work,
    runtimeMinutes: 136,
    releaseDate: '1999-03-31',
    cast: [
      { name: 'Keanu Reeves', character: 'Neo', photo: 'https://image.tmdb.org/t/p/w185/keanu.jpg', personId: 6384 },
      { name: 'Laurence Fishburne', character: 'Morpheus', photo: null, personId: null }
    ]
  };
  payload.torrents = [
    { infoHash: H1, name: 'The.Matrix.1999.1080p.BluRay.Latino', magnet: magnet(H1, 'The.Matrix.1999.1080p'), quality: '1080p', sizeBytes: 2000000000, totalSizeBytes: null, seeders: 25, languages: [{ id: 'latino', label: 'Latino' }], subtitles: [], source: 'knaben', fileIdx: null }
  ];
  payload.stats = { total: 1, succeeded: 1, failed: 0, skipped: 0, degraded: false, failures: [] };
  const { doc, submit, waitFor } = await boot(t, async () => jsonResponse(payload));

  doc.getElementById('ts-name').value = 'The Matrix';
  submit();
  await waitFor(() => doc.querySelectorAll('.ts-cast-item').length === 2, 'reparto pintado en la ficha');

  const metaText = doc.getElementById('ts-work-meta').textContent;
  assert.match(metaText, /31 mar 1999/, 'fecha de estreno en la ficha');
  assert.match(metaText, /2h 16m/, 'duración formateada en la ficha');
  assert.equal(doc.getElementById('ts-cast').hidden, false, 'sección de reparto visible');
  const [first, second] = [...doc.querySelectorAll('.ts-cast-item')];
  assert.match(first.querySelector('.ts-cast-name').textContent, /Keanu Reeves/);
  assert.match(first.querySelector('.ts-cast-character').textContent, /^Neo$/);
  assert.match(first.querySelector('img.ts-cast-photo')?.getAttribute('src') || '', /image\.tmdb\.org\/t\/p\/w185\/keanu\.jpg/, 'foto TMDB w185');
  assert.equal(first.querySelector('a.ts-cast-name')?.getAttribute('href'), '/person/6384', 'enlace interno a la ficha de la persona');
  assert.match(second.querySelector('.ts-cast-name').textContent, /Laurence Fishburne/);
  assert.equal(second.querySelector('a.ts-cast-name'), null, 'sin ID de persona no hay enlace inventado');
  assert.match(second.querySelector('.ts-cast-photo--initials')?.textContent || '', /^L$/, 'sin foto se muestra la inicial');
});

test('la tabla muestra las columnas de la referencia y pagina de 10 en 10', async t => {
  const hashes = Array.from({ length: 14 }, (_, i) => (i + 1).toString(16).padStart(40, '0'));
  const payload = basePayload();
  payload.torrents = hashes.map((hash, index) => ({
    infoHash: hash,
    name: `The.Matrix.1999.${index + 1}.${index % 2 ? '2160p.WEB-DL' : '1080p.BluRay'}.Latino`,
    magnet: magnet(hash),
    quality: index % 2 ? '2160p' : '1080p',
    sizeBytes: (index + 1) * 1024 ** 3,
    totalSizeBytes: null,
    seeders: index * 5,
    languages: index % 3 === 0 ? [] : [{ id: 'latino', label: '🇲🇽 Latino' }],
    subtitles: [],
    source: index % 4 === 0 ? null : 'Knaben',
    fileIdx: null
  }));
  payload.stats = { total: 14, succeeded: 14, failed: 0, skipped: 0, degraded: false, failures: [] };
  const ui = await boot(t, async () => jsonResponse(payload));
  const { doc, submit, waitFor, window } = ui;
  doc.getElementById('ts-name').value = 'The Matrix';
  submit();
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 10, 'primera página de 10 filas');

  // Cabecera con las siete columnas de Youplex.
  const headCells = [...doc.querySelectorAll('.ts-table-head span')].map(cell => cell.textContent.trim());
  assert.deepEqual(headCells, ['Título / lanzamiento', 'Tamaño', 'Seeders', 'Leechers', 'Fuente', 'Edad', 'Acciones']);

  const first = doc.querySelector('#ts-results .ts-torrent');
  for (const selector of [
    '.ts-torrent-main', '.ts-torrent-cell--size', '.ts-torrent-cell--seeders',
    '.ts-torrent-cell--leechers', '.ts-torrent-cell--source', '.ts-torrent-cell--age',
    '.ts-torrent-actions'
  ]) {
    assert.ok(first.querySelector(selector), `la fila incluye ${selector}`);
  }
  assert.match(first.querySelector('.ts-torrent-cell--size').textContent, /1\.00 GB/);
  assert.match(first.querySelector('.ts-torrent-cell--seeders').textContent, /0 seeders/);
  // Leechers y edad no los publica la fuente: se marcan como dato ausente.
  assert.match(first.querySelector('.ts-torrent-cell--leechers').textContent, /Sin dato/);
  assert.match(first.querySelector('.ts-torrent-cell--age').textContent, /Sin dato/);
  assert.match(first.querySelector('.ts-torrent-cell--source').textContent, /Sin dato/);
  assert.equal(first.querySelector('.ts-torrent-source--empty')?.getAttribute('title') || '', 'La fuente no identifica el indexador de este release.');

  // La capa final de estilos manda la tabla de siete columnas: sin áreas
  // nombradas heredadas, «Fuente» alineada con su celda y acciones en fila.
  const searchUiCss = await readFile(new URL('../public/css/search-ui.css', import.meta.url), 'utf8');
  assert.match(searchUiCss, /\.ts-torrent \{[^}]*grid-template-areas: none;/s);
  assert.match(searchUiCss, /\.ts-table-head span:nth-child\(5\) \{ text-align: left; \}/);
  assert.match(searchUiCss, /\.ts-torrent-actions \{ flex-direction: row;/);

  // Paginación: 10 filas por página, con rango y botones.
  assert.equal(doc.getElementById('ts-pager').hidden, false);
  assert.equal(doc.getElementById('ts-pager-range').textContent, '1–10 de 14');
  assert.equal(doc.getElementById('ts-page-prev').disabled, true);
  assert.equal(doc.getElementById('ts-page-next').disabled, false);

  doc.getElementById('ts-page-next').click();
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 4, 'segunda página');
  assert.equal(doc.getElementById('ts-pager-range').textContent, '11–14 de 14');
  assert.equal(doc.getElementById('ts-page-prev').disabled, false);
  assert.equal(doc.getElementById('ts-page-next').disabled, true);

  // Filtrar reduce el conjunto y vuelve a la primera página sin paginar.
  const quality = doc.getElementById('ts-filter-quality');
  quality.value = '2160p';
  quality.dispatchEvent(new window.Event('change', { bubbles: true }));
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 7, 'solo 2160p');
  assert.equal(doc.getElementById('ts-pager').hidden, true);

  // Ampliar las filas por página muestra las 7 y oculta el paginador.
  const size = doc.getElementById('ts-page-size');
  size.value = '20';
  size.dispatchEvent(new window.Event('change', { bubbles: true }));
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 7, 'las 7 filas en una página');
  assert.equal(doc.getElementById('ts-pager').hidden, true);
  assert.equal(doc.getElementById('ts-page-size').value, '20');
});

test('el buscador revela los ID opcionales y etiqueta calidad y salud de seeders', async t => {
  const ui = await boot(t, async url => {
    if (url.pathname === '/api/torrent-search/titles') {
      return jsonResponse({ ok: true, tmdbLookup: false, titles: [] });
    }
    return jsonResponse(basePayload());
  });
  const { doc, submit, input, waitFor } = ui;

  // Los ID arrancan ocultos y el botón los revela sin lanzar ninguna consulta.
  assert.equal(doc.getElementById('ts-field-tmdb').hidden, true);
  assert.equal(doc.getElementById('ts-field-imdb').hidden, true);
  assert.equal(doc.getElementById('ts-grid').classList.contains('is-advanced'), false);
  doc.getElementById('ts-id-toggle').click();
  assert.equal(doc.getElementById('ts-field-tmdb').hidden, false);
  assert.equal(doc.getElementById('ts-field-imdb').hidden, false);
  assert.equal(doc.getElementById('ts-id-toggle').getAttribute('aria-expanded'), 'true');
  assert.equal(doc.getElementById('ts-grid').classList.contains('is-advanced'), true);
  doc.getElementById('ts-id-toggle').click();
  assert.equal(doc.getElementById('ts-field-tmdb').hidden, true);
  assert.equal(doc.getElementById('ts-grid').classList.contains('is-advanced'), false);

  input(doc.getElementById('ts-name'), 'The Matrix');
  submit();
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 3, 'resultados pintados');

  // La calidad y la salud del enjambre quedan como metadatos pintables por CSS.
  assert.equal(doc.querySelector('.ts-badge--quality').dataset.quality, '1080p');
  assert.equal(doc.querySelector('.ts-stat--seeders').dataset.health, 'mid');

  // «Limpiar filtros» restaura la tabla sin volver a consultar.
  doc.getElementById('ts-filter-quality').value = '2160p';
  doc.getElementById('ts-filter-quality').dispatchEvent(new ui.window.Event('change', { bubbles: true }));
  assert.equal(doc.querySelectorAll('#ts-results .ts-torrent').length, 1);
  doc.getElementById('ts-filter-clear').click();
  assert.equal(doc.querySelectorAll('#ts-results .ts-torrent').length, 3);
});

test('la cabecera de resultados reúne título, recuento, filtro de texto y actualización', async t => {
  const ui = await boot(t, async () => jsonResponse(basePayload()));
  const { doc, calls, submit, waitFor } = ui;
  // Antes de buscar no hay franja de resultados ni cabecera de columnas.
  assert.equal(doc.getElementById('ts-results-head').hidden, true, 'sin búsqueda la franja está oculta');
  assert.equal(doc.querySelector('.ts-table-head').hidden, true, 'sin búsqueda no hay cabecera de columnas');
  assert.equal(doc.getElementById('ts-table').hidden, true, 'sin búsqueda no hay superficie de tabla');
  doc.getElementById('ts-name').value = 'The Matrix';
  submit();
  // Mientras la consulta está en curso, «Actualizar» no se puede pulsar.
  assert.equal(doc.getElementById('ts-refresh').disabled, true, 'actualizar desactivado mientras busca');
  assert.equal(doc.getElementById('ts-refresh').getAttribute('aria-busy'), 'true');
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 3, 'resultados pintados');
  assert.equal(doc.getElementById('ts-refresh').disabled, false, 'actualizar se reactiva al terminar');
  assert.equal(doc.getElementById('ts-refresh').getAttribute('aria-busy'), 'false');

  const head = doc.getElementById('ts-results-head');
  assert.ok(head, 'existe la cabecera de resultados');
  assert.equal(head.hidden, false, 'con filas la franja se muestra');
  assert.equal(doc.getElementById('ts-table').hidden, false, 'con filas la tabla aparece');
  assert.equal(head.contains(doc.getElementById('ts-results-title')), true);
  assert.equal(head.contains(doc.getElementById('ts-count')), true, 'el recuento vive en la cabecera');
  assert.equal(head.contains(doc.getElementById('ts-filter-text')), true, 'el filtro de texto también');
  assert.equal(doc.getElementById('ts-count').textContent, '3 torrents');
  assert.equal(doc.getElementById('ts-toolbar').contains(doc.getElementById('ts-count')), false, 'la barra de filtros ya no repite el recuento');

  // «Actualizar» repite la búsqueda actual sin recargar la página.
  const searchCalls = () => calls.filter(call => call.url.pathname === '/api/torrent-search').length;
  const before = searchCalls();
  doc.getElementById('ts-refresh').click();
  await waitFor(() => searchCalls() === before + 1, 'la actualización lanza otra búsqueda');
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 3, 'la tabla se repinta');
  assert.equal(doc.getElementById('ts-name').value, 'The Matrix', 'la consulta se conserva');
});

test('la cabecera de la tabla ordena por columnas, marca la activa y no consulta de nuevo', async t => {
  const ui = await boot(t, async () => jsonResponse(basePayload()));
  const { doc, submit, waitFor, calls } = ui;
  doc.getElementById('ts-name').value = 'The Matrix';
  submit();
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 3, 'filas pintadas');
  const firstNames = () => [...doc.querySelectorAll('#ts-results .ts-torrent-name')].map(node => node.textContent);
  const before = calls.length;

  const seedersBtn = doc.querySelector('.ts-th-btn[data-sort="seeders"]');
  assert.equal(doc.querySelectorAll('.ts-th-btn').length, 4, 'título, tamaño, seeders y edad son ordenables');
  seedersBtn.click();
  assert.equal(doc.getElementById('ts-sort').value, 'seeders');
  assert.match(firstNames()[0], /English/, 'el release con más seeders va primero');
  assert.equal(seedersBtn.parentElement.classList.contains('is-sorted'), true);
  assert.equal(seedersBtn.parentElement.dataset.direction, 'descending');
  assert.match(seedersBtn.getAttribute('aria-label'), /Seeders \(descendente\)/);
  assert.equal(seedersBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(calls.length, before, 'ordenar no vuelve a consultar los proveedores');

  seedersBtn.click();
  assert.equal(doc.getElementById('ts-sort').value, 'default', 'el segundo clic vuelve al orden original');
  assert.equal(seedersBtn.parentElement.classList.contains('is-sorted'), false);
  assert.equal(seedersBtn.parentElement.hasAttribute('data-direction'), false);

  const sizeBtn = doc.querySelector('.ts-th-btn[data-sort="size"]');
  sizeBtn.click();
  assert.equal(doc.getElementById('ts-sort').value, 'size');
  sizeBtn.click();
  assert.equal(doc.getElementById('ts-sort').value, 'size-asc', 'tamaño alterna descendente y ascendente');
  assert.equal(sizeBtn.parentElement.dataset.direction, 'ascending');
  assert.match(sizeBtn.getAttribute('aria-label'), /ascendente/);

  const ageBtn = doc.querySelector('.ts-th-btn[data-sort="age"]');
  ageBtn.click();
  assert.equal(doc.getElementById('ts-sort').value, 'recent');
  assert.equal(ageBtn.parentElement.dataset.direction, 'descending');
});

test('las filas usan píldoras de seeders y leechers y no disfrazan un dato ausente', async t => {
  const ui = await boot(t, async () => jsonResponse(basePayload()));
  const { doc, submit, waitFor } = ui;
  doc.getElementById('ts-name').value = 'The Matrix';
  submit();
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 3, 'filas pintadas');
  const cards = [...doc.querySelectorAll('#ts-results .ts-torrent')];

  const seeded = cards[0].querySelector('.ts-torrent-cell--seeders .ts-stat');
  assert.equal(seeded.dataset.health, 'mid', '12 seeders es salud media');
  assert.equal(seeded.hasAttribute('data-missing'), false);
  assert.match(seeded.textContent, /12 seeders/);

  const noSeed = cards[1].querySelector('.ts-torrent-cell--seeders .ts-stat');
  assert.equal(noSeed.dataset.missing, 'true', 'sin dato de seeders se marca como ausente');
  assert.equal(noSeed.textContent.includes('Sin dato'), true);
  const noLeech = cards[1].querySelector('.ts-torrent-cell--leechers .ts-stat');
  assert.equal(noLeech.dataset.missing, 'true');
  assert.equal(cards[0].querySelector('.ts-torrent-cell--leechers .ts-stat').hasAttribute('data-missing'), false);
});

test('cada fila ofrece copiar con icono y descargar con icono, sin perder el nombre accesible', async t => {
  const ui = await boot(t, async () => jsonResponse(basePayload()));
  const { doc, submit, waitFor, window } = ui;
  doc.getElementById('ts-name').value = 'The Matrix';
  submit();
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 3, 'filas pintadas');

  const actions = doc.querySelector('#ts-results .ts-torrent .ts-torrent-actions');
  const copy = actions.querySelector('button.ts-btn--icon');
  assert.ok(copy, 'el botón de copiar es un botón con icono');
  assert.ok(copy.querySelector('svg.ts-icon'), 'el icono se dibuja con SVG en línea');
  assert.match(copy.getAttribute('aria-label'), /^Copiar magnet de /);
  assert.equal(copy.textContent.trim(), '', 'el icono no deja texto suelto');

  const download = actions.querySelector('a.ts-btn--magnet');
  assert.ok(download.querySelector('svg.ts-icon'), 'descargar también lleva icono');
  assert.match(download.textContent, /Descargar/);
  assert.equal(download.getAttribute('href').startsWith('magnet:?xt=urn:btih:'), true);
  assert.match(download.getAttribute('aria-label'), /para descargarlo$/);

  // Copiar con Clipboard API marca el botón sin destruir el icono.
  const copied = [];
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async text => { copied.push(text); } }
  });
  copy.click();
  await waitFor(() => copy.classList.contains('is-copied'), 'marca de copiado');
  assert.equal(copied.length, 1);
  assert.ok(copy.querySelector('svg.ts-icon'), 'el icono sigue ahí');
});

test('«Limpiar filtros» devuelve chips, orden, texto y filas a su estado inicial', async t => {
  const ui = await boot(t, async () => jsonResponse(basePayload()));
  const { doc, submit, waitFor, calls } = ui;
  doc.getElementById('ts-name').value = 'The Matrix';
  submit();
  await waitFor(() => doc.querySelectorAll('#ts-results .ts-torrent').length === 3, 'filas pintadas');
  const afterSearch = calls.length;

  doc.querySelector('.ts-filter-chip[data-chip="1080p"]').click();
  doc.querySelector('.ts-th-btn[data-sort="seeders"]').click();
  assert.equal(doc.getElementById('ts-sort').value, 'seeders');
  assert.ok([...doc.querySelectorAll('.ts-filter-chip')].some(chip => chip.classList.contains('is-active') && chip.dataset.chip === '1080p'));

  doc.getElementById('ts-filter-clear').click();
  assert.equal(doc.getElementById('ts-sort').value, 'default', 'el orden vuelve al original');
  const activeChips = [...doc.querySelectorAll('.ts-filter-chip.is-active')].map(chip => chip.dataset.chip);
  assert.deepEqual(activeChips, ['all'], 'sólo queda el chip «Todos»');
  assert.equal(doc.getElementById('ts-filter-quality').value, 'all');
  assert.equal(doc.getElementById('ts-filter-text').value, '');
  assert.equal(doc.querySelector('.ts-th-btn[data-sort="seeders"]').parentElement.classList.contains('is-sorted'), false);
  assert.equal(doc.querySelectorAll('#ts-results .ts-torrent').length, 3, 'vuelven todas las filas');
  assert.equal(calls.length, afterSearch, 'limpiar filtros no consulta de nuevo');
});
