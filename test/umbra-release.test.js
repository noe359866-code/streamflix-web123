import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ORIGENES, deducirOrigen, deducirProcesado, episodesOf, malaCalidad, normalizarOrigen, pesaPoco } from '../addon/umbra-release.js';

test('reconoce el origen con el valor exacto que admite UMBRA', () => {
  const casos = {
    'Loki.S01E01.1080p.DSNP.WEB-DL.DDP5.1.mkv': 'WEB-DL',
    'Peli.2020.1080p.WEB.H264-GRUPO.mkv': 'WEB-DL',
    'Peli 2020 1080p WEBRip x265.mkv': 'WEBRip',
    'Peli.2020.1080p.HDRip.Latino.mkv': 'WEBRip',
    'Peli 2020 HD-Rip Castellano.mkv': 'WEBRip',
    'Peli 2020 720p HDRip x264.mkv': 'WEBRip',
    'Peli.2020.WEB-DLRip.mkv': 'WEBRip',
    'Peli.2020.2160p.UHD.BluRay.REMUX.mkv': 'Blu-ray',
    'Peli.2020.1080p.BRRip.mkv': 'Blu-ray',
    'Peli (2020) [BDRip 1080p].mkv': 'Blu-ray',
    'Serie.1x01.720p.HDTV.mkv': 'HDTV',
    'Peli.1999.DVDRip.avi': 'DVD',
    'Peli.2024.HDCAM.mkv': 'Other'
  };
  for (const [nombre, origen] of Object.entries(casos)) assert.equal(deducirOrigen([nombre]), origen, nombre);
  assert.ok(Object.values(casos).every(origen => ORIGENES.includes(origen)));
});

test('el origen se queda vacío si el nombre no lo dice o se contradice', () => {
  for (const nombre of ['Peli.2020.1080p-dual-lat.mkv', "Charlotte's Web (2006) 1080p.mkv", 'Cam (2018) 1080p.mkv', 'Peli.2020.microHD.mkv']) {
    assert.equal(deducirOrigen([nombre]), '', nombre);
  }
  assert.equal(deducirOrigen(['a.WEB-DL.mkv', 'b.BluRay.mkv']), '');
  assert.equal(deducirOrigen(['a.WEB-DL.mkv', 'b.mkv'], 'Pack BluRay'), '');
  // El torrent completa a los archivos que callan, y no contradice a los que hablan.
  assert.equal(deducirOrigen(['Serie S01/01.mkv'], 'Serie S01 1080p WEB-DL'), 'WEB-DL');
  assert.equal(deducirOrigen(['Serie BluRay/01.mkv'], 'Serie WEB-DL'), 'Blu-ray');
});

test('normaliza el origen escrito a mano', () => {
  assert.deepEqual(['bluray', 'web-dl', 'WebRip', 'hdtv', 'other', ''].map(normalizarOrigen), ['Blu-ray', 'WEB-DL', 'WEBRip', 'HDTV', 'Other', '']);
});

test('distingue el REMUX del vídeo recodificado', () => {
  assert.equal(deducirProcesado(['Peli.BluRay.REMUX.mkv']), 'REMUX');
  assert.equal(deducirProcesado(['Peli.BRRip.mkv']), 'Encode');
  assert.equal(deducirProcesado(['Peli.BluRay.x264.mkv']), 'Encode');
  assert.equal(deducirProcesado(['Peli.WEB-DL.H264.mkv']), '');
  assert.equal(deducirProcesado(['a.REMUX.mkv', 'b.BRRip.mkv']), '');
});

test('lee los episodios en los formatos habituales', () => {
  const casos = {
    'Serie T01XE01.mkv': ['1x1'],
    'Serie S01e01.mkv': ['1x1'],
    'Serie 1x01.mkv': ['1x1'],
    'Serie.S01E01E02.mkv': ['1x1', '1x2'],
    'Serie.S01E01-E03.mkv': ['1x1', '1x2', '1x3'],
    'Serie [HDTV][Cap.102].mkv': ['1x2'],
    'Serie/Temporada 2/05.mkv': ['2x5'],
    'Serie S01E01-E10/Serie S01E03.mkv': ['1x3'],
    '[Sub] Anime S2 - 05 [1080p].mkv': ['2x5'],
    'Serie S01E01 - 10 cosas.mkv': ['1x1']
  };
  for (const [ruta, esperado] of Object.entries(casos)) {
    assert.deepEqual(episodesOf(ruta).map(item => `${item.season}x${item.episode}`), esperado, ruta);
  }
});

test('no asigna un episodio cuando la temporada es dudosa', () => {
  for (const ruta of ['Serie S01-S04/x - 05.mkv', 'Serie T1 y T2/05.mkv', 'Serie 1080p.mkv', 'Serie 1920x1080.mkv', 'Anime - 05.mkv']) {
    assert.deepEqual(episodesOf(ruta), [], ruta);
  }
});

test('el audio sin pérdida y el REMUX delatan el disco, salvo con audio de streaming', () => {
  for (const nombre of ['Peli.2020.1080p.DTS-HD.MA.5.1.Latino.mkv', 'Peli 2020 2160p TrueHD Atmos', 'Peli.2020.1080p.REMUX.AVC.mkv']) assert.equal(deducirOrigen([nombre]), 'Blu-ray', nombre);
  for (const nombre of ['Peli.2020.1080p.REMUX.DDP5.1.mkv', 'Peli.2020.1080p.AAC.x264.mkv', 'Peli.2020.DTS-HD.MA.mkv']) assert.equal(deducirOrigen([nombre]) || '', '', nombre);
});

test('la mala calidad se reconoce por el nombre aunque diga 1080p', () => {
  const malas = {
    'Deadpool-and-Wolverine-2024-DUAL-AUDiO-SPA-ENG-1080p-HDTS-H-264-DMnT': /cine/, 'The.Housemaid.2025.1080p.CAMRip.LAT.DUB.1XBET.mp4': /cine/,
    'Peli 2026 1080p HQCAM Latino': /cine/, 'Peli.2026.1080p.cam.latino.mp4': /cine/, 'Peli.2026.1080p.TSRip': /cine/, 'Peli 2026 PreDVDRip 1080p': /cine/,
    'Peli 2026 1080p BR-Screener Castellano': /screener/, 'Peli.2026.1080p.DVDScr': /screener/,
    'Peli.2026.1080p.WEB-DL.LiNE.Audio.Latino': /audio de cine/, 'Peli 2026 1080p WEB-DL audio de cine': /audio de cine/, 'Peli.2026.1080p.WEBRip.LINE': /audio de cine/,
    'Peli.1990.1080p.AI.Upscaled.Latino': /estirado/, 'Peli 1990 DVDRip 1080p': /estirado/, 'Peli 1990 1080p reescalado': /estirado/,
    'The.Invite.2026.1080p.WEBRip.LAT.DUB.1XBET.mp4': /apuestas/
  };
  for (const [nombre, esperado] of Object.entries(malas)) assert.match(malaCalidad([], nombre), esperado, nombre);
  for (const nombre of [
    'Cam.2018.1080p.WEB-DL.Latino', 'The.Thin.Red.Line.1998.1080p.BluRay.Latino', 'The Thin Red Line Audio Latino 1080p', 'Walk the Line 2005 1080p BluRay Audio Latino',
    'VHS.94.2021.1080p.WEB-DL', 'Peli.2020.1080p.DTS.Audio.Latino', 'Serie.S01E01.1080i.HDTV.Castellano.ts', 'Peli.2020.1080p-dual-lat-cinecalidad.ro.mp4'
  ]) assert.equal(malaCalidad([nombre], nombre), '', nombre);
  assert.match(malaCalidad(['Peli 1080p/Peli.HDCAM.mkv'], 'Peli 1080p'), /cine/, 'también si solo lo dice el archivo');
});

test('un archivo que pesa muy poco no es de la calidad que dice', () => {
  assert.equal(pesaPoco(400e6, '1080p', 120), true);
  assert.equal(pesaPoco(1.6e9, '1080p', 120), false, 'una copia pequeña normal');
  assert.equal(pesaPoco(1.5e9, '2160p', 120), true);
  assert.equal(pesaPoco(6e9, '2160p', 120), false);
  assert.deepEqual([pesaPoco(null, '1080p', 120), pesaPoco(10, '720p', 120)], [false, false], 'sin dato no se descarta');
});
