import test from 'node:test';
import assert from 'node:assert/strict';
import { languagesOf } from '../addon/languages.js';
import { selectStreams } from '../addon/stream-results.js';

const config = { qualities: ['1080p'], languages: ['ingles'], sort: 'seeders', limit: 10 };
const hash = 'a'.repeat(40);

test('separación de subtítulos, variantes y listas sin inventar doblajes', () => {
  const cases = [
    ['Example [Subs: ES-LA, EN] 1080p', ['unknown']],
    ['Example [ES-LA subs] English audio', ['ingles']],
    ['Example [Spanish subs English audio]', ['ingles']],
    ['Example [Spanish subtitles] [Audio: JA]', ['japones']],
    ['Example [ES-419] [ES-ES] [PT-BR]', ['latino', 'castellano', 'portugues-br']],
    ['Example Dual Audio 1080p', ['unknown']],
    ['Example subbed in Spanish, English audio', ['ingles']],
    ['Example VOSE Latino 1080p', ['unknown']],
    ['Example VOSE Latino English', ['unknown']],
    ['Example VOSE Latino [English]', ['unknown']],
    ['Example VOSE Latino [English audio]', ['ingles']],
    ['Example VOSE Latino [English] audio', ['ingles']],
    ['Example VOSE Latino [French]', ['unknown']],
    ['Example [VOSE] [Latino]', ['unknown']],
    ['Example [VOSE] [Latino] [English]', ['unknown']],
    ['Example [V.O.S.E.] [Latino]', ['unknown']],
    ['Example audio latino VOSE', ['latino']],
    ['Example latino VOSE audio', ['latino']],
    ['Example VOSE latino English audio', ['ingles']]
  ];
  for (const [name, expected] of cases) assert.deepEqual(languagesOf(name, 'Example'), expected, name);
  assert.deepEqual(languagesOf('[The Spanish Prisoner] 1080p', 'The Spanish Prisoner'), ['unknown']);
});

test('filtros y etiquetas usan la misma detección y excluyen el título', () => {
  const item = { name: 'The Spanish Prisoner 1080p English', hash, seeders: 1 };
  const streams = selectStreams([item], { meta: { name: 'The Spanish Prisoner' }, type: 'movie', config });
  assert.equal(streams.length, 1);
  assert.match(streams[0].title, /🇬🇧 Inglés/);
  assert.doesNotMatch(streams[0].title, /🇪🇸 Español/);
  const onlySpanish = selectStreams([item], { meta: { name: 'The Spanish Prisoner' }, type: 'movie', config: { ...config, languages: ['espanol'] } });
  assert.deepEqual(onlySpanish, []);
});

test('un campo de audio del proveedor no se confunde con subtítulos del título', () => {
  const item = { name: 'Example 1080p Spanish subs', languages: '[English]', hash };
  const params = { meta: { name: 'Example' }, type: 'movie', config };
  const streams = selectStreams([item], params);
  assert.equal(streams.length, 1);
  assert.match(streams[0].title, /🇬🇧 Inglés/);
  assert.doesNotMatch(streams[0].title, /🇪🇸 Español/);
  assert.deepEqual(selectStreams([item], { ...params, config: { ...config, languages: ['espanol'] } }), []);
});
