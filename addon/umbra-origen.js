/**
 * De dónde sale una copia que no lo dice en su nombre.
 *
 * Al recodificar un vídeo cambian el códec, el peso y el audio, pero no el máster:
 * la duración al fotograma y los capítulos se conservan. El disco y la plataforma
 * de streaming casi nunca comparten los dos. Así que se comparan las medidas del
 * archivo (las lee RemuxDB) con las de las copias de la misma obra que sí dicen su
 * origen. Si las que coinciden no están casi todas de acuerdo, no se responde.
 *
 * Medido en diciembre de 2026 con unas 7.000 copias de origen conocido de 60 obras:
 * disco o streaming se acierta en el 98-99 %, y en un 15 % no se responde.
 */
import { comparableTitle } from './common.js';
import { deducirOrigen } from './umbra-release.js';

const FAMILIAS = { 'Blu-ray': 'disco', 'WEB-DL': 'web', WEBRip: 'web', HDTV: 'tv', DVD: 'dvd' };
// Un fotograma son 0,04 s y el audio puede alargar el archivo otro tanto. Si de cerca
// no hay bastantes copias, se mira un poco más lejos.
const MARGENES = [0.06, 0.25];
const MARGEN_CAPITULO = 0.1;
export const MIN_COPIAS = 3;
export const ACUERDO = 0.9;
// Con menos, el tamaño puede coincidir por azar.
const TAMANO_UNICO = 100 * 1024 * 1024;

// Lo que puede variar el bitrate de una copia sin tocar respecto a otra igual.
const MISMO_VIDEO = 0.01;
// Por debajo de esto, comparada con el original más bajo o con el del medio, está recomprimida.
const DEL_MINIMO = 0.7;
const DEL_MEDIO = 0.5;
// Programas que recodifican, o la profundidad de color que suelen elegir.
const RECODIFICADO = /\b(?:x ?26[45]|svt ?av1|qsvenc\w*|nvenc\w*|10 ?bits?)\b/;

const numero = valor => (Number(valor) > 0 ? Number(valor) : 0);
const baseDe = nombre => comparableTitle(nombre.split('/').pop().replace(/\.[a-z0-9]{2,4}$/i, ''));
const codecDe = valor => {
  const codec = String(valor || '').toLowerCase();
  return /^(?:hevc|[hx]\.?265)$/.test(codec) ? 'hevc' : /^(?:avc|[hx]\.?264)$/.test(codec) ? 'h264' : codec;
};

/** El único origen en el que coinciden varios nombres del mismo archivo, o `''`. */
export function origenComun(nombres) {
  const hallados = new Set(nombres.map(nombre => deducirOrigen([nombre])).filter(Boolean));
  return hallados.size === 1 ? [...hallados][0] : '';
}

/** Cortes de los capítulos; `[]` si son pocos o están puestos cada tantos minutos justos. */
function capitulosDe(version) {
  const cortes = (Array.isArray(version?.chapters) ? version.chapters : []).map(capitulo => Number(capitulo?.start_time)).filter(inicio => inicio > 1);
  const tramos = cortes.slice(1).map((corte, i) => corte - cortes[i]);
  return cortes.length >= 4 && Math.max(...tramos) - Math.min(...tramos) > 2 ? cortes : [];
}

/** Respuesta de RemuxDB → lo que hace falta para comparar (la original pesa megas). */
export function leerVersiones(datos) {
  return (Array.isArray(datos) ? datos : []).map(version => {
    const fuentes = Array.isArray(version?.sources) ? version.sources : [];
    const pistas = Array.isArray(version?.tracks) ? version.tracks : [];
    const video = pistas.find(pista => pista?.kind === 'video') || {};
    const audio = pistas.filter(pista => pista?.kind === 'audio').reduce((suma, pista) => suma + numero(pista.bit_rate), 0);
    const nombres = fuentes.map(fuente => String(fuente?.filename || '')).filter(Boolean);
    return {
      id: version?.content_hash || null,
      hashes: fuentes.map(fuente => String(fuente?.torrent_info_hash || '').toLowerCase()).filter(Boolean),
      nombres: nombres.map(baseDe),
      origen: origenComun(nombres),
      bytes: numero(version?.size),
      duracion: numero(version?.duration),
      codec: codecDe(video.codec),
      ancho: numero(video.width),
      bits: numero(video.bit_rate) || Math.max(0, numero(version?.bitrate) - audio),
      cortes: capitulosDe(version)
    };
  });
}

const mismosCapitulos = (unos, otros) => unos.length > 0 && Math.abs(unos.length - otros.length) <= 2
  && unos.filter(corte => otros.some(otro => Math.abs(otro - corte) <= MARGEN_CAPITULO)).length >= Math.max(4, unos.length * 0.8);

/** La familia en la que están de acuerdo casi todas, contando una vez cada nombre. */
function acuerdo(copias) {
  const cuenta = new Map();
  const votos = new Map(copias.map(({ nombres, familia }) => [nombres[0], familia]));
  for (const familia of votos.values()) cuenta.set(familia, (cuenta.get(familia) || 0) + 1);
  const [familia, copiasAFavor] = [...cuenta].sort((a, b) => b[1] - a[1])[0] || ['', 0];
  return copiasAFavor >= MIN_COPIAS && copiasAFavor / votos.size >= ACUERDO ? { familia, copias: copiasAFavor, de: votos.size } : null;
}

/**
 * WEB-DL es el vídeo de la plataforma sin tocar, y WEBRip el que se ha convertido. El
 * primero tiene el mismo bitrate que otro WEB-DL; al segundo lo delatan un códec que la
 * plataforma no usa, pesar mucho menos que los originales o la marca de un codificador
 * en su nombre. Entre medias no se sabe.
 */
function tipoDeWeb(propia, otras) {
  const originales = otras.filter(({ origen, nombres, bits, ancho }) => origen === 'WEB-DL' && bits && Math.abs(ancho - propia.ancho) <= 8 && !nombres.some(nombre => /\bx ?26[45]\b/.test(nombre)));
  if (!propia.bits || !propia.codec || originales.length < MIN_COPIAS) return '';
  const iguales = originales.filter(({ codec }) => codec === propia.codec);
  // `total`: el bitrate incluye el audio, así que no puede ser idéntico al de otro.
  if (!propia.total && iguales.some(({ bits }) => Math.abs(bits / propia.bits - 1) <= MISMO_VIDEO)) return 'WEB-DL';
  const bits = iguales.map(original => original.bits).sort((a, b) => a - b);
  const convertido = !bits.length || propia.bits < DEL_MINIMO * bits[0] || propia.bits < DEL_MEDIO * bits[bits.length >> 1]
    || (propia.nombres || []).some(nombre => RECODIFICADO.test(nombre));
  return convertido ? 'WEBRip' : '';
}

/**
 * Una versión y todas las de su obra → `{ origen, familia, copias, de }` o `null`.
 * `origen` queda vacío si viene de streaming pero no se sabe si es WEB-DL o WEBRip.
 */
export function compararMedidas(propia, versiones) {
  if (!(propia?.duracion >= 300)) return null;
  const mios = new Set(propia.nombres || []);
  const otras = versiones.filter(version => version !== propia && !(propia.id && version.id === propia.id) && FAMILIAS[version.origen] && !version.nombres.some(nombre => mios.has(nombre)))
    .map(version => ({ ...version, familia: FAMILIAS[version.origen] }));
  let prueba = null;
  for (const margen of MARGENES) {
    const cerca = otras.filter(({ duracion }) => Math.abs(duracion - propia.duracion) <= margen);
    prueba = acuerdo(cerca);
    if (prueba || cerca.length >= MIN_COPIAS * 2) break;
  }
  if (!prueba) return null;
  // Los capítulos solos fallan 1 de cada 10: no deciden, pero sí desmienten.
  const porCapitulos = acuerdo(otras.filter(({ cortes }) => mismosCapitulos(propia.cortes || [], cortes)));
  if (porCapitulos && porCapitulos.familia !== prueba.familia) return null;
  const origen = { disco: 'Blu-ray', tv: 'HDTV', dvd: 'DVD' }[prueba.familia] || tipoDeWeb(propia, otras);
  return { origen, ...prueba };
}

// Cómo llama TorrentClaw a cada origen (`sourceType`).
const TIPOS = { bluray: 'Blu-ray', webdl: 'WEB-DL', webrip: 'WEBRip', hdtv: 'HDTV', dvd: 'DVD', dvdrip: 'DVD' };

/**
 * Origen de un torrent que no lo dice → `{ origen, familia, segun }` o `null`.
 *
 *  - `versiones`: las de su obra, de `leerVersiones`.
 *  - `bytes`: tamaño exacto del vídeo, que encuentra el mismo archivo en otro torrent.
 *  - `ficha`: lo que TorrentClaw sabe de este info-hash (`{ nombre, tipo, medidas }`).
 */
export function averiguarOrigen(versiones = [], { hash = '', bytes = 0, ficha = null } = {}) {
  const buscado = String(hash).toLowerCase();
  const suyas = versiones.filter(version => version.hashes.includes(buscado)).sort((a, b) => b.duracion - a.duracion);
  const mismas = Number(bytes) >= TAMANO_UNICO ? versiones.filter(version => version.bytes === Number(bytes)) : [];
  // Con varios vídeos en el torrent manda el más largo.
  const propia = mismas[0] || suyas[0];

  // El mismo archivo, con otro nombre que sí lo dice.
  const declarados = [...new Set([propia, ...mismas].filter(Boolean).map(({ origen }) => origen).concat(deducirOrigen([], ficha?.nombre)).filter(Boolean))];
  if (declarados.length > 1 || declarados[0] === 'Other') return null;
  if (declarados.length) {
    return { origen: declarados[0], familia: FAMILIAS[declarados[0]], segun: `${[propia, ...mismas].some(version => version?.origen) ? 'RemuxDB' : 'TorrentClaw'}, otro nombre del mismo archivo` };
  }

  const medida = [propia, ficha?.medidas].filter(Boolean).map(version => compararMedidas(version, versiones)).find(Boolean) || null;
  const tipo = TIPOS[String(ficha?.tipo || '').toLowerCase().replace(/[^a-z]/g, '')] || '';
  if (medida && tipo && FAMILIAS[tipo] !== medida.familia) return null;
  if (medida?.origen) return { origen: medida.origen, familia: medida.familia, segun: `dura lo mismo que ${medida.copias} copias que lo dicen` };
  if (tipo) return { origen: tipo, familia: FAMILIAS[tipo], segun: 'TorrentClaw' };
  return medida ? { origen: '', familia: medida.familia, segun: `dura lo mismo que ${medida.copias} copias de streaming` } : null;
}
