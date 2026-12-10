import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStreams, parseRutrackerRuHtml, rutrackerRuEpisodeTag } from '../addon/index.js';
import { queryRutrackerRu } from '../addon/rutracker-ru.js';

const hash = 'dbb06a29848af820e62660ddf77b2b9bd8504297';
const secondHash = '523825ea22e28c4f10430b0d8f878c88c56c01b2';
const response = value => ({ ok: true, json: async () => value, text: async () => value });

// Fila real del tracker: iconos, categoría, título en viewtopic.php, tamaño en <u> y pares en b.
const row = ({ id, category, title, magnet, size, seeders, leechers }) => `<tr id="tor_${id}" class="prow1"><td><img src="icon_minipost.gif"></td><td>&radic;</td><td><a href="tracker.php?f=${category}">${category === 1757 ? 'HD Video' : 'Фильмы'}</a></td><td><a href="./viewtopic.php?t=${id}"><img src="tor_silver.gif">${title}</a></td><td>6420226602 <u>${size}</u><img src="magnet.png"></td><td><a href="${magnet.replace(/&/g, '&amp;')}"><img src="magnet.png"></a></td><td class="seedmed"><b>${seeders}</b></td><td class="leechmed"><b>${leechers}</b></td><td>3</td><td>1455852907</td></tr>`;
const magma = value => `magnet:?xt=urn:btih:${value}&tr=http://rutracker.ru/bt/announce.php?uk=56WtM1NE1U`;
const PAGE = `<html><head><title>Tracker :: RuTracker.RU</title></head><body><table class="tablesorter">${
  row({ id: 215340, category: 1757, title: 'Клэйфейс / Clayface (Джеймс Уоткинс) [2026, Фантастика, боевик, WEB-DL 1080p] Dub, MVO (HDrezka Studio)+Sub', magnet: magma(hash), size: '5.98 GB', seeders: 1, leechers: 0 })
}${row({ id: 215491, category: 1748, title: 'Клэйфейс / Глиноликий / Clayface (Джеймс Уоткинс) [2026, WEB-DLRip-AVC] MVO (HDRezka Studio 18+)', magnet: magma(secondHash), size: '1.43 GB', seeders: 0, leechers: 0 })
}</table></body></html>`;

test('rutracker.ru extrae magnet, tamaño en GB y seeders reales de la tabla', () => {
  const items = parseRutrackerRuHtml(PAGE);
  assert.equal(items.length, 2);
  assert.equal(items[0].source, 'RuTracker.RU');
  assert.equal(items[0].hash, hash);
  assert.equal(items[0].size, Math.round(5.98 * 1024 ** 3));
  assert.equal(items[0].seeders, 1);
  assert.equal(items[1].seeders, 0);
  assert.equal(items[0].languages, 'audio Russian');
});

test('rutracker.ru normaliza episodios sueltos y descarta packs de temporada', () => {
  assert.equal(rutrackerRuEpisodeTag('Фарго / Fargo / 2 сезон / 1-10 серия из 10 [2015, драма] MVO'), '');
  assert.equal(rutrackerRuEpisodeTag('Гравити Фолз / Gravity Falls / Сезон: 2, серии: 1-20 (из 20)'), '');
  assert.equal(rutrackerRuEpisodeTag('Сериал / The Show / Сезон: 2, серия: 3 (из 10) [2026] MVO'), 'S02E03');
  assert.equal(rutrackerRuEpisodeTag('Сериал / The Show / 1 сезон / 4 серия из 8 [2026]'), 'S01E04');
  assert.equal(rutrackerRuEpisodeTag('Фильм без сезона (2026)'), '');
});

test('rutracker.ru consulta tracker.php con f[]=-1 y nm=', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Clayface', year: 2026 } });
    if (url.hostname === 'rutracker.ru') {
      assert.equal(url.protocol, 'https:');
      assert.equal(url.pathname, '/tracker.php');
      assert.equal(url.searchParams.get('f[]'), '-1');
      assert.equal(url.searchParams.get('nm'), 'Clayface 2026');
      return response(PAGE);
    }
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('movie', 'tt123', fetcher, {
    providers: ['rutrackerru'], qualities: ['1080p'], languages: ['ruso'], sort: 'seeders', limit: 10
  });
  assert.equal(calls.filter(call => call.hostname === 'rutracker.ru').length, 1);
  assert.deepEqual(streams.map(item => item.infoHash), [hash]);
  assert.match(streams[0].title, /🇷🇺 Ruso/);
});

test('rutracker.ru sirve el episodio pedido y no el pack completo de la misma serie', async () => {
  const seriesRow = (id, title, seeders, infoHash = hash) => row({ id, category: 1705, title, magnet: magma(infoHash), size: '2.00 GB', seeders, leechers: 0 });
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    if (url.hostname === 'v3-cinemeta.strem.io') return response({ meta: { name: 'Fargo', year: 2015 } });
    if (url.hostname === 'rutracker.ru') return response(`<html><head><title>Tracker :: RuTracker.RU</title></head><body><table>${
      seriesRow(1, 'Фарго / Fargo / 2 сезон / 1-10 серия из 10 (Мэтт Шекман) [2015, Драма, криминал, WEB-DLRip] MVO [LostFilm]', 5, secondHash)
    }${seriesRow(2, 'Фарго / Fargo / Сезон: 2, серия: 3 (из 10) [2015, Драма] MVO [LostFilm]', 2)
    }</table></body></html>`);
    throw Error(`URL inesperada: ${url}`);
  };
  const streams = await getStreams('series', 'tt123:2:3', fetcher, { providers: ['rutrackerru'], qualities: ['1080p', 'other'], languages: ['ruso'], sort: 'seeders', limit: 10 });
  assert.equal(streams.length, 1, 'solo el episodio suelto: el pack 1-10 se descarta');
  assert.equal(streams[0].infoHash, hash);
  assert.match(streams[0].title, /S02E03/);
});
