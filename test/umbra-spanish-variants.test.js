import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audioLanguageLabel } from '../addon/language-codes.js';
import { languagesOf, normalizarIdiomaUmbra } from '../addon/languages.js';
import { parseDivxTotalDetail, parseEliteTorrentDetail } from '../addon/spanish.js';
import { idiomaDePista, idiomasDePistas, sinVariante, tieneVarianteExplicita } from '../addon/umbra-audio.js';
import { clasificarBorrador, faltantesEnPayload } from '../addon/umbra-borradores.js';
import { deducirOrigen, deducirProcesado, extraerTecnicaDeNombre, malaCalidad } from '../addon/umbra-release.js';
import { rankTorrents } from '../addon/umbra-aportar.js';
import { audioLabel } from '../addon/spinflix-bot.js';
import { findTorrent, idiomasEn, runAportarApi } from '../scripts/umbra-aportar-api.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const pista = (language, title = '') => ({ kind: 'audio', language, title });

const json = (body, status = 200) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: () => null },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
});

test('languagesOf detecta todas las variantes Dual-Lat, Dual-Cast, Castellano, Latino y Español sin omisiones', () => {
  const positivos = [
    ['Avatar.2009.1080p.Dual-Lat.mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.Dual-Cast.mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.Dual-Cas.mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.DualLat.mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.DualCast.mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.DualCas.mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.Dual-LA.mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.Dual-MX.mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.Dual-419.mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.Dual-Lat-Cast.mkv', 'Avatar', ['latino', 'castellano']],
    ['Avatar.2009.1080p.Dual-Cast-Lat.mkv', 'Avatar', ['castellano', 'latino']],
    ['Avatar.2009.1080p.Dual-Lat+Eng.mkv', 'Avatar', ['latino', 'ingles']],
    ['Avatar.2009.1080p.Dual-Cast+Ing.mkv', 'Avatar', ['castellano', 'ingles']],
    ['Avatar.2009.1080p.Cast-Lat.mkv', 'Avatar', ['castellano', 'latino']],
    ['Avatar.2009.1080p.Lat-Cast.mkv', 'Avatar', ['latino', 'castellano']],
    ['Avatar.2009.1080p.Castizo.mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.Ibérico.mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.Peninsular.mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.Castellano.Neutro.mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.Latinoamérica.mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.Español.Neutro.mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.Spanish.(LA).1080p.mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.Spanish.(MX).1080p.mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.Spanish.(419).1080p.mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.Spanish.(Neutral).1080p.mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.Spanish.(ES).1080p.mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.Spanish.(ESP).1080p.mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.[ES-419].mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.[ES-ES].mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.[ES-LA].mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.[ES-MX].mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.[Dual-Lat].mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.[Dual-Cast].mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.[SPL].mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.[SCA].mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.[ESPA].mkv', 'Avatar', ['espanol']],
    ['Avatar.2009.1080p.Cast.5.1.mkv', 'Avatar', ['castellano']],
    ['Avatar.2009.1080p.Lat.AC3.mkv', 'Avatar', ['latino']],
    ['Avatar.2009.1080p.Cas.DTS.mkv', 'Avatar', ['castellano']],
    ['EspaÃ±ol.Latino.2024.1080p.mkv', 'EspaÃ±ol Latino', ['latino']],
    ['La.casa.de.papel.S01E01.1080p.Dual-Lat.mkv', 'La casa de papel', ['latino']],
    ['La.casa.de.papel.S01E01.1080p.Dual-Cast.mkv', 'La casa de papel', ['castellano']]
  ];

  for (const [nombre, titulo, esperados] of positivos) {
    const langs = languagesOf(nombre, titulo);
    for (const esp of esperados) assert.ok(langs.includes(esp), `${nombre}: esperaba ${esp}, obtuvo ${JSON.stringify(langs)}`);
    const enArchivos = idiomasEn([nombre]);
    for (const esp of esperados) assert.ok(enArchivos.includes(esp), `idiomasEn(${nombre}): esperaba ${esp}, obtuvo ${JSON.stringify(enArchivos)}`);
  }
});

test('cero falsos positivos: no español, subtítulos, negaciones y reparto inglés nunca pasan como español', () => {
  const falsos = [
    ['Avatar.2009.1080p.English.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Inglés.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Dual.Eng.Fra.mkv', 'Avatar'],
    ['Avatar.2009.1080p.VOSE.mkv', 'Avatar'],
    ['Avatar.2009.1080p.VOSE.Latino.mkv', 'Avatar'],
    ['Avatar.2009.1080p.VOSE.Castellano.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Subtitulado.Latino.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Subtitulado.Castellano.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Subs.Español.Latino.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Dual-Lat.Subs.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Dual-Cast.Subs.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Cast.Subs.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Lat.Subs.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Cas.Subs.mkv', 'Avatar'],
    ['Avatar.2009.1080p.No.Latino.mkv', 'Avatar'],
    ['Avatar.2009.1080p.No.Castellano.mkv', 'Avatar'],
    ['Avatar.2009.1080p.No.Dual-Lat.mkv', 'Avatar'],
    ['Avatar.2009.1080p.No.Dual-Cast.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Sin.Dual-Lat.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Sin.Dual-Cast.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Full.Cast.Commentary.mkv', 'Avatar'],
    ['Avatar.2009.1080p.All-Star.Cast.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Original.Cast.mkv', 'Avatar'],
    ['Avatar.2009.1080p.Ensemble.Cast.mkv', 'Avatar'],
    ['Cast.Away.2000.1080p.BluRay.mkv', 'Cast Away'],
    ['The.Spanish.Prisoner.1997.1080p.mkv', 'The Spanish Prisoner'],
    ['The.Spanish.Princess.2022.1080p.mkv', 'The Spanish Princess'],
    ['The.French.Dispatch.2021.1080p.AMZN.WEBRip.mkv', 'The French Dispatch'],
    ['The.Italian.Job.2003.1080p.BluRay.mkv', 'The Italian Job'],
    ['The.Latin.Teacher.2024.1080p.mkv', 'The Latin Teacher'],
    ['Latin.Mass.2021.1080p.mkv', 'Latin Mass'],
    ['Casino.1995.1080p.mkv', 'Casino'],
    ['Castle.2009.S01E01.1080p.mkv', 'Castle'],
    ['Show.S01E01.Cast.Away.1080p.mkv', 'Show']
  ];

  for (const [nombre, titulo] of falsos) {
    const langs = languagesOf(nombre, titulo);
    assert.deepEqual(langs.filter(id => ['latino', 'castellano', 'espanol'].includes(id)), [], `FP languagesOf en ${nombre}: ${JSON.stringify(langs)}`);
    const enArchivos = idiomasEn([nombre]);
    assert.deepEqual(enArchivos.filter(id => ['latino', 'castellano', 'espanol'].includes(id)), [], `FP idiomasEn en ${nombre}: ${JSON.stringify(enArchivos)}`);
  }
});

test('audioLanguageLabel distingue códigos regionales y dual sin falsos positivos en códigos ambiguos', () => {
  assert.equal(audioLanguageLabel('es-419'), 'Latin Spanish');
  assert.equal(audioLanguageLabel('es-la'), 'Latin Spanish');
  assert.equal(audioLanguageLabel('es-mx'), 'Latin Spanish');
  assert.equal(audioLanguageLabel('spa-lat'), 'Latin Spanish');
  assert.equal(audioLanguageLabel('esp-mx'), 'Latin Spanish');
  assert.equal(audioLanguageLabel('espa-la'), 'Latin Spanish');
  assert.equal(audioLanguageLabel('spl'), 'Latin Spanish');
  assert.equal(audioLanguageLabel('snl'), 'Latin Spanish');
  assert.equal(audioLanguageLabel('dual-la'), 'Latin Spanish');
  assert.equal(audioLanguageLabel('dual-mx'), 'Latin Spanish');
  assert.equal(audioLanguageLabel('dual-419'), 'Latin Spanish');
  assert.equal(audioLanguageLabel('dual-neutro'), 'Latin Spanish');

  assert.equal(audioLanguageLabel('es-es'), 'Castilian Spanish');
  assert.equal(audioLanguageLabel('es-cas'), 'Castilian Spanish');
  assert.equal(audioLanguageLabel('es-cast'), 'Castilian Spanish');
  assert.equal(audioLanguageLabel('spa-es'), 'Castilian Spanish');
  assert.equal(audioLanguageLabel('espa-cast'), 'Castilian Spanish');
  assert.equal(audioLanguageLabel('sca'), 'Castilian Spanish');
  assert.equal(audioLanguageLabel('dual-cas'), 'Castilian Spanish');
  assert.equal(audioLanguageLabel('dual-cast'), 'Castilian Spanish');
  assert.equal(audioLanguageLabel('dual-castizo'), 'Castilian Spanish');

  // Códigos ambiguos de 2 letras sueltos no deben clasificarse automáticamente.
  assert.equal(audioLanguageLabel('lat'), '');
  assert.equal(audioLanguageLabel('la'), '');
  assert.equal(audioLanguageLabel('cas'), '');
});

test('umbra-audio resuelve pistas Dual-Lat/Castellano/Latino/Español y bloquea subtítulos, negaciones y reparto inglés', () => {
  assert.equal(idiomaDePista(pista('spa', 'Dual-Lat')), 'latino');
  assert.equal(idiomaDePista(pista('spa', 'Dual-Cast')), 'castellano');
  assert.equal(idiomaDePista(pista('spa', 'Castellano Neutro')), 'castellano');
  assert.equal(idiomaDePista(pista('spa', 'Latino Neutro')), 'latino');
  assert.equal(idiomaDePista(pista('spa', 'Español Neutro')), 'latino');
  assert.equal(idiomaDePista(pista('spa', 'Castizo')), 'castellano');
  assert.equal(idiomaDePista(pista('spa', 'Ibérico')), 'castellano');
  assert.equal(idiomaDePista(pista('spa', 'Peninsular')), 'castellano');
  assert.equal(idiomaDePista(pista('und', 'Dual-Lat')), 'latino');
  assert.equal(idiomaDePista(pista('und', 'Dual-Cast')), 'castellano');
  assert.equal(idiomaDePista(pista('und', 'Dual-Cas')), 'castellano');
  assert.equal(idiomaDePista(pista('und', 'Castellano Neutro')), 'castellano');
  assert.equal(idiomaDePista(pista('und', 'Latino Neutro')), 'latino');
  assert.equal(idiomaDePista(pista('spa', 'Latino / Castellano')), 'espanol');

  // Falsos positivos bloqueados.
  assert.equal(idiomaDePista(pista('und', 'No Latino')), null);
  assert.equal(idiomaDePista(pista('und', 'Sin Castellano')), null);
  assert.equal(idiomaDePista(pista('und', 'Subtitulado Latino')), null);
  assert.equal(idiomaDePista(pista('und', 'VOSE Latino')), null);
  assert.equal(idiomaDePista(pista('und', 'Full Cast Commentary')), null);
  assert.equal(idiomaDePista(pista('und', 'Cast Away')), null);
  assert.equal(idiomaDePista(pista('und', 'Latin')), null);
  assert.equal(idiomaDePista(pista('und', 'Latin Mass')), null);
  assert.equal(idiomaDePista(pista('spa', 'No Latino')), 'otro');
  assert.equal(idiomaDePista(pista('spa', 'Sin Castellano')), 'otro');
  assert.equal(idiomaDePista(pista('spa', 'Subtitulado Latino')), 'otro');
  assert.equal(idiomaDePista(pista('spa', 'Solo subtítulos Español')), 'otro');
  assert.equal(idiomaDePista(pista('spa', 'VOSE Castellano')), 'otro');
  assert.equal(idiomaDePista(pista('spa', 'Full Cast')), 'otro');
  assert.equal(idiomaDePista(pista('spa', 'Cast Away')), 'otro');
  assert.equal(idiomaDePista(pista('por', 'Latino')), 'portugues');
  assert.equal(idiomaDePista(pista('eng', 'Latin')), 'ingles');

  assert.deepEqual(idiomasDePistas([pista('spa', 'Subtitulado Latino')]), { idiomas: [], completo: true });
  assert.equal(tieneVarianteExplicita(['latino']), true);
  assert.equal(tieneVarianteExplicita([{ id: 'castellano' }]), true);
  assert.equal(tieneVarianteExplicita(['espanol']), false);
  assert.equal(sinVariante(['espanol']), true);
  assert.equal(sinVariante([{ id: 'espanol' }, { id: 'latino' }]), false);
});

test('normalizarIdiomaUmbra, borradores, release, rankTorrents y audioLabel cubren todas las variantes', () => {
  assert.equal(normalizarIdiomaUmbra('Dual-Lat'), 'latino');
  assert.equal(normalizarIdiomaUmbra('Dual-Cast'), 'castellano');
  assert.equal(normalizarIdiomaUmbra('Castizo'), 'castellano');
  assert.equal(normalizarIdiomaUmbra('Latinoamérica'), 'latino');
  assert.equal(normalizarIdiomaUmbra('Español Neutro'), 'latino');
  assert.equal(normalizarIdiomaUmbra('Español (España)'), 'castellano');
  assert.equal(normalizarIdiomaUmbra('Español (MX)'), 'latino');
  assert.equal(normalizarIdiomaUmbra('Español (LA)'), 'latino');
  assert.equal(normalizarIdiomaUmbra('Español (ES)'), 'castellano');

  const divxDualLat = parseDivxTotalDetail('<html><body>Título original: Dune\nAño: 2021\n<img src="/images/LA.png"/></body></html>');
  assert.equal(divxDualLat.languageHint, 'Latino');
  const divxDualCast = parseDivxTotalDetail('<html><body>Título original: Dune\nAño: 2021\n<img src="/images/ES-ES.png"/></body></html>');
  assert.equal(divxDualCast.languageHint, 'Castellano');
  const eliteDualLat = parseEliteTorrentDetail('<html><body><b>Idioma:</b> Dual-Lat<a href="magnet:?xt=urn:btih:' + A + '&dn=Dune.2021.1080p.Dual-Lat.mkv">Bajar</a></body></html>');
  assert.equal(eliteDualLat.languageHint, 'Dual-Lat');
  assert.ok(eliteDualLat.magnet.includes(A));
  const eliteDualCast = parseEliteTorrentDetail('<html><body><b>Idioma:</b> Dual-Cast<a href="magnet:?xt=urn:btih:' + B + '&dn=Dune.2021.1080p.Dual-Cast.mkv">Bajar</a></body></html>');
  assert.equal(eliteDualCast.languageHint, 'Dual-Cast');
  assert.ok(eliteDualCast.magnet.includes(B));
  const eliteVose = parseEliteTorrentDetail('<html><body><b>Idioma:</b> VOSE Castellano<a href="magnet:?xt=urn:btih:' + C + '&dn=Dune.2021.1080p.VOSE.Castellano.mkv">Bajar</a></body></html>');
  assert.equal(eliteVose.languageHint, 'VOSE Castellano');

  assert.equal(deducirOrigen([], 'Peli.2020.1080p-dual-lat.mkv'), '');
  assert.equal(deducirOrigen([], 'Peli.2020.1080p-dual-cast.mkv'), '');
  assert.equal(deducirProcesado([], 'Peli.WEB-DL.H264.mkv'), '');
  assert.equal(malaCalidad([], 'Peli.2020.1080p-dual-lat-cinecalidad.ro.mp4'), '');
  assert.equal(malaCalidad([], 'Peli.2020.1080p-dual-cast-cinecalidad.ro.mp4'), '');
  assert.equal(deducirOrigen([], 'Peli.2024.1080p.Dual-Lat.WEB-DL.mkv'), 'WEB-DL');
  assert.equal(deducirOrigen([], 'Peli.2024.1080p.Dual-Cast.BluRay.mkv'), 'Blu-ray');
  assert.equal(extraerTecnicaDeNombre([], 'Peli.2024.1080p.Dual-Lat.x264.mkv').video_codec, 'AVC');
  assert.equal(extraerTecnicaDeNombre([], 'Peli.2024.1080p.Dual-Cast.x265.mkv').video_codec, 'HEVC');

  const draftLat = { files: [{ path: 'Peli.2020.1080p.Dual-Lat.WEB-DL.mkv' }], technical: { resolution: '1080p', source: 'WEB-DL', audio: [{ language: 'es' }] } };
  const draftCast = { files: [{ path: 'Peli.2020.1080p.Dual-Cast.WEB-DL.mkv' }], technical: { resolution: '1080p', source: 'WEB-DL', audio: [{ language: 'es-ES' }] } };
  const draftCastizo = { files: [{ path: 'Peli.2020.1080p.Castizo.WEB-DL.mkv' }], technical: { resolution: '1080p', source: 'WEB-DL', audio: [{ language: 'castizo' }] } };
  const draftEng = { files: [{ path: 'Peli.2020.1080p.English.WEB-DL.mkv' }], technical: { resolution: '1080p', source: 'WEB-DL', audio: [{ language: 'en' }] } };
  assert.deepEqual(faltantesEnPayload(draftLat), []);
  assert.deepEqual(faltantesEnPayload(draftCast), []);
  assert.deepEqual(faltantesEnPayload(draftCastizo), []);
  assert.equal(clasificarBorrador(draftLat, { pedidos: ['castellano', 'latino', 'espanol'], purgar: true }).categoria, 'listo');
  assert.equal(clasificarBorrador(draftCast, { pedidos: ['castellano', 'latino', 'espanol'], purgar: true }).categoria, 'listo');
  assert.equal(clasificarBorrador(draftCastizo, { pedidos: ['castellano', 'latino', 'espanol'], purgar: true }).categoria, 'listo');
  assert.equal(clasificarBorrador(draftEng, { pedidos: ['castellano', 'latino', 'espanol'], purgar: true }).categoria, 'no_espanol');

  assert.equal(rankTorrents([{ infoHash: A, name: 'Peli Dual-Lat 1080p', quality: '1080p', seeders: 10, languages: [{ id: 'latino' }] }], { languages: ['dual-lat'], spanishOnly: true, requireLanguage: true }).chosen.length, 1);
  assert.equal(rankTorrents([{ infoHash: B, name: 'Peli Dual-Cast 1080p', quality: '1080p', seeders: 10, languages: [{ id: 'castellano' }] }], { languages: ['dual-cast'], spanishOnly: true, requireLanguage: true }).chosen.length, 1);
  assert.equal(rankTorrents([{ infoHash: C, name: 'Peli Eng 1080p', quality: '1080p', seeders: 10, languages: [{ id: 'ingles' }] }], { languages: ['cast', 'lat'], spanishOnly: true, requireLanguage: true }).chosen.length, 0);

  assert.equal(audioLabel('Cast'), 'Castellano');
  assert.equal(audioLabel('Cas'), 'Castellano');
  assert.equal(audioLabel('Lat'), 'Latino');
  assert.equal(audioLabel('Dual-Lat'), 'Latino');
  assert.equal(audioLabel('Dual-Cast'), 'Castellano');
  assert.equal(audioLabel('Full Cast'), 'Full Cast');
  assert.equal(audioLabel('Cast Away'), 'Cast Away');
  assert.equal(audioLabel('No Latino'), 'No Latino');
});

test('findTorrent y runAportarApi aportan Dual-Lat y Dual-Cast y rechazan no-español o VOSE', async () => {
  const release = (infoHash, name, idioma, seeders = 50) => ({ infoHash, name, quality: '1080p', seeders, languages: [{ id: idioma }] });
  const ENV = { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'castellano,latino,espanol', UMBRA_CALIDADES: '1080p' };
  const search = async (_input, _fetcher, { languages }) => ({
    body: JSON.stringify({
      ok: true,
      work: { name: 'Peli', year: 2020, type: 'movie', imdbId: 'tt1' },
      torrents: languages.includes('unknown') ? [] : [
        release(A, 'Peli.2020.1080p.Dual-Lat.mkv', 'latino', 40),
        release(B, 'Peli.2020.1080p.Dual-Cast.mkv', 'castellano', 30),
        release(C, 'Peli.2020.1080p.English.mkv', 'ingles', 900)
      ]
    })
  });

  const soloLat = await findTorrent(null, { ...ENV, UMBRA_IDIOMAS: 'latino' }, search);
  assert.equal(soloLat.torrent.infoHash, A);
  const soloCast = await findTorrent(null, { ...ENV, UMBRA_IDIOMAS: 'castellano' }, search);
  assert.equal(soloCast.torrent.infoHash, B);

  const PAGE = `<!doctype html><html lang="es"><head><meta name="csrf-token" content="tok"></head><body data-authenticated="true"><a href="/perfil">Mi cuenta</a></body></html>`;
  const crearRed = archivo => {
    const hecho = { creados: [], envios: 0 };
    const fetcher = async (url, options = {}) => {
      const { hostname, pathname } = new URL(String(url));
      if (hostname !== 'umbra-lat.org') return json({}, 404);
      if (pathname === '/aportar') return json(PAGE);
      if (pathname === '/api/aportes/obras/buscar') return json({ results: [{ work_id: 7, title: 'Peli', year: '2020', kind: 'movie' }] });
      if (pathname === '/api/aportes/opciones') return json({ work: { id: 7, title: 'Peli', year: '2020', kind: 'movie', external_id: 'tt1' } });
      if (pathname === '/api/aportes/fuente/verificar') return json({ job: { id: 9, state: 'complete', inspection: { id: 31, files: [{ path: archivo, size_bytes: 1000e9 }], metadata_verified: true } } });
      if (pathname === '/api/aportes/duplicados/comprobar') return json({});
      if (/\/submit$/.test(pathname)) { hecho.envios += 1; return json({ contribution: { id: 5, state: 'submitted' } }); }
      if (pathname === '/api/aportes' && options.method === 'POST') { hecho.creados.push(bodyDe(options)); return json({ contribution: { id: 5, revision: 1 } }); }
      if (pathname === '/api/aportes') return json({ contributions: [] });
      return json({}, 404);
    };
    return { fetcher, hecho };
  };
  const bodyDe = options => JSON.parse(options.body);
  const COOKIE = { UMBRA_COOKIE: '__Host-umbra=abc123def456; umbra_entrance_seen=1', UMBRA_REPORTE: 'x.json', UMBRA_REMUXDB: '0', UMBRA_IDIOMAS: 'dual-lat,dual-cast,castellano,latino,espanol' };

  for (const [nombre, idioma, archivo, audioEsperado, enviosEsperados] of [
    ['Peli.2020.1080p.WEB-DL.Dual-Lat.mkv', 'latino', 'Peli.2020.1080p.WEB-DL.Dual-Lat.mkv', ['es'], 1],
    ['Peli.2020.1080p.WEB-DL.Dual-Cast.mkv', 'castellano', 'Peli.2020.1080p.WEB-DL.Dual-Cast.mkv', ['es-ES'], 1],
    ['Peli.2020.1080p.WEB-DL.Dual-Lat.VOSE.mkv', 'unknown', 'Peli.2020.1080p.WEB-DL.Dual-Lat.VOSE.mkv', null, 0],
    ['Peli.2020.1080p.WEB-DL.English.mkv', 'ingles', 'Peli.2020.1080p.WEB-DL.English.mkv', null, 0]
  ]) {
    const { fetcher, hecho } = crearRed(archivo);
    const { report } = await runAportarApi({
      fetcher,
      env: { ...COOKIE, UMBRA_MODO: 'publicar', UMBRA_TITULO: 'Peli', UMBRA_ANIO: '2020' },
      writeFile: () => {},
      log: () => {},
      uuid: () => 'k',
      findTorrentFn: async () => ({ torrent: release(A, nombre, idioma), candidates: 1, filters: {}, obra: { titulo: 'Peli', anio: 2020, tipo: 'movie', imdb: 'tt1' } })
    });
    assert.equal(hecho.envios, enviosEsperados, `envíos para ${nombre}: ${JSON.stringify(report.aportes)}`);
    if (audioEsperado) {
      const creado = hecho.creados[0];
      assert.deepEqual((creado.payload || creado).technical.audio.map(item => item.language), audioEsperado);
    } else {
      assert.equal(hecho.creados.length, 0, `no debe crear borrador para ${nombre}`);
      assert.equal(report.motivo, 'sin_idioma');
    }
  }
});

test('findTorrent contrasta el audio real aunque un candidato ya sea «completo»: el que miente no gana', async () => {
  const ENV = { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'castellano,latino,espanol', UMBRA_CALIDADES: '1080p' };
  const release = (infoHash, name, idioma, seeders) => ({ infoHash, name, quality: '1080p', seeders, languages: [{ id: idioma }] });
  const mentiroso = release(A, 'Peli.2020.1080p.WEB-DL.Latino.mkv', 'latino', 90); // variante + origen: nota 3
  const verdadero = release(B, 'Peli.2020.1080p.Castellano.mkv', 'castellano', 10); // nota 2
  const search = async (_input, _fetcher, { languages }) => ({
    body: JSON.stringify({
      ok: true,
      work: { name: 'Peli', year: 2020, type: 'movie', imdbId: 'tt1' },
      torrents: languages.includes('unknown') ? [] : [mentiroso, verdadero]
    })
  });
  const audio = {
    activas: ['RemuxDB'],
    deObra: async () => new Map([
      [A, { idiomas: ['ingles'], completo: true, fuente: 'RemuxDB' }],
      [B, { idiomas: ['castellano'], completo: true, fuente: 'RemuxDB' }]
    ]),
    origenDe: async () => null
  };
  const elegida = await findTorrent(null, ENV, search, audio);
  assert.equal(elegida.torrent.infoHash, B);
});

test('findTorrent rescata el release sin idioma en el nombre cuando el audio real dice español', async () => {
  const ENV = { UMBRA_TITULO: 'Peli', UMBRA_IDIOMAS: 'castellano,latino,espanol', UMBRA_CALIDADES: '1080p' };
  const callado = { infoHash: C, name: 'Peli.2020.1080p.WEB-DL.mkv', quality: '1080p', seeders: 40, languages: [{ id: 'unknown' }] };
  const search = async (_input, _fetcher, { languages }) => ({
    body: JSON.stringify({
      ok: true,
      work: { name: 'Peli', year: 2020, type: 'movie', imdbId: 'tt1' },
      torrents: languages.includes('unknown') ? [callado] : []
    })
  });
  const audio = {
    activas: ['RemuxDB'],
    deObra: async () => new Map([[C, { idiomas: ['latino'], completo: true, fuente: 'RemuxDB' }]]),
    origenDe: async () => null
  };
  const elegida = await findTorrent(null, ENV, search, audio);
  assert.equal(elegida.torrent.infoHash, C);
  assert.deepEqual(elegida.torrent.languages.map(item => item.id), ['latino']);
});
