import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseBtsowSearchHtml, parseBtsowDetail, cleanBtsowTitle, queryBtsow } from '../addon/btsow.js';

const search = await readFile(new URL('./fixtures/btsow-search.html', import.meta.url), 'utf8');
const response = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const detailFor = (hash, extra = '') => `<html><body>
  <div class="magnet-link"><a href="magnet:?xt=urn:btih:${hash}&amp;dn=Severance.S02E10">磁力链接</a></div>
  <table>
    <tr><td>Torrent Hash</td><td>${hash}</td></tr>
    <tr><td>File Count</td><td>4</td></tr>
    ${extra || '<tr><td>Content Size</td><td>1.91GB</td></tr>'}
    <tr><td>Convert On</td><td>2025-05-04</td></tr>
  </table>
</body></html>`;

test('BTSOW limpia espacios de ancho cero y lee hash, tamaño y fecha de cada resultado', () => {
  const rows = parseBtsowSearchHtml(search);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map(row => row.hash), [
    '247578b98885adbb5072d9df66e1913300129714',
    '19d766af0ba70ab2e63add5bc978d4245d8b4e1d',
    '633c3dd1cafe4d6177ba2ce9f9cc09196128d08f',
    'bdd7c8feb73681af01eae32ba4545516c3928b7a'
  ]);
  // `&#8203;` (entidad) y el carácter literal se eliminan, y `_…_` se lee como separador.
  assert.equal(rows[0].name, 'www.Torrenting.com - Severance.S01E09.The.We.We.Are.1080p.HEVC.x265-MeGusta');
  assert.equal(rows[1].name, 'Severance S02E10 Cold Harbor 720p ATVP WEB-DL DDP5 1 Atmos H 264-FLUX[EZTVx.to].mkv');
  assert.equal(rows[1].size, 2050846884);
  assert.equal(rows[1].date, '2025-05-04');
  // La lista de búsquedas del encabezado no se cuela como resultado (no tiene enlace de ficha).
  assert.equal(rows.some(row => row.name.includes('SNOS-509')), false);
});

test('BTSOW lee el magnet y el tamaño real de la ficha y sanea entidades', () => {
  const detail = parseBtsowDetail(detailFor('19D766AF0BA70AB2E63ADD5BC978D4245D8B4E1D'));
  assert.equal(detail.hash, '19d766af0ba70ab2e63add5bc978d4245d8b4e1d');
  assert.equal(detail.size, 2050846884);
  assert.deepEqual(detail.trackers, []);
  // Sin magnet en la ficha no hay resultado: no se inventa un hash a partir de la ruta.
  assert.equal(parseBtsowDetail('<html><body>404</body></html>'), null);
  assert.equal(cleanBtsowTitle('_Severance_ &amp; Co. &quot;x&quot; &#39;y&#39;'), 'Severance & Co. "x" \'y\'');
});

test('BTSOW consulta /search/<texto>, filtra el ruido adulto antes de abrir fichas y genera el magnet', async () => {
  const calls = [];
  const fetcher = async raw => {
    const url = new URL(raw);
    calls.push(url);
    return response(url.pathname.startsWith('/magnet/detail/')
      ? detailFor(url.pathname.split('/').pop())
      : search);
  };
  const result = await queryBtsow(fetcher, 'series', { name: 'Severance', year: 2022 }, 2, 10, 'Severance S02E10');
  assert.equal(calls[0].pathname, '/search/Severance%20S02E10');
  // Solo la fila del episodio 10 pasa el filtro de título: el «SEX PACK» y el soundtrack no se abren.
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.slice(1).map(url => url.pathname), ['/magnet/detail/19d766af0ba70ab2e63add5bc978d4245d8b4e1d']);
  assert.equal(result.length, 1);
  assert.equal(result[0].source, 'BTSOW');
  assert.equal(result[0].name, 'Severance S02E10 Cold Harbor 720p ATVP WEB-DL DDP5 1 Atmos H 264-FLUX[EZTVx.to].mkv');
  assert.equal(result[0].size, 2050846884);
  assert.equal(result[0].seeders, undefined, 'BTSOW no publica seeders: no se inventan');
  assert.match(result[0].magnet, /^magnet:\?xt=urn:btih:19d766af0ba70ab2e63add5bc978d4245d8b4e1d/);
  assert.match(result[0].magnet, /tr=udp%3A%2F%2Ftracker\.opentrackr\.org/);
});

test('BTSOW descarta el material para adultos y no devuelve vacío si ninguna ficha entrega magnet', async () => {
  // Consulta adulta: ninguna fila pasa `matches` (y el «SEX PACK» además se marca como adulto),
  // así que no se abre ni una ficha.
  const adultCalls = [];
  const adultOnly = await queryBtsow(async raw => {
    const url = new URL(raw);
    adultCalls.push(url.pathname);
    return response(url.pathname.startsWith('/search') ? search : detailFor('19D766AF0BA70AB2E63ADD5BC978D4245D8B4E1D'));
  }, 'series', { name: 'Rocco Siffredi', year: 2022 }, 1, 1, 'Rocco Siffredi S01E01');
  assert.deepEqual(adultOnly, []);
  assert.deepEqual(adultCalls, ['/search/Rocco%20Siffredi%20S01E01']);

  // Lista válida pero fichas sin magnet: es un fallo de la fuente, no un «sin resultados».
  await assert.rejects(
    () => queryBtsow(async raw => response(new URL(raw).pathname.startsWith('/search') ? search : '<html>sin magnet</html>'),
      'series', { name: 'Severance', year: 2022 }, 2, 10, 'Severance S02E10'),
    /no reconocidas/i
  );
  // Un desafío de Cloudflare en la lista se registra como fallo aislado, no como vacío.
  await assert.rejects(
    () => queryBtsow(async () => response('<html><title>Just a moment...</title><body>Checking your browser</body></html>'),
      'movie', { name: 'Severance', year: 2020 }, 0, 0, 'Severance 2020'),
    /bloqueada|no reconocida/i
  );
});
