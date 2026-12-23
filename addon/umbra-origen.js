/**
 * De dónde sale una copia que no lo dice en su nombre.
 *
 * Al recodificar un vídeo cambian el códec, el peso y el audio, pero no el máster:
 * la duración al fotograma y los capítulos se conservan. El disco y la plataforma
 * de streaming casi nunca comparten los dos. Así que se comparan las medidas del
 * archivo (las lee RemuxDB) con las de las copias de la misma obra que sí dicen su
 * origen. Si las que coinciden no están casi todas de acuerdo, no se responde.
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

const numero = valor => (Number(valor) > 0 ? Number(valor) : 0);
const nombresDe = version => (Array.isArray(version?.sources) ? version.sources : []).map(fuente => String(fuente?.filename || '')).filter(Boolean);
const baseDe = nombre => comparableTitle(nombre.split('/').pop().replace(/\.[a-z0-9]{2,4}$/i, ''));

function origenDeclarado(version) {
  const hallados = new Set(nombresDe(version).map(nombre => deducirOrigen([nombre])).filter(Boolean));
  return hallados.size === 1 ? [...hallados][0] : '';
}

function videoDe(version) {
  const pistas = Array.isArray(version?.tracks) ? version.tracks : [];
  const video = pistas.find(pista => pista?.kind === 'video') || {};
  const audio = pistas.filter(pista => pista?.kind === 'audio').reduce((suma, pista) => suma + numero(pista.bit_rate), 0);
  return { codec: String(video.codec || ''), ancho: numero(video.width), bits: numero(video.bit_rate) || Math.max(0, numero(version?.bitrate) - audio) };
}

/** Cortes de los capítulos; `[]` si son pocos o están puestos cada tantos minutos justos. */
function capitulosDe(version) {
  const cortes = (Array.isArray(version?.chapters) ? version.chapters : []).map(({ start_time: inicio } = {}) => Number(inicio)).filter(inicio => inicio > 1);
  const tramos = cortes.slice(1).map((corte, i) => corte - cortes[i]);
  return cortes.length >= 4 && Math.max(...tramos) - Math.min(...tramos) > 2 ? cortes : [];
}

const mismosCapitulos = (unos, otros) => unos.length > 0 && Math.abs(unos.length - otros.length) <= 2
  && unos.filter(corte => otros.some(otro => Math.abs(otro - corte) <= MARGEN_CAPITULO)).length >= Math.max(4, unos.length * 0.8);

/** La familia en la que están de acuerdo casi todas, contando una vez cada nombre. */
function acuerdo(copias) {
  const votos = new Map();
  for (const { nombre, familia } of copias) votos.set(nombre, familia);
  const cuenta = new Map();
  for (const familia of votos.values()) cuenta.set(familia, (cuenta.get(familia) || 0) + 1);
  const [familia, a_favor] = [...cuenta].sort((a, b) => b[1] - a[1])[0] || ['', 0];
  return a_favor >= MIN_COPIAS && a_favor / votos.size >= ACUERDO ? { familia, a_favor, de: votos.size } : null;
}

/** `propia` y las demás versiones de la obra → `{ origen, copias, por }` o `null`. */
export function compararMedidas(propia, versiones) {
  const duracion = numero(propia?.duration);
  if (duracion < 300) return null;
  const mios = new Set(nombresDe(propia).map(baseDe));
  const otras = versiones.filter(version => version !== propia && !(propia.content_hash && version.content_hash === propia.content_hash))
    .map(version => ({ version, origen: origenDeclarado(version), nombre: baseDe(nombresDe(version)[0] || '') }))
    .filter(({ origen, nombre }) => FAMILIAS[origen] && nombre && !mios.has(nombre))
    .map(copia => ({ ...copia, familia: FAMILIAS[copia.origen] }));

  const cortes = capitulosDe(propia);
  const porCapitulos = acuerdo(otras.filter(({ version }) => mismosCapitulos(cortes, capitulosDe(version))));
  let porDuracion = null;
  for (const margen of MARGENES) {
    const cerca = otras.filter(({ version }) => Math.abs(numero(version.duration) - duracion) <= margen);
    porDuracion = acuerdo(cerca);
    if (porDuracion || cerca.length >= MIN_COPIAS * 2) break;
  }
  if (porCapitulos && porDuracion && porCapitulos.familia !== porDuracion.familia) return null;
  // Los capítulos solos aciertan 9 de cada 10; la duración, 98 de cada 100.
  const prueba = porDuracion;
  if (!prueba) return null;
  const por = porCapitulos ? 'duración y capítulos' : 'duración';
  const datos = { copias: prueba.a_favor, de: prueba.de, por };
  if (prueba.familia === 'disco') return { origen: 'Blu-ray', ...datos };
  if (prueba.familia !== 'web') return { origen: prueba.familia === 'tv' ? 'HDTV' : 'DVD', ...datos };
  // WEB-DL es el vídeo de la plataforma sin tocar: su bitrate es el de otra copia que lo
  // sea. Si no coincide con ninguna, se ha convertido, que es lo que UMBRA llama WEBRip.
  const video = videoDe(propia);
  const originales = otras.filter(({ origen, nombre }) => origen === 'WEB-DL' && !/\bx ?26[45]\b/.test(nombre)).map(({ version }) => videoDe(version))
    .filter(otro => otro.bits && otro.codec === video.codec && Math.abs(otro.ancho - video.ancho) <= 8);
  if (!video.bits || !originales.length) return { origen: 'WEBRip', dudoso: true, ...datos };
  return { origen: originales.some(otro => Math.abs(otro.bits / video.bits - 1) <= 0.03) ? 'WEB-DL' : 'WEBRip', ...datos };
}

/**
 * Origen del vídeo de un torrent con las versiones que RemuxDB conoce de su obra.
 * `bytes`, el tamaño exacto del vídeo, encuentra el mismo archivo en otro torrent.
 */
export function origenPorMedidas(versiones, { hash = '', bytes = 0 } = {}) {
  const lista = Array.isArray(versiones) ? versiones : [];
  const buscado = String(hash).toLowerCase();
  const suyas = lista.filter(version => (version?.sources || []).some(fuente => String(fuente?.torrent_info_hash || '').toLowerCase() === buscado));
  const mismas = Number(bytes) >= TAMANO_UNICO ? lista.filter(version => Number(version?.size) === Number(bytes)) : [];
  // Con varios vídeos en el torrent manda el más largo.
  const propia = mismas[0] || suyas.sort((a, b) => numero(b.duration) - numero(a.duration))[0];
  if (!propia) return null;
  const copias = [...new Set([propia, ...mismas])];
  const declarados = new Set(copias.map(origenDeclarado).filter(Boolean));
  if (declarados.size === 1) return { origen: [...declarados][0], copias: 1, de: 1, por: 'otro nombre del mismo archivo' };
  return declarados.size ? null : compararMedidas(propia, lista);
}
