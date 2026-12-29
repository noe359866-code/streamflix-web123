/**
 * Sesión de UMBRA entre ejecuciones.
 *
 * El sitio cambia cada cierto tiempo el identificador de la sesión y lo entrega
 * en `Set-Cookie`. El bot lo adoptaba mientras corría y lo perdía al terminar: el
 * secreto `UMBRA_COOKIE` se quedaba con el viejo y la tanda siguiente no entraba.
 *
 * Aquí se guarda el nuevo en un archivo que los flujos conservan en la caché de
 * Actions. El repositorio es público, así que va cifrado (AES-256-GCM) con una
 * clave que sale del propio secreto: sin él no se puede leer, y al poner una
 * cookie nueva el archivo anterior deja de abrirse y se ignora solo.
 *
 * No alarga la sesión: UMBRA la cierra a los 7 días de iniciarla.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const VERSION = 1;
// Con un secreto corto se podría adivinar la clave probando: mejor no guardar.
const MIN_SECRETO = 20;
const VALOR = /^[^\s;,]{1,4096}$/;
const DIA_MS = 86_400_000;
const DIAS_MAXIMOS = 7;
// Con dos tandas al día, el aviso sale en las tres últimas.
const DIAS_AVISO = 5.5;

const claveDe = (secreto, sal) => Buffer.from(hkdfSync('sha256', secreto, sal, 'umbra-sesion', 32));

/** `desde`: cuándo se vio por primera vez este secreto (ms). */
export function sellarSesion(secreto, cookies, desde = 0) {
  const base = String(secreto || '').trim();
  if (base.length < MIN_SECRETO) return '';
  const sal = randomBytes(16);
  const iv = randomBytes(12);
  const cifrador = createCipheriv('aes-256-gcm', claveDe(base, sal), iv);
  const datos = Buffer.concat([cifrador.update(JSON.stringify({ desde, pares: [...cookies] }), 'utf8'), cifrador.final()]);
  const [s, i, t, d] = [sal, iv, cifrador.getAuthTag(), datos].map(parte => parte.toString('base64'));
  return JSON.stringify({ v: VERSION, s, i, t, d });
}

/** `{ desde, pares: [[nombre, valor]] }`, o `null` si es de otro secreto, está roto o no existe. */
export function abrirSesion(secreto, texto) {
  try {
    const { v, s, i, t, d } = JSON.parse(texto);
    if (v !== VERSION) return null;
    const [sal, iv, sello, datos] = [s, i, t, d].map(parte => Buffer.from(parte, 'base64'));
    if (sello.length !== 16) return null;
    const descifrador = createDecipheriv('aes-256-gcm', claveDe(String(secreto || '').trim(), sal), iv);
    descifrador.setAuthTag(sello);
    const { desde, pares } = JSON.parse(Buffer.concat([descifrador.update(datos), descifrador.final()]).toString('utf8'));
    return { desde: Number(desde) || 0, pares: pares.filter(([nombre, valor]) => typeof nombre === 'string' && VALOR.test(valor)) };
  } catch {
    return null;
  }
}

/**
 * Resuelve el valor de la cookie desde `UMBRA_COOKIE` o, si está vacío, desde
 * el archivo indicado en `UMBRA_COOKIE_FILE` (útil en local sin pegarla en el entorno).
 */
export function resolverCookieEnv(env = process.env, leer = ruta => (existsSync(ruta) ? readFileSync(ruta, 'utf8') : '')) {
  return resolverCookieDetallada(env, leer).cookie;
}

/** Igual que `resolverCookieEnv`, pero indica de dónde salió sin exponer nunca el valor. */
export function resolverCookieDetallada(env = process.env, leer = ruta => (existsSync(ruta) ? readFileSync(ruta, 'utf8') : '')) {
  const directa = String(env?.UMBRA_COOKIE || '').trim();
  if (directa) return { cookie: directa, fuente: 'UMBRA_COOKIE' };
  const archivo = String(env?.UMBRA_COOKIE_FILE || '').trim();
  if (!archivo) return { cookie: '', fuente: '' };
  try {
    const desdeArchivo = String(leer(archivo) || '').trim();
    return desdeArchivo ? { cookie: desdeArchivo, fuente: 'UMBRA_COOKIE_FILE' } : { cookie: '', fuente: '' };
  } catch {
    return { cookie: '', fuente: '' };
  }
}

/** `UMBRA_SESION` es la ruta del archivo; sin ella no se lee ni se guarda nada. */
export function crearSesionGuardada({
  env = process.env, leer = ruta => (existsSync(ruta) ? readFileSync(ruta, 'utf8') : ''),
  escribir = (ruta, texto) => writeFileSync(ruta, texto, { mode: 0o600 }), ahora = Date.now
} = {}) {
  const ruta = String(env.UMBRA_SESION || '').trim();
  const secreto = resolverCookieEnv(env, leer);
  let desde = 0;
  return {
    /** Pone en `cookies` los valores guardados y dice si cambió alguno. */
    recuperar(cookies) {
      if (!ruta) return false;
      let guardada = null;
      try { guardada = abrirSesion(secreto, leer(ruta)); } catch { /* como si no hubiera */ }
      // Secreto nuevo: se apunta la fecha para avisar antes de que caduque.
      if (!guardada) { this.guardar(cookies); return false; }
      desde = guardada.desde;
      let cambio = false;
      for (const [nombre, valor] of guardada.pares) {
        // Solo las que trae el secreto: el archivo no añade cookies nuevas.
        if (!cookies.has(nombre) || cookies.get(nombre) === valor) continue;
        cookies.set(nombre, valor);
        cambio = true;
      }
      return cambio;
    },
    guardar(cookies) {
      if (!ruta) return false;
      try {
        desde ||= ahora();
        const sellada = sellarSesion(secreto, cookies, desde);
        if (!sellada) return false;
        escribir(ruta, sellada);
        return true;
      } catch {
        return false;
      }
    },
    /** Estado sin secretos de la sesión guardada: edad, caducidad y aviso. */
    estado() {
      const dias = desde ? Math.max(0, (ahora() - desde) / DIA_MS) : 0;
      const diasRestantes = desde ? Math.max(0, DIAS_MAXIMOS - dias) : null;
      return {
        configurada: Boolean(ruta),
        ruta: ruta || null,
        sellada: Boolean(desde),
        desde: desde ? new Date(desde).toISOString() : null,
        dias: desde ? Number(dias.toFixed(2)) : null,
        diasRestantes: diasRestantes !== null ? Number(diasRestantes.toFixed(2)) : null,
        porCaducar: Boolean(desde && dias >= DIAS_AVISO),
        caducada: Boolean(desde && dias >= DIAS_MAXIMOS),
        aviso: this.aviso()
      };
    },
    /** Aviso cuando a la sesión le queda poco: UMBRA la cierra a los 7 días. */
    aviso() {
      const dias = desde ? (ahora() - desde) / DIA_MS : 0;
      if (dias < DIAS_AVISO) return '';
      return `La cookie de UMBRA lleva ${Math.floor(dias)} días en uso y el sitio cierra cada sesión a los ${DIAS_MAXIMOS}: copia una nueva en UMBRA_COOKIE para que el bot no se pare.`;
    }
  };
}

/**
 * Cabeceras `Set-Cookie` de una respuesta, con o sin `getSetCookie`.
 *
 * `Headers.getSetCookie()` es la forma correcta (Node 20+, undici), pero no
 * todos los `fetcher` la exponen: los que solo devuelven `get('set-cookie')`
 * dejaban pasar todas las renovaciones del sitio sin guardar ninguna.
 */
export function setCookiesDe(response) {
  const headers = response?.headers;
  if (!headers) return [];
  if (typeof headers.getSetCookie === 'function') {
    const lista = headers.getSetCookie();
    if (Array.isArray(lista) && lista.length) return lista;
  }
  if (typeof headers.raw === 'function') {
    const crudo = headers.raw();
    const lista = crudo?.['set-cookie'];
    if (Array.isArray(lista) && lista.length) return lista;
  }
  const unica = typeof headers.get === 'function' ? headers.get('set-cookie') : '';
  // Un `Set-Cookie` suelto no se parte por comas: `Expires` también las lleva.
  return unica ? [unica] : [];
}

/**
 * Adopta las cookies nuevas de una respuesta. Devuelve cuántas cambiaron.
 *
 * Por defecto solo **renueva** las que ya venían en el secreto: una respuesta
 * puede traer cookies de analítica o de visitante y no deben acabar en la
 * cabecera que se manda a UMBRA (`admitirNuevas: false`). El acceso con la
 * cuenta sí las admite, porque ahí la cookie de sesión puede ser nueva del todo.
 *
 * Una cookie que el sitio borra no es la nueva: guardarla dejaría al bot fuera.
 */
export function aplicarSetCookie(response, cookies, { admitirNuevas = false } = {}) {
  let cambios = 0;
  for (const linea of setCookiesDe(response)) {
    const [, name, value] = String(linea).match(/^\s*([^=;\s]+)=([^;]+)/) || [];
    if (!name || !value) continue;
    if (/;\s*max-age=(?:0|-\d+)\s*(?:;|$)|;\s*expires=[^;]*\b1970\b/i.test(linea)) continue;
    if (!admitirNuevas && !cookies.has(name)) continue;
    if (cookies.get(name) === value) continue;
    cookies.set(name, value);
    cambios += 1;
  }
  return cambios;
}

/**
 * Peticiones a UMBRA con la cookie al día: como un navegador, se adopta la que
 * mande el sitio. Solo para UMBRA: el buscador usa el `fetcher` sin cookie.
 */
export function conSesion(fetcher, cookies, alCambiar = () => {}) {
  return async (url, options = {}) => {
    const Cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await fetcher(url, { ...options, headers: { ...options.headers, Cookie } });
    // Sin sesión también manda una, pero es la de un visitante.
    if (response?.status === 401 || (response?.status >= 300 && response?.status < 400)) return response;
    if (aplicarSetCookie(response, cookies)) alCambiar();
    return response;
  };
}
