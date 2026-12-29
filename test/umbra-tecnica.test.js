import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aplicarVetos, camposRechazados, limpiarVetos, normalizarTecnica, normalizarValor, prepararTecnica,
  rebajarCampos, vetarCampos, vetosDelSitio
} from '../addon/umbra-tecnica.js';

test('las marcas ambiguas no se mandan: van como unknown y se informan', () => {
  const { technical, rebajados } = normalizarTecnica({
    resolution: '1080p', source: 'WEB-DL', processing: 'unknown',
    video_codec: 'DV.HDR10+'.slice(0, 0) || 'XviD', dynamic_range: 'DV.HDR10+', container: 'mkv', bit_depth: 10
  });
  assert.equal(technical.video_codec, 'unknown', 'XviD no está en el vocabulario: no se inventa');
  assert.equal(technical.dynamic_range, 'unknown', '«DV.HDR10+» son dos rangos: no cabe en uno');
  assert.equal(technical.container, 'MKV', 'la extensión sí se traduce');
  assert.equal(technical.bit_depth, 10);
  assert.deepEqual(rebajados.map(item => item.campo).sort(), ['dynamic_range', 'video_codec']);
});

test('lo que se puede traducir se traduce; lo demás no se toca', () => {
  assert.equal(normalizarValor('video_codec', 'x265'), 'HEVC');
  assert.equal(normalizarValor('video_codec', 'h.264'), 'AVC');
  assert.equal(normalizarValor('dynamic_range', 'hdr10'), 'HDR10');
  assert.equal(normalizarValor('dynamic_range', 'dolby vision'), 'Dolby Vision');
  assert.equal(normalizarValor('dynamic_range', 'HLG'), null, 'HLG no tiene equivalente garantizado');
  assert.equal(normalizarValor('container', 'm4v'), 'MP4');
  assert.equal(normalizarValor('audio_format', 'ddp'), 'EAC3');
  assert.equal(normalizarValor('audio_format', 'Atmos'), null);
  assert.equal(normalizarValor('audio_channels', '6'), '5.1');
  assert.equal(normalizarValor('bit_depth', 9), null);
  assert.equal(normalizarValor('bit_depth', 12), 12);
  assert.equal(normalizarValor('resolution', '2160p'), null, 'resolución y origen tienen su propia lista');
});

test('el audio se normaliza pista a pista', () => {
  const { technical, rebajados } = normalizarTecnica({
    audio: [{ language: 'es', format: 'AAC', channels: '2.0' }, { language: 'en', format: 'Atmos', channels: '8' }]
  });
  assert.deepEqual(technical.audio, [
    { language: 'es', format: 'AAC', channels: '2.0' },
    { language: 'en', format: 'unknown', channels: '7.1' }
  ]);
  assert.deepEqual(rebajados, [{ campo: 'audio.format', antes: 'Atmos' }]);
});

test('lo que leyó el sitio no se cuestiona', () => {
  const etiquetas = { dynamic_range: 'HLG' };
  const { technical } = prepararTecnica({ resolution: '2160p', dynamic_range: 'HLG', container: 'm2ts' }, { conservar: Object.keys(etiquetas) });
  assert.equal(technical.dynamic_range, 'HLG', 'viene de technical_labels: el sitio ya lo aceptó');
  assert.equal(technical.container, 'M2TS');
});

test('los errores del sitio se leen en castellano y en JSON', () => {
  assert.deepEqual(camposRechazados({ message: 'dynamic_range: selecciona un valor normalizado válido' }), ['dynamic_range']);
  assert.deepEqual(camposRechazados({ data: { errors: { video_codec: ['selecciona un valor normalizado válido'] } } }), ['video_codec']);
  assert.deepEqual(camposRechazados({ message: 'Idioma: required' }), ['audio']);
  assert.deepEqual(camposRechazados({ message: 'Resolución: selecciona un valor normalizado válido · Origen: required' }).sort(), ['resolution', 'source']);
  assert.deepEqual(camposRechazados({ message: 'El sitio está en mantenimiento' }), [], 'sin fórmula del sitio no hay campo culpable');
  assert.deepEqual(camposRechazados(null), []);
});

test('rebajar un campo deja el hueco declarado y no toca el resto', () => {
  const { technical, rebajados } = rebajarCampos({ resolution: '1080p', dynamic_range: 'HDR10', bit_depth: 10 }, ['dynamic_range', 'bit_depth']);
  assert.deepEqual(technical, { resolution: '1080p', dynamic_range: 'unknown', bit_depth: null });
  assert.deepEqual(rebajados, [{ campo: 'dynamic_range', antes: 'HDR10' }, { campo: 'bit_depth', antes: 10 }]);
  assert.deepEqual(rebajarCampos({ resolution: '1080p' }, ['dynamic_range']).rebajados, [], 'lo que ya estaba en unknown no cuenta');
});

test('un 400 enseña al bot: el campo se veta para el resto de la tanda', () => {
  limpiarVetos();
  assert.deepEqual(vetosDelSitio(), []);
  vetarCampos(['dynamic_range']);
  assert.deepEqual(vetosDelSitio(), ['dynamic_range']);
  const { technical } = aplicarVetos({ dynamic_range: 'HDR10' });
  assert.equal(technical.dynamic_range, 'unknown');
  const preparada = prepararTecnica({ dynamic_range: 'HDR10', video_codec: 'HEVC' });
  assert.equal(preparada.technical.dynamic_range, 'unknown');
  assert.equal(preparada.technical.video_codec, 'HEVC');
  limpiarVetos();
  assert.equal(aplicarVetos({ dynamic_range: 'HDR10' }).technical.dynamic_range, 'HDR10');
});

test('un release con marcas ambiguas sale con valores que el sitio acepta', async () => {
  const { construirTecnicaCompleta } = await import('../addon/umbra-api.js');
  const cruda = construirTecnicaCompleta({
    labels: {}, resolution: '1080p', source: 'WEB-DL', processing: '',
    incluidos: ['a/pelicula.mkv'], releaseName: 'Peli.2019.1080p.DV.HDR10+.x265.10bit.Atmos.WEB-DL.MKV-LAT',
    audio: [{ language: 'es', format: 'Atmos', channels: '5.1' }]
  });
  assert.equal(cruda.dynamic_range, 'DV.HDR10+', 'el nombre dice dos rangos a la vez');
  const { technical, rebajados } = normalizarTecnica(cruda);
  // Lo que el sitio documenta como listas cerradas, tal cual.
  assert.ok(['2160p', '1080p', '720p', 'other', 'unknown'].includes(technical.resolution));
  assert.ok(['WEB-DL', 'WEBRip', 'Blu-ray', 'HDTV', 'DVD', 'Other', 'unknown'].includes(technical.source));
  assert.ok(['REMUX', 'Encode', 'unknown'].includes(technical.processing));
  assert.ok(['HEVC', 'AVC', 'AV1', 'VP9', 'XviD', 'unknown'].includes(technical.video_codec));
  assert.ok(['DV.HDR10+', 'HDR10+', 'HDR10', 'HDR', 'HLG', 'Dolby Vision', 'SDR', 'unknown'].includes(technical.dynamic_range));
  assert.equal(technical.container, 'MKV');
  assert.ok([8, 10, 12, null].includes(technical.bit_depth));
  assert.equal(technical.audio[0].format, 'unknown', 'Atmos no tiene valor estándar garantizado');
  assert.equal(technical.audio[0].channels, '5.1');
  assert.deepEqual(rebajados.map(item => item.campo).sort(), ['audio.format', 'dynamic_range']);
});
