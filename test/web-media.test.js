import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import {
  handleWebMediaSearchRequest,
  resetMediaSearchCacheForTests,
  searchMedia
} from '../addon/web-media.js';
import { isPublicWebApiRoute } from '../addon/web-http.js';

const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { 'Content-Type': 'application/json' }
});
const waitFor = async predicate => {
  for (let index = 0; index < 150; index++) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail('La interfaz no terminó de actualizarse');
};

function mockExchange(method = 'GET') {
  const headers = {};
  const res = {
    headersSent: false,
    writableEnded: false,
    body: '',
    setHeader(name, value) { headers[String(name).toLowerCase()] = value; },
    writeHead(status, extra = {}) {
      this.status = status;
      Object.assign(headers, Object.fromEntries(Object.entries(extra).map(([key, value]) => [key.toLowerCase(), value])));
      this.headersSent = true;
    },
    end(body) {
      if (body !== undefined) this.body += String(body);
      this.writableEnded = true;
      this.headersSent = true;
    }
  };
  return { req: { method, headers: { host: 'example.test' } }, res, headers };
}

test('la ruta de medios está habilitada sin reabrir las rutas retiradas', () => {
  assert.equal(isPublicWebApiRoute('/api/media-search'), true);
  assert.equal(isPublicWebApiRoute('/api/torrent-search'), true);
  assert.equal(isPublicWebApiRoute('/api/platforms'), false);
});

test('Steam normaliza portadas y plataformas y rechaza imágenes o tipos no válidos', async () => {
  resetMediaSearchCacheForTests();
  const calls = [];
  const fetcher = async raw => {
    const url = new URL(String(raw));
    calls.push(url);
    return json({ items: [
      { type: 'app', id: 400, name: 'Portal', tiny_image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/400/capsule_231x87.jpg', platforms: { windows: true, linux: true }, metascore: '90' },
      { type: 'app', id: 401, name: 'Sin imagen', tiny_image: 'http://inseguro.example/cover.jpg' },
      { type: 'video', id: 402, name: 'No es juego', tiny_image: 'https://shared.akamai.steamstatic.com/cover.jpg' }
    ] });
  };
  const data = await searchMedia({ category: 'games', query: 'Portal', fetcher });
  assert.equal(data.count, 1);
  assert.equal(data.items[0].title, 'Portal');
  assert.equal(data.items[0].rating, 90);
  assert.equal(data.items[0].subtitle, 'Windows · Linux');
  assert.equal(data.items[0].url, 'https://store.steampowered.com/app/400/');
  assert.match(data.items[0].coverUrl, /^https:\/\/shared\.akamai\.steamstatic\.com\//);
  assert.equal(calls[0].searchParams.get('term'), 'Portal');
  assert.equal(calls[0].searchParams.get('l'), 'spanish');
  assert.equal(calls[0].searchParams.get('cc'), 'NI');
});

test('iTunes normaliza álbumes y eleva la portada sin aceptar dominios ajenos', async () => {
  resetMediaSearchCacheForTests();
  let upstream;
  const fetcher = async raw => {
    upstream = new URL(String(raw));
    return json({ results: [
      {
        wrapperType: 'collection', collectionType: 'Album', collectionId: 697194953,
        collectionName: 'Discovery', artistName: 'Daft Punk',
        collectionViewUrl: 'https://music.apple.com/es/album/discovery/697194953',
        artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Music/album.jpg/100x100bb.jpg',
        releaseDate: '2001-03-12T08:00:00Z', primaryGenreName: 'Dance', trackCount: 14
      },
      {
        wrapperType: 'collection', collectionType: 'Album', collectionId: 2,
        collectionName: 'Portada mala', collectionViewUrl: 'https://music.apple.com/album/mala/2',
        artworkUrl100: 'https://images.example/cover.jpg'
      },
      {
        wrapperType: 'collection', collectionType: 'Album', collectionId: 3,
        collectionName: 'Credencial en URL', collectionViewUrl: 'https://music.apple.com/album/credencial/3?access_token=secreto',
        artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Music/album.jpg/100x100bb.jpg'
      }
    ] });
  };
  const data = await searchMedia({ category: 'music', query: 'Daft Punk', fetcher });
  assert.equal(upstream.searchParams.get('entity'), 'album');
  assert.equal(upstream.searchParams.get('country'), 'ES');
  assert.equal(data.count, 1);
  assert.equal(data.items[0].kind, 'Álbum');
  assert.equal(data.items[0].year, 2001);
  assert.match(data.items[0].coverUrl, /\/600x600bb\.jpg$/);
  assert.match(data.items[0].coverFallbackUrl, /\/100x100bb\.jpg$/);
  assert.doesNotMatch(JSON.stringify(data), /images\.example/);
  assert.doesNotMatch(JSON.stringify(data), /secreto|access_token/);
});

test('audio combina pódcasts y audiolibros y conserva resultados si una entidad falla', async () => {
  resetMediaSearchCacheForTests();
  const entities = [];
  const fetcher = async raw => {
    const url = new URL(String(raw));
    const entity = url.searchParams.get('entity');
    entities.push(entity);
    if (entity === 'audiobook') return json({ error: 'unavailable' }, 503);
    return json({ results: [{
      wrapperType: 'track', kind: 'podcast', collectionId: 1252333571,
      collectionName: 'Radio Head', artistName: 'Kristina Hoffman',
      trackViewUrl: 'https://podcasts.apple.com/es/podcast/radio-head/id1252333571',
      artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts/podcast.jpg/100x100bb.jpg'
    }] });
  };
  const data = await searchMedia({ category: 'audio', query: 'Radio Head', fetcher });
  assert.deepEqual(entities.sort(), ['audiobook', 'podcast']);
  assert.equal(data.partial, true);
  assert.equal(data.count, 1);
  assert.equal(data.items[0].kind, 'Pódcast');
});

test('Open Library limita campos, construye portadas y omite obras sin portada', async () => {
  resetMediaSearchCacheForTests();
  let upstream;
  const fetcher = async raw => {
    upstream = new URL(String(raw));
    return json({ docs: [
      { key: '/works/OL274505W', title: 'Cien años de soledad', author_name: ['Gabriel García Márquez'], first_publish_year: 1967, cover_i: 12627383 },
      { key: '/works/OL1W', title: 'Sin portada', cover_i: null },
      { key: 'otro', title: 'Clave inválida', cover_i: 12 }
    ] });
  };
  const data = await searchMedia({ category: 'books', query: 'Cien años', fetcher });
  assert.equal(upstream.searchParams.get('fields'), 'key,title,author_name,first_publish_year,cover_i');
  assert.equal(data.count, 1);
  assert.equal(data.items[0].coverUrl, 'https://covers.openlibrary.org/b/id/12627383-M.jpg');
  assert.equal(data.items[0].url, 'https://openlibrary.org/works/OL274505W');
  assert.equal(data.items[0].subtitle, 'Gabriel García Márquez');
});

test('la caché coalesce consultas equivalentes y la validación no toca la red', async () => {
  resetMediaSearchCacheForTests();
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return json({ docs: [] });
  };
  const first = await searchMedia({ category: 'books', query: '  Cien   años  ', fetcher });
  const second = await searchMedia({ category: 'books', query: 'cien años', fetcher });
  assert.equal(first.query, 'Cien años');
  assert.equal(second.query, 'cien años');
  assert.equal(calls, 1);
  await assert.rejects(() => searchMedia({ category: 'other', query: 'x', fetcher }), error => error.code === 'INVALID_MEDIA_CATEGORY');
  await assert.rejects(() => searchMedia({ category: 'books', query: '', fetcher }), error => error.code === 'INVALID_MEDIA_QUERY');
  await assert.rejects(() => searchMedia({ category: 'books', query: 'x'.repeat(121), fetcher }), error => error.code === 'INVALID_MEDIA_QUERY');
  assert.equal(calls, 1);
  resetMediaSearchCacheForTests();
});

test('la cuota local del proveedor responde 429 sin llamar otra vez a upstream', async t => {
  resetMediaSearchCacheForTests();
  t.after(() => resetMediaSearchCacheForTests());
  t.mock.method(Date, 'now', () => 1_700_000_000_000);
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return json({ results: [] });
  };
  for (let index = 0; index < 18; index += 1) {
    await searchMedia({ category: 'music', query: `Álbum ${index}`, fetcher });
  }
  assert.equal(calls, 18);
  const limited = mockExchange();
  await handleWebMediaSearchRequest(
    limited.req,
    limited.res,
    new URL('https://app.example/api/media-search?category=music&q=Álbum%2019'),
    { fetcher }
  );
  assert.equal(limited.res.status, 429);
  assert.equal(JSON.parse(limited.res.body).code, 'MEDIA_RATE_LIMITED');
  assert.ok(Number(limited.headers['retry-after']) > 0);
  assert.equal(calls, 18, 'el rechazo no gasta otra llamada al proveedor');
});

test('el handler responde JSON, HEAD, métodos y errores sin exponer upstream', async () => {
  resetMediaSearchCacheForTests();
  const fetcher = async () => json({ docs: [] });
  const url = new URL('https://app.example/api/media-search?category=books&q=Libro');
  const get = mockExchange();
  assert.equal(await handleWebMediaSearchRequest(get.req, get.res, url, { fetcher }), true);
  assert.equal(get.res.status, 200);
  assert.equal(JSON.parse(get.res.body).ok, true);
  assert.match(get.headers['cache-control'], /private/);

  const head = mockExchange('HEAD');
  await handleWebMediaSearchRequest(head.req, head.res, url, { fetcher });
  assert.equal(head.res.status, 200);
  assert.equal(head.res.body, '');

  const invalid = mockExchange();
  await handleWebMediaSearchRequest(invalid.req, invalid.res, new URL('https://app.example/api/media-search?category=books&q='), { fetcher });
  assert.equal(invalid.res.status, 400);
  assert.equal(JSON.parse(invalid.res.body).code, 'INVALID_MEDIA_QUERY');
  assert.equal(invalid.headers['cache-control'], 'no-store');

  const post = mockExchange('POST');
  await handleWebMediaSearchRequest(post.req, post.res, url, { fetcher });
  assert.equal(post.res.status, 405);
  assert.equal(post.headers.allow, 'GET, HEAD, OPTIONS');

  const other = mockExchange();
  assert.equal(await handleWebMediaSearchRequest(other.req, other.res, new URL('https://app.example/api/other'), { fetcher }), false);
});

async function mediaDom(file, category, payload) {
  const html = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/js/media-catalog.js', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: `https://app.example/${category}`, runScripts: 'outside-only' });
  const calls = [];
  dom.window.fetch = async raw => {
    const url = new URL(String(raw), 'https://app.example');
    calls.push(url);
    return { ok: true, status: 200, json: async () => payload };
  };
  dom.window.eval(script);
  return { dom, calls };
}

test('el navegador no consulta al cargar y pinta tarjetas externas sólo tras enviar', async t => {
  const payload = {
    ok: true, category: 'audio', query: 'Portal', source: 'Apple Podcasts', count: 1,
    items: [{
      title: 'Portal', subtitle: 'Pódcast', kind: 'Pódcast', year: null,
      coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts126/v4/portal/400x400bb.jpg',
      coverFallbackUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts126/v4/portal/400x400bb.jpg?fallback=1',
      url: 'https://podcasts.apple.com/es/podcast/portal/id400', source: 'Apple Podcasts'
    }]
  };
  const { dom, calls } = await mediaDom('audio.html', 'audio', payload);
  t.after(() => dom.window.close());
  await delay(30);
  assert.equal(calls.length, 0, 'no hay búsqueda automática al abrir la categoría');
  dom.window.document.getElementById('media-search-input').value = 'Portal';
  dom.window.document.getElementById('media-search-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => dom.window.document.querySelectorAll('#media-results .media-card').length === 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, '/api/media-search');
  assert.equal(calls[0].searchParams.get('category'), 'audio');
  assert.equal(calls[0].searchParams.get('q'), 'Portal');
  const card = dom.window.document.querySelector('#media-results .media-card');
  assert.equal(card.href, 'https://podcasts.apple.com/es/podcast/portal/id400');
  assert.equal(card.target, '_blank');
  assert.match(card.rel, /noopener/);
  assert.doesNotMatch(card.href, /\/torrent\//);
  assert.equal(dom.window.document.getElementById('media-status').hidden, true);
  const image = card.querySelector('img');
  image.dispatchEvent(new dom.window.Event('error'));
  assert.match(image.src, /fallback=1/);
  image.dispatchEvent(new dom.window.Event('error'));
  assert.equal(image.hidden, true);
  assert.equal(card.querySelector('.media-card-cover-fallback').hidden, false);
});

test('el navegador inserta metadatos como texto y no ejecuta HTML del proveedor', async t => {
  const payload = {
    ok: true, category: 'books', query: 'Libro', items: [{
      title: '<img src=x onerror=alert(1)>', subtitle: 'Autor', kind: 'Libro',
      coverUrl: 'https://covers.openlibrary.org/b/id/1-M.jpg',
      url: 'https://openlibrary.org/works/OL1W', source: 'Open Library'
    }]
  };
  const { dom, calls } = await mediaDom('books.html', 'books', payload);
  t.after(() => dom.window.close());
  dom.window.document.getElementById('media-search-input').value = 'Libro';
  dom.window.document.getElementById('media-search-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => dom.window.document.querySelectorAll('#media-results .media-card').length === 1);
  assert.equal(dom.window.document.querySelector('#media-results img[src="x"]'), null);
  assert.match(dom.window.document.querySelector('.media-card-title').textContent, /<img/);
  assert.equal(calls[0].searchParams.get('category'), 'books');
});
