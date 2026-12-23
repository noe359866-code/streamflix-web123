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

const claveDe = (secreto, sal) => Buffer.from(hkdfSync('sha256', secreto, sal, 'umbra-sesion', 32));

export function sellarSesion(secreto, cookies) {
  const base = String(secreto || '').trim();
  if (base.length < MIN_SECRETO) return '';
  const sal = randomBytes(16);
  const iv = randomBytes(12);
  const cifrador = createCipheriv('aes-256-gcm', claveDe(base, sal), iv);
  const datos = Buffer.concat([cifrador.update(JSON.stringify([...cookies]), 'utf8'), cifrador.final()]);
  const [s, i, t, d] = [sal, iv, cifrador.getAuthTag(), datos].map(parte => parte.toString('base64'));
  return JSON.stringify({ v: VERSION, s, i, t, d });
}

/** Pares `[nombre, valor]`, o vacío si es de otro secreto, está roto o no existe. */
export function abrirSesion(secreto, texto) {
  try {
    const { v, s, i, t, d } = JSON.parse(texto);
    if (v !== VERSION) return [];
    const [sal, iv, sello, datos] = [s, i, t, d].map(parte => Buffer.from(parte, 'base64'));
    if (sello.length !== 16) return [];
    const descifrador = createDecipheriv('aes-256-gcm', claveDe(String(secreto || '').trim(), sal), iv);
    descifrador.setAuthTag(sello);
    const pares = JSON.parse(Buffer.concat([descifrador.update(datos), descifrador.final()]).toString('utf8'));
    return pares.filter(([nombre, valor]) => typeof nombre === 'string' && VALOR.test(valor));
  } catch {
    return [];
  }
}

/** `UMBRA_SESION` es la ruta del archivo; sin ella no se lee ni se guarda nada. */
export function crearSesionGuardada({
  env = process.env, leer = ruta => (existsSync(ruta) ? readFileSync(ruta, 'utf8') : ''),
  escribir = (ruta, texto) => writeFileSync(ruta, texto, { mode: 0o600 })
} = {}) {
  const ruta = String(env.UMBRA_SESION || '').trim();
  const secreto = String(env.UMBRA_COOKIE || '');
  return {
    /** Pone en `cookies` los valores guardados y dice si cambió alguno. */
    recuperar(cookies) {
      if (!ruta) return false;
      let texto = '';
      try { texto = leer(ruta); } catch { return false; }
      let cambio = false;
      for (const [nombre, valor] of abrirSesion(secreto, texto)) {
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
        const sellada = sellarSesion(secreto, cookies);
        if (!sellada) return false;
        escribir(ruta, sellada);
        return true;
      } catch {
        return false;
      }
    }
  };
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
    let cambio = false;
    for (const linea of response?.headers?.getSetCookie?.() || []) {
      const [, name, value] = linea.match(/^\s*([^=;\s]+)=([^;]+)/) || [];
      if (!cookies.has(name) || cookies.get(name) === value) continue;
      cookies.set(name, value);
      cambio = true;
    }
    if (cambio) alCambiar();
    return response;
  };
}
