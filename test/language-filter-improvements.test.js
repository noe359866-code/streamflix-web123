import test from 'node:test';
import assert from 'node:assert/strict';
import { clasificaIdiomas, esNoEspanolConfirmado, languagesOf } from '../addon/languages.js';
import { AUDIO_LANGUAGE_LABELS } from '../addon/language-codes.js';
import { selectStreams } from '../addon/stream-results.js';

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
