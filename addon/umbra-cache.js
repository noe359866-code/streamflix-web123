/**
 * Caché persistente entre tandas para el aportador de UMBRA (dentro de `.umbra-estado.json`).
 *
 * Cada ejecución de GitHub Actions arrancaba con memoria vacía y repetía las mismas
 * llamadas a UMBRA (búsquedas de fichas, inspecciones de torrents, comprobaciones de
 * duplicados) y a RemuxDB cada pocas horas.
 *
 * Guarda solo datos públicos o técnicos no sensibles (nunca cookies ni CSRF), con TTL
 * por cubo, límite LRU y poda automática de caducados.
 */

const DIA_MS = 86_400_000;

export const TTL_CACHE = {
  obras: 14 * DIA_MS,
  inspecciones: 7 * DIA_MS,
  duplicados: 2 * DIA_MS,
  audio: 14 * DIA_MS
};

export const MAX_CACHE = {
  obras: 800,
  inspecciones: 600,
  duplicados: 800,
  audio: 600,
  sinTorrent: 1500,
  rescates: 400
};

const cuboObj = (obj, clave) => (obj && typeof obj[clave] === 'object' && obj[clave] && !Array.isArray(obj[clave]) ? obj[clave] : {});

function podarLru(entradas, max, now) {
  const validas = Object.entries(entradas || {})
    .filter(([, item]) => item && typeof item === 'object' && (!item.hasta || Date.parse(item.hasta) > now))
    .sort((a, b) => String(b[1].ts || '').localeCompare(String(a[1].ts || '')));
  return Object.fromEntries(validas.slice(0, max));
}

/**
 * Crea la caché persistente de una tanda.
 * `raw` es el subobjeto `cache` leído de `.umbra-estado.json`.
 */
export function crearCacheUmbra({ raw = {}, now = Date.now } = {}) {
  const datos = {
    obras: { ...cuboObj(raw, 'obras') },
    inspecciones: { ...cuboObj(raw, 'inspecciones') },
    duplicados: { ...cuboObj(raw, 'duplicados') },
    audio: { ...cuboObj(raw, 'audio') },
    sinTorrent: { ...cuboObj(raw, 'sinTorrent') },
    rescates: { ...cuboObj(raw, 'rescates') }
  };
  const stats = { aciertos: 0, fallos: 0 };

  const leer = (cubo, clave) => {
    const k = String(clave || '').trim();
    if (!k) return null;
    const entrada = datos[cubo]?.[k];
    if (!entrada) { stats.fallos += 1; return null; }
    if (entrada.hasta && Date.parse(entrada.hasta) <= now()) {
      delete datos[cubo][k];
      stats.fallos += 1;
      return null;
    }
    stats.aciertos += 1;
    return entrada;
  };

  const escribir = (cubo, clave, valor, ttlMs) => {
    const k = String(clave || '').trim();
    if (!k) return;
    const ts = new Date(now()).toISOString();
    datos[cubo][k] = { ...valor, ts, hasta: new Date(now() + ttlMs).toISOString() };
    const claves = Object.keys(datos[cubo]);
    if (claves.length > MAX_CACHE[cubo] * 1.15) {
      datos[cubo] = podarLru(datos[cubo], MAX_CACHE[cubo], now());
    }
  };

  return {
    // Obras de UMBRA (por imdb, tmdb o titulo|anio)
    getObra(clave) {
      const e = leer('obras', clave);
      return e ? e.dato : null;
    },
    setObra(clave, dato, ttlMs = TTL_CACHE.obras) {
      if (dato && typeof dato === 'object') escribir('obras', clave, { dato }, ttlMs);
    },

    // Inspecciones de magnet en UMBRA (por infoHash)
    getInspeccion(infoHash) {
      const e = leer('inspecciones', String(infoHash || '').toLowerCase());
      return e ? e.dato : null;
    },
    setInspeccion(infoHash, dato, ttlMs = TTL_CACHE.inspecciones) {
      const h = String(infoHash || '').toLowerCase();
      if (/^[a-f0-9]{40}$/.test(h) && dato && Array.isArray(dato.files) && dato.files.length) {
        escribir('inspecciones', h, { dato }, ttlMs);
      }
    },

    // Comprobaciones de duplicados (por workId:hash:res)
    getDuplicado(clave) {
      const e = leer('duplicados', clave);
      return e ? { duplicado: Boolean(e.duplicado), detalle: e.detalle || '' } : null;
    },
    setDuplicado(clave, duplicado, detalle = '', ttlMs = TTL_CACHE.duplicados) {
      escribir('duplicados', clave, { duplicado: Boolean(duplicado), detalle: String(detalle || '').slice(0, 240) }, ttlMs);
    },

    // Audio real de RemuxDB/TorrentClaw (por imdb:season:episode)
    getAudio(clave) {
      return leer('audio', clave) || null;
    },
    setAudio(clave, dato, ttlMs = TTL_CACHE.audio) {
      if (dato && Array.isArray(dato.pares)) escribir('audio', clave, dato, ttlMs);
    },

    // Títulos sin torrent aprovechable (backoff adaptativo)
    getSinTorrent(clave) {
      const k = String(clave || '').trim();
      if (!k) return null;
      const e = datos.sinTorrent[k];
      if (!e) return null;
      if (e.hasta && Date.parse(e.hasta) <= now()) {
        delete datos.sinTorrent[k];
        return null;
      }
      return e;
    },
    setSinTorrent(clave, { motivo = 'sin_fuente', dias = 7 } = {}) {
      const ttl = Math.max(1, Math.min(30, Number(dias) || 7)) * DIA_MS;
      escribir('sinTorrent', clave, { motivo: String(motivo || 'sin_fuente') }, ttl);
    },
    limpiarSinTorrent(clave) {
      delete datos.sinTorrent[String(clave || '').trim()];
    },

    // Backoff de borradores que ya se intentaron rescatar sin éxito
    getRescateBorrador(id, revision) {
      const k = String(id || '').trim();
      const e = datos.rescates[k];
      if (!e) return null;
      if (revision && Number(e.revision) !== Number(revision)) {
        delete datos.rescates[k];
        return null;
      }
      if (e.hasta && Date.parse(e.hasta) <= now()) {
        delete datos.rescates[k];
        return null;
      }
      return e;
    },
    setRescateBorrador(id, { revision = 1, motivo = '', dias = 5 } = {}) {
      const ttl = Math.max(0.5, Math.min(30, Number(dias) || 5)) * DIA_MS;
      const prev = datos.rescates[String(id)];
      const fallos = (Number(prev?.fallos) || 0) + 1;
      escribir('rescates', id, { revision: Number(revision) || 1, motivo: String(motivo || '').slice(0, 200), fallos }, ttl);
    },
    limpiarRescateBorrador(id) {
      delete datos.rescates[String(id || '').trim()];
    },

    estadisticas() {
      return {
        aciertos: stats.aciertos,
        fallos: stats.fallos,
        obras: Object.keys(datos.obras).length,
        inspecciones: Object.keys(datos.inspecciones).length,
        duplicados: Object.keys(datos.duplicados).length,
        audio: Object.keys(datos.audio).length,
        sinTorrent: Object.keys(datos.sinTorrent).length
      };
    },

    serializar() {
      const t = now();
      return {
        obras: podarLru(datos.obras, MAX_CACHE.obras, t),
        inspecciones: podarLru(datos.inspecciones, MAX_CACHE.inspecciones, t),
        duplicados: podarLru(datos.duplicados, MAX_CACHE.duplicados, t),
        audio: podarLru(datos.audio, MAX_CACHE.audio, t),
        sinTorrent: podarLru(datos.sinTorrent, MAX_CACHE.sinTorrent, t),
        rescates: podarLru(datos.rescates, MAX_CACHE.rescates, t)
      };
    }
  };
}

/** Días de backoff recomendados cuando un título no tiene torrent español aprovechable. */
export function diasBackoffSinTorrent({ anio = null, ahora = Date.now(), motivo = 'sin_fuente' } = {}) {
  const currentYear = new Date(ahora).getUTCFullYear();
  if (motivo === 'sin_idioma') return 5;
  if (motivo === 'grabacion_cine' || motivo === 'mala_calidad') return 4;
  if (anio && currentYear - Number(anio) <= 1) return 2; // estreno reciente: puede salir pronto
  return 7;
}
