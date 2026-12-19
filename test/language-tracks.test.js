import test from 'node:test';
import assert from 'node:assert/strict';
import { languagesOf, languageTrackFeatures } from '../addon/languages.js';
import { audioLanguageLabel } from '../addon/language-codes.js';
import { selectStreams } from '../addon/stream-results.js';

const hash = value => value.repeat(40);

test('reconoce inglés, ruso, chino, japonés y aliases nativos sin contar subtítulos como audio', () => {
  const cases = [
    ['Example English 1080p', ['ingles']],
    ['Example English subtitles 1080p', ['unknown']],
    ['Example Русский 1080p', ['ruso']],
    ['Example Русский subtitles 1080p', ['unknown']],
    ['Example 中文 1080p', ['chino']],
    ['Example 中文 subtitles 1080p', ['unknown']],
    ['Example 日本語 1080p', ['japones']],
    ['Example 日本語 subtitles 1080p', ['unknown']],
    ['Example [CHS] 1080p', ['unknown']],
    ['Example [CHT] 1080p', ['unknown']],
    ['Example [CHT audio] 1080p', ['chino']],
    ['Example CHS audio 1080p', ['chino']],
    ['Example CHS subtitles 1080p', ['unknown']],
    ['Example 한국어 1080p', ['coreano']],
    ['Example العربية 1080p', ['arabe']]
  ];
  for (const [release, expected] of cases) assert.deepEqual(languagesOf(release, 'Example'), expected, release);
  assert.equal(audioLanguageLabel('Русский'), 'Russian');
  assert.equal(audioLanguageLabel('中文'), 'Chinese');
  assert.equal(audioLanguageLabel('日本語'), 'Japanese');
  assert.equal(audioLanguageLabel('ZH'), 'Chinese');
});

test('detecta marcas multi sin atribuirles idiomas ni confundir multi-sub con multi-audio', () => {
  const cases = [
    ['Example Multi Audio', { multiAudio: true, multiSubtitles: false, multiLanguage: false }],
    ['Example MultiAudio', { multiAudio: true, multiSubtitles: false, multiLanguage: false }],
    ['Example Dual Audio', { multiAudio: true, multiSubtitles: false, multiLanguage: false }],
    ['Example Multi Doblaje', { multiAudio: true, multiSubtitles: false, multiLanguage: false }],
    ['Example Multi Subs', { multiAudio: false, multiSubtitles: true, multiLanguage: false }],
    ['Example Multi Subtítulos', { multiAudio: false, multiSubtitles: true, multiLanguage: false }],
    ['Example Multi Subtitulos', { multiAudio: false, multiSubtitles: true, multiLanguage: false }],
    ['Example MultiSub', { multiAudio: false, multiSubtitles: true, multiLanguage: false }],
    ['Example Sub Multi', { multiAudio: false, multiSubtitles: true, multiLanguage: false }],
    ['Example Multi Language', { multiAudio: false, multiSubtitles: false, multiLanguage: true }],
    ['Example Multi-Language', { multiAudio: false, multiSubtitles: false, multiLanguage: true }],
    ['Example Multiple Languages', { multiAudio: false, multiSubtitles: false, multiLanguage: true }],
    ['Example Multi Idioma', { multiAudio: false, multiSubtitles: false, multiLanguage: true }],
    ['Example Multi Idiomas', { multiAudio: false, multiSubtitles: false, multiLanguage: true }],
    ['Example Multi Lenguas', { multiAudio: false, multiSubtitles: false, multiLanguage: true }]
  ];
  for (const [release, expected] of cases) assert.deepEqual(languageTrackFeatures(release), expected, release);
});

test('los resultados estructurados exponen multi-audio, multi-idioma y Sub Multi y filtan por audio real', () => {
  const candidates = [
    { name: 'Example 2020 1080p Multi Audio', hash: hash('1'), verified: true },
    { name: 'Example 2020 1080p Multi Subs', hash: hash('2'), verified: true },
    { name: 'Example 2020 1080p Multi Language', hash: hash('3'), verified: true },
    { name: 'Example 2020 1080p Русский', hash: hash('4'), verified: true },
    { name: 'Example 2020 1080p 中文', hash: hash('5'), verified: true },
    { name: 'Example 2020 1080p 日本語', hash: hash('6'), verified: true },
    { name: 'Example 2020 1080p MultiSub', hash: hash('7'), verified: true },
    { name: 'Example 2020 1080p CHT', hash: hash('8'), verified: true },
    { name: 'Example 2020 1080p Multi Idioma', hash: hash('9'), verified: true },
    { name: 'Example 2020 1080p Multi Subtítulos', hash: hash('a'), verified: true }
  ];
  const config = { qualities: ['1080p'], languages: ['unknown', 'ingles', 'ruso', 'chino', 'japones'], sort: 'seeders', limit: 20 };
  const collected = [];
  const streams = selectStreams(candidates, { meta: { name: 'Example', year: 2020 }, type: 'movie', config, collect: collected });
  assert.equal(streams.length, candidates.length);
  assert.match(streams.find(stream => stream.infoHash === hash('1')).title, /Multi audio/);
  assert.match(streams.find(stream => stream.infoHash === hash('3')).title, /Multi idioma/);
  assert.match(streams.find(stream => stream.infoHash === hash('9')).title, /Multi idioma/);
  assert.match(streams.find(stream => stream.infoHash === hash('4')).title, /Ruso/);
  assert.match(streams.find(stream => stream.infoHash === hash('5')).title, /Chino/);
  assert.match(streams.find(stream => stream.infoHash === hash('6')).title, /Japonés/);
  assert.doesNotMatch(streams.find(stream => stream.infoHash === hash('7')).title, /🔊|Multi audio/);

  const detail = infoHash => collected.find(item => item.infoHash === infoHash);
  assert.ok(detail(hash('1')).languages.some(language => language.id === 'multi-audio'));
  assert.ok(detail(hash('3')).languages.some(language => language.id === 'multi-language'));
  assert.ok(detail(hash('9')).languages.some(language => language.id === 'multi-language'));
  assert.deepEqual(detail(hash('2')).subtitles, [{ id: 'sub-other', label: 'Sub Multi' }]);
  assert.deepEqual(detail(hash('a')).subtitles, [{ id: 'sub-other', label: 'Sub Multi' }]);
  assert.deepEqual(detail(hash('7')).subtitles, [{ id: 'sub-other', label: 'Sub Multi' }]);
  assert.deepEqual(detail(hash('7')).languages, [{ id: 'unknown', label: 'Idioma sin etiqueta' }]);
  assert.deepEqual(detail(hash('8')).subtitles, [{ id: 'sub-chino', label: 'Sub 🇨🇳 Chino' }]);
  assert.deepEqual(detail(hash('8')).languages, [{ id: 'unknown', label: 'Idioma sin etiqueta' }]);
  assert.doesNotMatch(streams.find(stream => stream.infoHash === hash('8')).title, /🔊|Chino/);

  const russianOnly = selectStreams(candidates, {
    meta: { name: 'Example', year: 2020 }, type: 'movie', config: { ...config, languages: ['ruso'] }
  });
  assert.deepEqual(russianOnly.map(stream => stream.infoHash), [hash('4')]);
  const chineseOnly = selectStreams(candidates, {
    meta: { name: 'Example', year: 2020 }, type: 'movie', config: { ...config, languages: ['chino'] }
  });
  assert.deepEqual(chineseOnly.map(stream => stream.infoHash), [hash('5')], 'MultiSub no se convierte en audio chino');
});
