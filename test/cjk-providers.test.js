import test from 'node:test';
import assert from 'node:assert/strict';
import { getStreams } from '../addon/index.js';
import { parseDmhyRss, queryDmhy, dmhyBases, dmhyLanguageTags } from '../addon/providers/dmhy.js';
import {
  looseSize, parseTorrentsomeListHtml, parseTorrentsomeDetailHtml, queryTorrentsome,
  torrentsomeBases, torrentsomeLanguageTags
} from '../addon/torrentsome.js';
import { bt52Bases, parse52BtHtml, query52Bt } from '../addon/bt52.js';
import { selectStreams } from '../addon/stream-results.js';
import { languagesOf } from '../addon/languages.js';

const itemLanguages = (item, mediaTitle) => languagesOf(`${item.name || ''} ${item.languages || ''}`, mediaTitle);
import { episodeMatches, seasonNumbers } from '../addon/episodes.js';
import { runWithRequestContext } from '../addon/errors.js';

const H1 = '24f17fd09f4cabbef1fff37354ee14498569a15b';
const H2 = 'a'.repeat(40);
const H3 = 'b'.repeat(40);
const H4 = 'c'.repeat(40);
const H5 = 'd'.repeat(40);
const H6 = 'e'.repeat(40);
const htmlResponse = body => new Response(body, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

function dmhyItem({ title, hash = H2, category = '動畫', length = '', magnet = `magnet:?xt=urn:btih:${hash}` }) {
  return `<item>
    <title><![CDATA[${title}]]></title>
    <link>http://share.dmhy.org/topics/view/1_test.html</link>
    <pubDate>Thu, 10 Dec 2026 12:00:00 +0800</pubDate>
    <category>${category}</category>
    <enclosure url="${magnet.replace(/&/g, '&amp;')}&amp;dn=recortado" ${length ? `length="${length}" ` : ''}type="application/x-bittorrent" />
  </item>`;
}

const dmhyRss = items => `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>動漫花園資源網 - RSS</title>${items.join('\n')}</channel></rss>`;

test('DMHY: extrae magnet de <enclosure> con entidades, conserva tamaño real y nunca inventa seeders', () => {
  const items = parseDmhyRss(dmhyRss([
    dmhyItem({ title: '[LoliHouse] 中文名 / Sintel - 02 [WebRip 1080p HEVC-10bit AAC][简繁内封字幕]', length: '440401920' }),
    dmhyItem({ title: '[LoliHouse] 中文名 / Sintel - 02 [WebRip 1080p HEVC-10bit AAC][简繁内封字幕]', hash: H2 }),
    dmhyItem({ title: '[SubGroup] Sintel 01-12 [BDRip 1080p][CHT]', hash: H3, category: '季度全集' }),
    dmhyItem({ title: '[Manga] Sintel Vol.1 [CHS]', hash: H4, category: '漫畫' }),
    dmhyItem({ title: '[Music] Sintel OST [FLAC]', hash: H5, category: '音樂' }),
    dmhyItem({ title: '[RAW] Sintel - 02 [1080p]', hash: H6, category: 'RAW', magnet: 'magnet:?xt=urn:btih:ZZZ' })
  ]));
  assert.equal(items.length, 1);
  assert.equal(items[0].source, 'DMHY');
  assert.equal(items[0].hash, H2);
  assert.equal(items[0].size, 440401920);
  assert.equal(items[0].seeders, undefined);
  assert.match(items[0].magnet, new RegExp(`^magnet:\\?xt=urn:btih:${H2}&dn=`));
  assert.doesNotMatch(items[0].magnet, /dn=recortado/);
  // Subtítulos chinos ≠ audio chino.
  assert.equal(items[0].languages, '[Sub Chinese]');
  assert.deepEqual(itemLanguages(items[0], 'Sintel'), ['unknown']);
});

test('DMHY: sin length usa «File size : …» de MediaInfo y omite tamaño si no consta', () => {
  const withMediaInfo = `<item><title><![CDATA[[Group] Sintel [BDRip 1080p][CHT]]]></title>
    <category>動畫</category>
    <description><![CDATA[General\nFile size : 412 MiB\nDuration : 14mn]]></description>
    <enclosure url="magnet:?xt=urn:btih:${H3}&amp;dn=x" type="application/x-bittorrent" /></item>`;
  const withoutSize = dmhyItem({ title: '[Group] Sintel [BDRip 720p][CHS]', hash: H4 });
  const items = parseDmhyRss(dmhyRss([withMediaInfo, withoutSize]));
  assert.equal(items[0].size, 412 * 1024 ** 2);
  assert.equal('size' in items[1], false);
  assert.equal(items[1].seeders, undefined);
});

test('DMHY: etiqueta doblaje chino solo cuando se declara y acepta solo bases HTTPS', () => {
  assert.equal(dmhyLanguageTags('[Fansub] Obra - 01 [CHT&CHS][1080p]'), '[Sub Chinese]');
  assert.equal(dmhyLanguageTags('[Fansub] Obra - 01 [BIG5][繁體]'), '[Sub Chinese]');
  assert.equal(dmhyLanguageTags('[Fansub] Obra - 01 [国配][1080p]'), '[Chinese]');
  // Un override `http://` explícito queda desactivado: nunca se degrada TLS ni se ignora en silencio.
  assert.deepEqual(dmhyBases({ DMHY_BASE_URL: 'http://share.dmhy.org' }), []);
  assert.deepEqual(dmhyBases({ DMHY_BASE_URL: 'https://dmhy.example/' }), ['https://dmhy.example']);
});

test('DMHY: consulta sort_id=2, excluye packs de rango y valida episodio, 第N季 y prefijo CJK+romaji', async () => {
  const calls = [];
  const meta = { name: 'Sintel', year: 2026, genres: ['Animation'] };
  const fetcher = async raw => {
    const url = new URL(raw);
    calls.push(url);
    return new Response(dmhyRss([
      dmhyItem({ title: '[LoliHouse] 新名 / Sintel - 02 [WebRip 1080p HEVC-10bit AAC][简繁内封字幕]', hash: H2 }),
      dmhyItem({ title: '[LoliHouse] Sintel - 03 [WebRip 1080p][CHT]', hash: H3 }),
      dmhyItem({ title: '[LoliHouse] 新名 / Sintel 第二季 - 02 [1080p][CHT]', hash: H4 }),
      dmhyItem({ title: '[LoliHouse] Sintel 01-12 [1080p][CHT]', hash: H5 }),
      dmhyItem({ title: '[LoliHouse] Sintel 2 - 02 [1080p][CHT]', hash: H6 }),
      dmhyItem({ title: '[LoliHouse] Otra Obra Sintel - 02 [1080p][CHT]', hash: H1 })
    ]), { headers: { 'Content-Type': 'application/rss+xml' } });
  };
  const items = await queryDmhy(fetcher, 'series', meta, 1, 2, 'Sintel S01E02');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].hostname, 'share.dmhy.org');
  assert.equal(calls[0].searchParams.get('keyword'), 'Sintel');
  assert.equal(calls[0].searchParams.get('sort_id'), '2');
  assert.equal(calls[0].searchParams.get('team_id'), '0');
  assert.equal(calls[0].searchParams.get('order'), 'date-desc');
  assert.deepEqual(items.map(i => i.hash), [H2]);
  assert.equal(items[0].verified, true);

  // Temporada 2: «Sintel 第二季 - 02» pasa y «Sintel - 02» (sin temporada) queda fuera.
  calls.length = 0;
  const s2 = await queryDmhy(fetcher, 'series', meta, 2, 2, 'Sintel S02E02');
  assert.deepEqual(s2.map(i => i.hash), [H4]);
});

test('DMHY: no consulta obras no animadas y no trata mantenimiento/anti-bot como vacío', async () => {
  let calls = 0;
  const fetcher = async () => { calls++; return htmlResponse('<html><body>Just a moment...</body></html>'); };
  assert.deepEqual(await queryDmhy(fetcher, 'movie', { name: 'Striking Rescue', year: 2024, genres: ['Action'] }, 0, 0, 'Striking Rescue'), []);
  assert.equal(calls, 0);
  await assert.rejects(
    queryDmhy(fetcher, 'movie', { name: 'Sintel', year: 2010, genres: ['Animation'] }, 0, 0, 'Sintel'),
    SyntaxError
  );
  await assert.rejects(
    queryDmhy(async () => Response.json({ items: [] }), 'movie', { name: 'Sintel', year: 2010, genres: ['Animation'] }, 0, 0, 'Sintel'),
    SyntaxError
  );
});

function tsRow({ id, category = '해외영화', title, size = '1.80GB', date = '12.09', views = '2,097', href = null }) {
  return `<div class="topic-item flex border-b">
    <div class="hidden md:block w-12 text-center">1</div>
    <div class="flex-auto min-w-0">
      <a href="${href || `/v/${id}`}" title="${title}" class="block truncate"><span class="text-sky-600">[${category}]</span> ${title}</a>
      <div class="text-xs">조회수 ${views}</div>
    </div>
    <div class="w-20 text-right">${size}</div>
    <div class="w-16 text-right">${date}</div>
  </div>`;
}

const tsDetail = ({ hash = H1, declared = H1.toUpperCase(), title = '스트라이킹 레스큐 Striking.Rescue.2024.1080p.WEB-DL.H264.AAC [자막]', size = '1.80GB', smi = false } = {}) => `<!doctype html>
<html lang="ko"><head><title>${title} - 토렌트썸</title></head><body>
<h1 class="text-base font-bold">${title}</h1>
<div>Info Hash: ${declared}</div>
<div>Total Size: ${size}</div>
<div>조회수 2,097</div>
<a class="ml-3" href="magnet:?xt=urn:btih:${hash}&amp;tr=https%3A%2F%2Ftracker.example%2Fannounce&amp;dn=ignored">Magnet</a>
${smi ? '<div class="file">Striking.Rescue.2024.KORSUB.smi</div>' : ''}
<a href="/topic/download/312468">torrent</a>
</body></html>`;

test('Torrentsome: parsea tarjetas anidadas, tamaños «2.71G» y no confunde visitas con seeders', () => {
  assert.equal(looseSize('2.71G'), Math.round(2.71 * 1024 ** 3));
  assert.equal(looseSize('827.1MB'), Math.round(827.1 * 1024 ** 2));
  assert.equal(looseSize('2,097'), 2097); // helper numérico; nunca se usa sobre visitas
  const rows = parseTorrentsomeListHtml(`<html><body>
    ${tsRow({ id: 312468, title: '스트라이킹 레스큐 Striking.Rescue.2024.1080p.WEB-DL.H264.AAC [자막]', size: '2.71G' })}
    ${tsRow({ id: 900, category: '만화', title: 'Striking Rescue Comic', href: 'https://evil.example/v/900' })}
  </body></html>`);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, '312468');
  assert.equal(rows[0].path, '/v/312468');
  assert.equal(rows[0].category, '해외영화');
  assert.equal(rows[0].size, Math.round(2.71 * 1024 ** 3));
  assert.equal(rows[0].seeders, undefined);
  assert.equal(rows[1].path, '/v/900'); // href externo jamás se navega: solo queda el ID local
});

test('Torrentsome: ficha exige magnet BTIH coherente con Info Hash y lee h1/tamaño/.smi', () => {
  const ok = parseTorrentsomeDetailHtml(tsDetail({ smi: true }));
  assert.equal(ok.hash, H1);
  assert.equal(ok.size, Math.round(1.80 * 1024 ** 3));
  assert.match(ok.title, /Striking\.Rescue\.2024/);
  assert.equal(ok.koreanSubtitleFile, true);
  assert.deepEqual(ok.trackers, ['https://tracker.example/announce']);
  assert.equal(parseTorrentsomeDetailHtml(tsDetail({ declared: H2 })), null);
  assert.equal(parseTorrentsomeDetailHtml('<html><h1 class="text-base">Sin magnet</h1></html>'), null);
  assert.throws(() => parseTorrentsomeDetailHtml('<html>Just a moment... cf-chl</html>'), SyntaxError);
});

test('Torrentsome: distingue subtítulos coreanos ([자막], KORSUB, .smi) de doblaje (한국어더빙)', () => {
  assert.equal(torrentsomeLanguageTags('Movie.2024.1080p [자막]', '해외영화'), '[Sub Korean]');
  assert.equal(torrentsomeLanguageTags('Movie.2024.KORSUB.1080p', '해외영화'), '[Sub Korean]');
  assert.equal(torrentsomeLanguageTags('Movie.2024.1080p', '해외영화', { koreanSubtitleFile: true }), '[Sub Korean]');
  assert.equal(torrentsomeLanguageTags('Movie.2024.1080p 한국어더빙', '해외영화'), '[Korean]');
  assert.equal(torrentsomeLanguageTags('Movie.2024.1080p 더빙', '해외영화'), '[Korean]');
  assert.equal(torrentsomeLanguageTags('국내영화.2024.1080p', '한국영화'), '[Korean]');
  assert.equal(torrentsomeLanguageTags('Movie.2024.1080p', '해외영화'), '');
  assert.deepEqual(itemLanguages({ name: 'Movie.2024.KORSUB.1080p', languages: '[Sub Korean]' }, 'Movie'), ['unknown']);
  assert.deepEqual(itemLanguages({ name: 'Movie.2024.한국어더빙.1080p', languages: '[Korean]' }, 'Movie'), ['coreano']);
});

test('Torrentsome: filtra ruido OR y categorías no vídeo antes de abrir fichas; solo mismo origen y HTTPS', async () => {
  const calls = [];
  const meta = { name: 'Striking Rescue', year: 2024, genres: ['Action'] };
  const fetcher = async raw => {
    const url = new URL(raw);
    calls.push(url.href);
    if (url.pathname === '/search/index') {
      assert.equal(url.searchParams.get('keywords'), 'Striking Rescue 2024');
      assert.equal(url.searchParams.get('search_type'), '0');
      assert.equal(url.searchParams.get('order'), 'time');
      return htmlResponse(`<html><title>토렌트썸</title><body>
        ${tsRow({ id: 1, title: 'Cave.Rescue.2022.1080p.WEB-DL' })}
        ${tsRow({ id: 2, category: '음악', title: 'Striking.Rescue.2024.OST' })}
        ${tsRow({ id: 3, category: '만화', title: 'Striking.Rescue.2024.Comic' })}
        ${tsRow({ id: 4, category: '19+', title: 'Striking.Rescue.2024.Adult' })}
        ${tsRow({ id: 5, title: 'Striking.Rescue.2022.1080p' })}
        ${tsRow({ id: 312468, title: '스트라이킹 레스큐 Striking.Rescue.2024.1080p.WEB-DL.H264.AAC [자…', size: '1.7GB', href: 'https://evil.example/v/312468' })}
      </body></html>`);
    }
    assert.equal(url.href, 'https://torrentsome276.com/v/312468');
    return htmlResponse(tsDetail({ title: '스트라이킹 레스큐 Striking.Rescue.2024.1080p.WEB-DL.H264.AAC [자막]', size: '1.80GB' }));
  };
  const items = await queryTorrentsome(fetcher, 'movie', 'Striking Rescue 2024', { type: 'movie', meta, season: 0, episode: 0 });
  assert.deepEqual(calls, ['https://torrentsome276.com/search/index?keywords=Striking+Rescue+2024&search_type=0&order=time&page=1', 'https://torrentsome276.com/v/312468']);
  assert.equal(items.length, 1);
  assert.equal(items[0].hash, H1);
  assert.match(items[0].name, /\[자막\]$/);
  assert.equal(items[0].size, Math.round(1.80 * 1024 ** 3));
  assert.equal(items[0].seeders, undefined);
  assert.equal(items[0].languages, '[Sub Korean]');
  assert.deepEqual(torrentsomeBases({ TORRENTSOME_BASE_URL: 'http://torrentsome276.com' }), []);
  assert.equal(torrentsomeBases({ TORRENTSOME_BASE_URL: 'https://torrentsome277.com' })[0], 'https://torrentsome277.com');
});

test('Torrentsome: acota a 4 fichas elegibles y exige SxxEyy en series coreanas/occidentales', async () => {
  const list = [11, 12, 13, 14, 15, 16].map(n =>
    tsRow({ id: n, category: '해외드라마', title: `Example.S01E0${n - 10}.1080p.WEB-DL [자체자막]` })
  ).join('');
  const details = [];
  const fetcher = async raw => {
    const url = new URL(raw);
    if (url.pathname === '/search/index') return htmlResponse(`<html><title>토렌트썸</title>${list}</html>`);
    details.push(url.pathname);
    const ep = url.pathname.split('/').pop();
    return htmlResponse(tsDetail({ hash: String(ep).padStart(40, '0'), declared: String(ep).padStart(40, '0'), title: `Example.S01E0${Number(ep) - 10}.1080p [자체자막]` }));
  };
  const items = await queryTorrentsome(fetcher, 'series', 'Example S01E02', {
    type: 'series', meta: { name: 'Example', genres: ['Drama'] }, season: 1, episode: 2
  });
  assert.ok(details.length <= 4);
  // La ficha de otro episodio (S01E01, S01E03…) se descarta tras leerla.
  assert.equal(items.length, 1);
  assert.match(items[0].name, /S01E02/);
  assert.equal(items[0].seeders, undefined);
});

test('Torrentsome: «검색결과 0개» es vacío válido y mantenimiento/esquema erróneo es fallo', async () => {
  const empty = await queryTorrentsome(async () => htmlResponse('<html><title>토렌트썸</title><body>검색결과 0개</body></html>'), 'movie', 'Sintel 2010', {});
  assert.deepEqual(empty, []);
  await assert.rejects(queryTorrentsome(async () => htmlResponse('<html><h1>Maintenance</h1></html>'), 'movie', 'Sintel 2010', {}), SyntaxError);
  await assert.rejects(queryTorrentsome(async () => Response.json({}), 'movie', 'Sintel 2010', {}), SyntaxError);
});

function btCard({ hash = H2, category = 'Video', title = 'Striking.Rescue.2024.1080p.WEB-DL.H264.AAC', size = '1.80 GB', extra = '' }) {
  return `<article class="resource-card">
    <h3 class="title"><a href="/hash/${hash}"><span class="tag">【${category}】</span>${title}</a></h3>
    <div class="meta"><span>Added：2026-12-09</span><span>Size：${size}</span><span>Files：1</span></div>
    ${extra}
  </article>`;
}

test('52BT: extrae BTIH de /hash/<40hex>, quita etiqueta de categoría y filtra no-vídeo/adulto', () => {
  const items = parse52BtHtml(`<html><title>52BT</title><body>
    ${btCard({ hash: H2 })}
    ${btCard({ hash: H2, title: 'Duplicado mismo hash' })}
    ${btCard({ hash: H3, category: 'Music', title: 'Striking.Rescue.2024.OST.FLAC', size: '300 MB' })}
    ${btCard({ hash: H4, category: 'Software', title: 'Striking.Rescue.Player.2024', size: '80 MB' })}
    ${btCard({ hash: H5, category: 'Video', title: 'JAV Striking.Rescue.2024' })}
    ${btCard({ hash: H6, category: '影视', title: 'Striking.Rescue.2024.中字.720p', size: '2.1GB' })}
    <article class="resource-card"><a href="/hash/NOESUNHASH">Inválido</a></article>
  </body></html>`);
  assert.deepEqual(items.map(i => i.hash), [H2, H6]);
  assert.equal(items[0].source, '52BT');
  assert.equal(items[0].name, 'Striking.Rescue.2024.1080p.WEB-DL.H264.AAC');
  assert.equal(items[0].size, Math.round(1.80 * 1024 ** 3));
  assert.equal(items[0].seeders, undefined);
  assert.match(items[0].magnet, new RegExp(`^magnet:\\?xt=urn:btih:${H2}&dn=`));
  assert.equal(items[1].languages, '[Sub Chinese]');
});

test('52BT: usa search-<slug>-1-2-1.html?lang=en, rota espejo ante 500/Internal Server Error y corta en timeout', async () => {
  const calls = [];
  const items = await query52Bt(async raw => {
    const url = new URL(raw);
    calls.push(url);
    if (url.hostname === '7e1o9rbz.529075.xyz') return new Response('Internal Server Error', { status: 500 });
    return htmlResponse(`<html><title>52BT</title>${btCard({ hash: H2, title: 'Example S01 1080p' })}</html>`);
  }, 'series', 'Example S01E02');
  assert.equal(items.length, 1);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].protocol, 'https:');
  assert.equal(calls[0].pathname, '/search-example-1-2-1.html');
  assert.equal(calls[0].searchParams.get('lang'), 'en');
  assert.equal(calls[1].hostname, 'is290ll2.529075.xyz');

  // 200 con «Internal Server Error» o anti-bot tampoco cuenta como vacío válido.
  await assert.rejects(
    query52Bt(async () => htmlResponse('<html><body><h1>Internal Server Error</h1></body></html>'), 'movie', 'Sintel 2010', {
      BT52_BASE_URL: 'https://only.529075.xyz', BT52_BASE_URLS: 'https://only.529075.xyz'
    }),
    SyntaxError
  );
  await assert.rejects(
    query52Bt(async () => htmlResponse('<html><h1>Maintenance</h1></html>'), 'movie', 'Sintel 2010', {
      BT52_BASE_URLS: 'https://only.529075.xyz'
    }),
    SyntaxError
  );

  let timeoutCalls = 0;
  const controller = new AbortController();
  await assert.rejects(runWithRequestContext({ signal: controller.signal, deadlineAt: Date.now() + 1000 }, () =>
    query52Bt(async () => {
      timeoutCalls++;
      const err = new Error('The operation timed out');
      err.name = 'TimeoutError';
      throw err;
    }, 'movie', 'Sintel 2010', { BT52_BASE_URLS: 'https://one.529075.xyz,https://two.529075.xyz' })
  ), error => error?.code === 'UPSTREAM_TIMEOUT' && error?.status === 504);
  assert.equal(timeoutCalls, 1);
});

test('52BT: respeta espejos configurados (máx. 3, solo HTTPS) y reconoce página vacía propia', async () => {
  assert.deepEqual(bt52Bases({ BT52_BASE_URLS: 'http://inseguro.example, https://uno.example/, https://dos.example' }), [
    'https://uno.example', 'https://dos.example'
  ]);
  assert.deepEqual(bt52Bases({}), ['https://7e1o9rbz.529075.xyz', 'https://is290ll2.529075.xyz']);
  const calls = [];
  const empty = await query52Bt(async raw => {
    calls.push(String(raw));
    return htmlResponse('<html lang="en"><title>Search - 52BT</title><div class="resource-list">No results found</div></html>');
  }, 'movie', 'Sintel 2010', { BT52_BASE_URL: 'https://mirror.example' });
  assert.deepEqual(empty, []);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^https:\/\/mirror\.example\/search-sintel-2010-1-2-1\.html\?lang=en$/);
});

test('extremo a extremo: getStreams integra los 3 orígenes, filtra año/episodio y no filtra KORSUB/CHT como doblaje', async t => {
  await t.test('Torrentsome KORSUB no pasa filtro de audio coreano pero sí entrega el magnet', async () => {
    const fetcher = async raw => {
      const url = new URL(raw);
      if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Striking Rescue', year: 2024, genres: ['Action'] } });
      if (url.pathname === '/search/index') return htmlResponse(`<html><title>토렌트썸</title>${tsRow({ id: 312468, title: 'Striking.Rescue.2024.KORSUB.1080p.WEB-DL' })}</html>`);
      if (url.pathname === '/v/312468') return htmlResponse(tsDetail({ title: 'Striking.Rescue.2024.KORSUB.1080p.WEB-DL' }));
      throw new Error(`URL inesperada: ${url}`);
    };
    const all = await getStreams('movie', 'tt0000001', fetcher, { providers: ['torrentsome'], languages: ['coreano', 'ingles', 'unknown'] });
    assert.equal(all.length, 1);
    assert.equal(all[0].infoHash, H1);
    assert.doesNotMatch(all[0].title, /Coreano/);
    const onlyKorean = await getStreams('movie', 'tt0000001', fetcher, { providers: ['torrentsome'], languages: ['coreano'] });
    assert.deepEqual(onlyKorean, []);
  });

  await t.test('DMHY CHT marca subtítulo chino sin inventar audio chino', async () => {
    const fetcher = async raw => {
      const url = new URL(raw);
      if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Sintel', year: 2026, genres: ['Animation'] } });
      if (url.hostname === 'share.dmhy.org') {
        return new Response(dmhyRss([
          dmhyItem({ title: '[LoliHouse] 新名 / Sintel - 02 [1080p][CHT]', hash: H2 }),
          dmhyItem({ title: '[LoliHouse] 新名 / Sintel - 02 [1080p][国配]', hash: H3 })
        ]), { headers: { 'Content-Type': 'application/rss+xml' } });
      }
      throw new Error(`URL inesperada: ${url}`);
    };
    const chineseAudio = await getStreams('series', 'tt0000002:1:2', fetcher, { providers: ['dmhy'], languages: ['chino'] });
    assert.deepEqual(chineseAudio.map(s => s.infoHash), [H3]);
    const anyAudio = await getStreams('series', 'tt0000002:1:2', fetcher, { providers: ['dmhy'], languages: ['chino', 'unknown'] });
    assert.equal(anyAudio.length, 2);
  });

  await t.test('52BT descarta otro año y otra película en selectStreams', async () => {
    const fetcher = async raw => {
      const url = new URL(raw);
      if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Striking Rescue', year: 2024, genres: ['Action'] } });
      if (url.hostname === '7e1o9rbz.529075.xyz') {
        return htmlResponse(`<html><title>52BT</title>
          ${btCard({ hash: H2, title: 'Striking.Rescue.2024.1080p.WEB-DL' })}
          ${btCard({ hash: H3, title: 'Striking.Rescue.2022.1080p.WEB-DL' })}
          ${btCard({ hash: H4, title: 'Cave.Rescue.2024.1080p.WEB-DL' })}
        </html>`);
      }
      throw new Error(`URL inesperada: ${url}`);
    };
    const streams = await getStreams('movie', 'tt0000003', fetcher, { providers: ['bt52'], languages: ['unknown'] });
    assert.deepEqual(streams.map(s => s.infoHash), [H2]);
  });
});

test('temporadas CJK/coreanas y tamaños sueltos no rompen selectStreams sin seeders', () => {
  assert.deepEqual(seasonNumbers('Obra 第二季 - 02 [1080p]'), [2]);
  assert.deepEqual(seasonNumbers('Obra 第十二季 - 02 [1080p]'), [12]);
  assert.deepEqual(seasonNumbers('Obra 第十季 [1080p]'), [10]);
  assert.deepEqual(seasonNumbers('Obra 시즌 2 E02 1080p'), [2]);
  assert.deepEqual(seasonNumbers('一二三四 Obra - 02'), []);
  assert.equal(episodeMatches('[Fansub] 新名 / Obra - 第十二集 [1080p]', 1, 12), true);
  assert.equal(episodeMatches('Obra 제2화 1080p', 1, 2), true);
  assert.equal(episodeMatches('Obra 제3화 1080p', 1, 2), false);
  const streams = selectStreams([
    { name: 'Example 2024 1080p', hash: H1, languages: '[Sub Korean]' },
    { name: 'Example 2024 720p', hash: H2, languages: '[Korean]' }
  ], { meta: { name: 'Example' }, type: 'movie', config: { languages: ['coreano'], qualities: ['720p', '1080p'], limit: 10 } });
  assert.deepEqual(streams.map(s => s.infoHash), [H2]);
});
