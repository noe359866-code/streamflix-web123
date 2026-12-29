import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';

const manifestScript = await readFile(new URL('../public/js/watchlist.js', import.meta.url), 'utf8');

function bootModule(t, { seed } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://app.example/',
    runScripts: 'outside-only'
  });
  if (seed !== undefined) dom.window.localStorage.setItem('tp:watchlist', seed);
  dom.window.eval(manifestScript);
  t.after(() => dom.window.close());
  return dom.window;
}

test('Mi lista guarda, detecta y quita una obra del dispositivo', t => {
  const window = bootModule(t);
  const store = window.TorrentProWatchlist;
  const entry = { tmdb: 603, type: 'movie', title: 'The Matrix', year: 1999, poster: 'https://openposterdb.com/x/tmdb/poster-default/movie-603.jpg' };

  assert.equal(store.read().length, 0);
  assert.equal(store.has({ tmdb: 603, type: 'movie' }), false);
  const first = store.toggle(entry);
  assert.equal(first.saved, true);
  assert.equal(first.list.length, 1);
  assert.equal(store.has({ tmdb: 603, type: 'movie' }), true);
  // El tipo importa: una serie con el mismo ID no está guardada.
  assert.equal(store.has({ tmdb: 603, type: 'series' }), false);

  const second = store.toggle(entry);
  assert.equal(second.saved, false);
  assert.equal(store.read().length, 0);
});

test('Mi lista descarta entradas inválidas, duplicadas y posters ajenos', t => {
  const window = bootModule(t);
  const store = window.TorrentProWatchlist;
  store.write([
    { tmdb: 603, type: 'movie', title: 'The Matrix', year: 1999, poster: 'https://evil.example/poster.jpg' },
    { tmdb: 603, type: 'movie', title: 'The Matrix (repetida)' },
    { tmdb: 0, type: 'movie', title: 'Sin ID' },
    { tmdb: 1396, type: 'series', title: 'Breaking Bad', year: 2008, poster: 'https://image.tmdb.org/t/p/w342/bb.jpg' }
  ]);
  const list = store.read();
  assert.equal(list.length, 2, 'sin duplicados ni entradas sin ID');
  assert.equal(list[0].poster, '', 'un póster de otro host no se guarda');
  assert.equal(list[1].type, 'series');
  assert.equal(list[1].poster, 'https://image.tmdb.org/t/p/w342/bb.jpg', 'el de TMDb sí');
});

test('Mi lista sobrevive a un almacén roto o lleno de basura', t => {
  const window = bootModule(t, { seed: 'no-es-json' });
  assert.equal(window.TorrentProWatchlist.read().length, 0);
  assert.deepEqual(window.TorrentProWatchlist.toggle({ tmdb: 550, type: 'movie', title: 'Fight Club' }).list.length, 1);

  const blocked = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://app.example/', runScripts: 'outside-only' });
  Object.defineProperty(blocked.window, 'localStorage', { get() { throw new Error('bloqueado'); } });
  blocked.window.eval(manifestScript);
  const store = blocked.window.TorrentProWatchlist;
  assert.equal(store.read().length, 0, 'sin almacenamiento la lista es vacía');
  assert.equal(store.toggle({ tmdb: 603, type: 'movie', title: 'The Matrix' }).saved, false);
  blocked.window.close();
});

test('la portada pinta Mi lista con las obras guardadas y la oculta si está vacía', async t => {
  const [html, searchScript, catalogScript] = await Promise.all([
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/torrent-search.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/catalog.js', import.meta.url), 'utf8')
  ]);
  const dom = new JSDOM(html, { url: 'https://app.example/', runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.localStorage.setItem('tp:watchlist', JSON.stringify([
    { tmdb: 603, type: 'movie', title: 'The Matrix', year: 1999, poster: 'https://openposterdb.com/x/tmdb/poster-default/movie-603.jpg' },
    { tmdb: 1396, type: 'series', title: 'Breaking Bad', year: 2008 }
  ]));
  dom.window.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) });
  dom.window.eval(searchScript);
  dom.window.eval(manifestScript);
  dom.window.eval(catalogScript);
  t.after(() => dom.window.close());
  const doc = dom.window.document;

  const section = doc.getElementById('cat-milista');
  assert.equal(section.hidden, false, 'con obras guardadas la fila se muestra');
  assert.equal(section.querySelector('.row-count').textContent, '2');
  const cards = [...section.querySelectorAll('.card')];
  assert.equal(cards.length, 2);
  assert.equal(cards[0].getAttribute('href'), '/torrent/movie/603?auto=1');
  assert.equal(cards[1].getAttribute('href'), '/torrent/tv/1396?auto=1&season=1&episode=1');
  assert.match(cards[0].textContent, /The Matrix/);

  // Al filtrar por tipo la fila personal se retira, como el historial.
  doc.querySelector('.catalog-tab[data-filter="movie"]').click();
  assert.equal(section.hidden, true, 'con el filtro Películas se oculta');

  // Si la lista se vacía, la fila desaparece y el recuento no miente.
  dom.window.TorrentProWatchlist.write([]);
  await delay(20);
  assert.equal(section.hidden, true);
  assert.equal(section.querySelector('.row-count').textContent, '–');
});
