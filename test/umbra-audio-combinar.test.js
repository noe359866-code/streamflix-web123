import test from 'node:test';
import assert from 'node:assert/strict';
import { combinarAudioVerificado } from '../scripts/umbra-aportar-api.js';

test('una base que solo dice «español» no borra la variante latino/castellano del nombre', () => {
  const r = combinarAudioVerificado(['latino'], { idiomas: ['espanol'], fuente: 'RemuxDB' });
  assert.deepEqual(r, { ids: ['latino'], segun: 'RemuxDB' });
});

test('una base con variante explícita manda sobre el nombre', () => {
  const r = combinarAudioVerificado(['espanol'], { idiomas: ['castellano'], fuente: 'RemuxDB' });
  assert.deepEqual(r, { ids: ['castellano'], segun: 'RemuxDB' });
});

test('sin variante en ningún lado se queda con lo que dice la base', () => {
  const r = combinarAudioVerificado(['espanol'], { idiomas: ['espanol'], fuente: 'TorrentClaw' });
  assert.deepEqual(r, { ids: ['espanol'], segun: 'TorrentClaw' });
});

test('sin español y sin lista completa no cambia nada (cero falsos positivos)', () => {
  assert.equal(combinarAudioVerificado(['latino'], { idiomas: ['ingles'], completo: false, fuente: 'RemuxDB' }), null);
  assert.equal(combinarAudioVerificado(['latino'], null), null);
});

test('sin español pero con lista completa sí se devuelve, para que el filtro lo rechace', () => {
  const r = combinarAudioVerificado([], { idiomas: ['ingles'], completo: true, fuente: 'RemuxDB' });
  assert.deepEqual(r, { ids: ['ingles'], segun: 'RemuxDB' });
});

test('el nombre del torrent que dice «Castellano» cuenta como variante explícita', async () => {
  const { languagesOf } = await import('../addon/languages.js');
  assert.ok(languagesOf('El.Protegido.2000.1080p.WEB-DL.Castellano.mkv', 'El protegido').includes('castellano'));
});
