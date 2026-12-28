import test from 'node:test';
import assert from 'node:assert/strict';
import { clasificaIdiomas, esNoEspanolConfirmado, languagesOf } from '../addon/languages.js';
import { AUDIO_LANGUAGE_LABELS } from '../addon/language-codes.js';
import { selectStreams } from '../addon/stream-results.js';
import { parseStremioStreams } from '../addon/providers/stremio-addon.js';

const hash = value => value.repeat(40);

test('reconoce códigos regionales y distingue audio de subtítulos', () => {
  const cases = [
    ['Example [EN-US] 1080p', ['ingles']],
    ['Example [ES-MX] 1080p', ['latino']],
    ['Example [ES-419] 1080p', ['latino']],
    ['Example [PT-BR] 1080p', ['portugues-br']],
    ['Example [PT-PT] 1080p', ['portugues']],
    ['Example [FR-FR] 1080p', ['frances']],
    ['Example [DE-DE] 1080p', ['aleman']],
    ['Example [JA] 1080p', ['japones']],
    ['Example EN audio 1080p', ['ingles']],
    ['Example TR Dublaj 1080p', ['turco']],
    ['Example Portuguese (Brazil) 1080p', ['portugues-br']],
    ['Example European Portuguese 1080p', ['portugues']],
    ['Example Spanish and English subtitles 1080p', ['unknown']],
    ['Example subs in Spanish and English 1080p', ['unknown']],
    ['Example Spanish subtitles English audio 1080p', ['ingles']],
    ['Example subs in Spanish, English audio 1080p', ['ingles']],
    ['Example [Spanish subs English audio] 1080p', ['ingles']],
    ['Example [Spanish audio, English subtitles] 1080p', ['espanol']],
    ['Example European Portuguese subtitles 1080p', ['unknown']],
    ['Example subs in European Portuguese 1080p', ['unknown']],
    ['Example Castilian Spanish subtitles 1080p', ['unknown']],
    ['Example subs in Castilian Spanish 1080p', ['unknown']],
    ['Example Spanish, English subtitles 1080p', ['unknown']],
    ['Example subs in Spanish, English 1080p', ['unknown']],
    ['Example subbed in Spanish, English audio 1080p', ['ingles']],
    ['Example [English] subtitles 1080p', ['unknown']],
    ['Example [English audio] subtitles 1080p', ['ingles']],
    ['Example [English] audio subtitles 1080p', ['ingles']],
    ['Example [EN] audio subtitles 1080p', ['ingles']],
    ['Example [EN] subtitles audio 1080p', ['unknown']],
    ['Example subs [EN] 1080p', ['unknown']],
    ['Example subs in [EN] [FR] 1080p', ['unknown']],
    ['Example EN subtitles audio 1080p', ['unknown']]
  ];
  for (const [release, expected] of cases) assert.deepEqual(languagesOf(release, 'Example'), expected, release);
});

test('no convierte códigos ambiguos sueltos en audio sin una marca explícita', () => {
  for (const release of ['Example EN 1080p', 'Example JA 1080p', 'Example DE 1080p', 'Example FR 1080p']) {
    assert.deepEqual(languagesOf(release, 'Example'), ['unknown'], release);
  }
  assert.deepEqual(languagesOf('Example [EN] 1080p', 'Example'), ['ingles']);
  assert.deepEqual(languagesOf('Example [JA] 1080p', 'Example'), ['japones']);
});

test('el filtro de selección usa las mismas variantes y no acepta subtítulos como audio', () => {
  const params = {
    meta: { name: 'Example', year: 2020 },
    type: 'movie',
    config: { qualities: ['1080p'], languages: ['ingles'], sort: 'seeders', limit: 10 }
  };
  const items = [
    { name: 'Example 2020 1080p [EN-US]', hash: hash('a'), seeders: 4 },
    { name: 'Example 2020 1080p Spanish subtitles', hash: hash('b'), seeders: 20 },
    { name: 'Example 2020 1080p [ES-MX]', hash: hash('c'), seeders: 10 }
  ];
  const english = selectStreams(items, params);
  assert.deepEqual(english.map(item => item.infoHash), [hash('a')]);
  const latin = selectStreams(items, { ...params, config: { ...params.config, languages: ['latino'] } });
  assert.deepEqual(latin.map(item => item.infoHash), [hash('c')]);
  assert.deepEqual(selectStreams(items, { ...params, config: { ...params.config, languages: ['espanol'] } }), []);
});

test('todos los códigos ISO de la tabla se leen como audio en etiquetas, nunca como subtítulos', () => {
  for (const code of Object.keys(AUDIO_LANGUAGE_LABELS)) {
    assert.notDeepEqual(languagesOf(`Example [${code}] 1080p`, 'Example'), ['unknown'], code);
    assert.deepEqual(languagesOf(`Example [${code}] subtitles 1080p`, 'Example'), ['unknown'], code);
  }
});

test('clasificaIdiomas solo afirma «no es español» con todo el audio conocido', () => {
  assert.equal(clasificaIdiomas(['latino']), 'espanol');
  assert.equal(clasificaIdiomas(['castellano', 'ingles']), 'espanol', 'un dual con español sí es español');
  assert.equal(clasificaIdiomas(['ingles'], { completo: true }), 'no_espanol');
  assert.equal(clasificaIdiomas(['portugues', 'frances'], { completo: true }), 'no_espanol');
  assert.equal(clasificaIdiomas(['ingles']), 'desconocido', 'sin la lista completa no se afirma nada');
  assert.equal(clasificaIdiomas(['ingles', 'unknown'], { completo: true }), 'desconocido', 'un «unknown» deja la lista incompleta');
  assert.equal(clasificaIdiomas([], { completo: true }), 'desconocido', 'sin idioma no se afirma nada');
  assert.equal(clasificaIdiomas(['unknown'], { completo: true }), 'desconocido');
  assert.equal(clasificaIdiomas(['otro']), 'no_espanol', '«otro» es un idioma conocido que no es el nuestro');
  assert.equal(clasificaIdiomas(['espanol', 'unknown']), 'espanol', 'el español se reconoce aunque falte una pista');
  assert.equal(esNoEspanolConfirmado(['ingles'], { completo: true }), true);
  assert.equal(esNoEspanolConfirmado(['ingles']), false);
  assert.equal(esNoEspanolConfirmado(['latino'], { completo: true }), false);
});

test('el filtro del aportador conserva el español declarado solo en la línea de audio del addon', () => {
  // Filename genérico sin idioma: antes llegaba como «unknown» y el filtro
  // ['castellano','latino','espanol'] lo descartaba. La evidencia 🔊 del
  // título del stream se conserva en el campo `languages` y sí cuenta.
  const parsed = parseStremioStreams({ streams: [{
    name: 'Spanish Streams\n1080p',
    title: 'Example (2020)\n🔊 🇲🇽 Latino\n👤 9  💾 2.31 GB',
    infoHash: hash('d'),
    behaviorHints: { filename: 'Example.2020.1080p.WEB-DL.mkv' }
  }] }, 'Spanish Streams');
  assert.equal(parsed.length, 1);
  assert.deepEqual(languagesOf(parsed[0].name, 'Example'), ['unknown']);
  assert.match(parsed[0].languages, /Latino/);
  const out = selectStreams(parsed, {
    meta: { name: 'Example', year: 2020 },
    type: 'movie',
    config: { qualities: ['1080p'], languages: ['castellano', 'latino', 'espanol'], sort: 'seeders', limit: 10 }
  });
  assert.deepEqual(out.map(item => item.infoHash), [hash('d')]);

  // Una línea de subtítulos con banderas no es evidencia de audio en español.
  const subs = parseStremioStreams({ streams: [{
    name: 'TorrentClaw\n1080p',
    title: '🟢 80/100 · 👤 923\n💬 🇺🇸🇪🇸 Castellano subs\n💾 2.9 GB',
    infoHash: hash('e'),
    behaviorHints: { filename: 'Example.2020.1080p.WEB-DL.mkv', seeders: 923 }
  }] }, 'TorrentClaw');
  assert.equal(subs[0].languages, undefined);
});

test('FreeClaw conserva las banderas y Multi-audio con un filename genérico', () => {
  const parsed = parseStremioStreams({ streams: [{
    name: 'FreeClaw\\n4K DV · Remux',
    title: 'The Matrix 1999 UHD Blu-ray 2160p HDR Remux\\n🏆 99/100 · 👤 109 seeders · 💾 51.30 GB\\n🇬🇧 🇪🇸 +9 ⭐ · 🎧 Multi-audio (19 tracks) · 🔊 Atmos · 📺 7.1 · 🌈 HDR',
    infoHash: hash('a'),
    behaviorHints: { filename: 'The.Matrix.1999.2160p.REMUX.mkv' }
  }] }, 'FreeClaw');
  assert.equal(parsed.length, 1);
  assert.ok(languagesOf(parsed[0].languages).includes('castellano'), 'las banderas declaran audio, no subtítulos');
  const out = selectStreams(parsed, {
    meta: { name: 'The Matrix', year: 1999 },
    type: 'movie',
    config: { qualities: ['2160p'], languages: ['castellano'], sort: 'seeders', limit: 10 }
  });
  assert.deepEqual(out.map(item => item.infoHash), [hash('a')]);

  // El mismo formato con una línea de subtítulos no debe convertirse en audio.
  const subs = parseStremioStreams({ streams: [{
    name: 'FreeClaw\\n1080p',
    title: 'The Matrix 1999 1080p BluRay\\n💬 🇪🇸 Castellano subs',
    infoHash: hash('b'),
    behaviorHints: { filename: 'The.Matrix.1999.1080p.BluRay.mkv' }
  }] }, 'FreeClaw');
  assert.equal(subs[0].languages, undefined);
});

test('un release con el título localizado en español vale si el alias es de IMDb/Wikidata', () => {
  // «Duna» no contiene «Dune»: sin alias caía en la guarda de título aunque
  // el addon lo resolvió por IMDb; la secuela con otro año sigue fuera.
  const items = [
    { name: 'Duna.2021.2160p.WEB-DL.Latino.mkv', hash: hash('f'), seeders: 5 },
    { name: 'Duna.Parte.Dos.2024.1080p.WEB-DL.Castellano.mkv', hash: hash('9'), seeders: 99 },
    { name: 'Dune.2021.1080p.WEB-DL.Latino.mkv', hash: hash('8'), seeders: 3 }
  ];
  const out = selectStreams(items, {
    meta: { name: 'Dune', year: 2021 },
    type: 'movie',
    config: { qualities: ['2160p', '1080p'], languages: ['latino', 'castellano', 'espanol'], sort: 'seeders', limit: 10 },
    titleAliases: ['Duna']
  });
  assert.deepEqual(out.map(item => item.infoHash), [hash('f'), hash('8')]);

  // En serie el alias también exige el episodio pedido.
  const serie = selectStreams([
    { name: 'Juego.de.Tronos.S01E01.1080p.WEB-DL.Latino.mkv', hash: hash('1'), seeders: 3 },
    { name: 'Juego.de.Tronos.S01E02.1080p.WEB-DL.Latino.mkv', hash: hash('2'), seeders: 99 }
  ], {
    meta: { name: 'Game of Thrones', year: 2011 },
    type: 'series', season: 1, episode: 1,
    config: { qualities: ['1080p'], languages: ['latino'], sort: 'seeders', limit: 10 },
    titleAliases: ['Juego de Tronos']
  });
  assert.deepEqual(serie.map(item => item.infoHash), [hash('1')]);
});
