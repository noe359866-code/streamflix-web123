/**
 * Renovación de la cookie de sesión de UMBRA con la cuenta.
 *
 * El sitio cierra cada sesión a los 7 días y cambia su identificador cuando le
 * parece. `addon/umbra-sesion.js` adopta el identificador nuevo mientras el bot
 * corre, pero si la sesión muere del todo (caducó, se cerró desde otro sitio)
 * no hay nada que adoptar: hasta ahora había que copiar una cookie a mano.
 *
 * Aquí se inicia sesión como lo haría una persona: se abre la pantalla de acceso,
 * se lee su `<form>` real (no se adivina el endpoint), se rellenan usuario y
 * contraseña, se conservan los campos ocultos (CSRF) y se adoptan las cookies
 * que devuelva el sitio. Después se comprueba contra `/api/sesion`.
 *
 * Reglas de seguridad:
 * - Solo HTTPS y solo el origen de `UMBRA_BASE_URL`: las credenciales no salen
 *   de ahí, ni siquiera si el sitio redirige a otro host.
 * - La contraseña no se registra, no se devuelve y no entra en el informe: el
 *   resumen solo lleva nombres de campo, rutas y una huella de la cookie.
 * - Si el acceso pide captcha o el sitio rechaza las credenciales, se aborta y
 *   se sigue con la cookie del secreto: nunca se reintenta a ciegas.
 */
import { createHash } from 'node:crypto';
import { DEFAULT_LOGIN_PATHS, DEFAULT_UMBRA_BASE, DEFAULT_USER_AGENT, detectSession, normalizeUmbraBase, parseHtmlForms } from './umbra-aportar.js';
import { aplicarSetCookie } from './umbra-sesion.js';

export const RUTAS_ACCESO = [...new Set([...DEFAULT_LOGIN_PATHS, '/iniciar-sesion', '/signin', '/sesion'])];
// Nombres habituales del campo de cuenta y del de contraseña en español.
const CAMPO_USUARIO = /(?:^|[_\-.])(?:usuario|user(?:name)?|email|e-?mail|correo|login|nick|cuenta|account|identificador)(?:$|[_\-.]|\d)/i;
const CAMPO_CLAVE = /(?:password|passwd|pass|clave|contrasen?a|contrasena)/i;
const CAMPO_CAPTCHA = /captcha|turnstile/i;
const CAPTCHA_HTML = /g-recaptcha|h-captcha|cf-turnstile|recaptcha\/api\.js|challenges\.cloudflare\.com/i;
const MAX_HTML = 512 * 1024;
const MAX_REDIRECCIONES = 4;
const TIMEOUT_MS = 20_000;
const CLAVE_MINIMA = 4;

const limpio = valor => String(valor ?? '').trim();

/** Credenciales de la cuenta desde el entorno. Nunca se registran. */
export function credencialesDe(env = {}) {
  const usuario = limpio(env.UMBRA_USUARIO);
  const clave = String(env.UMBRA_CLAVE ?? '');
  const faltan = [
    !usuario && 'UMBRA_USUARIO',
    clave.trim().length < CLAVE_MINIMA && 'UMBRA_CLAVE'
  ].filter(Boolean);
  return { usuario, clave, configuradas: faltan.length === 0, faltan };
}

const tieneClave = form => Boolean(form?.fields?.some(field => field.type === 'password' || CAMPO_CLAVE.test(field.name)));
const tieneUsuario = form => Boolean(form?.fields?.some(field => field.type !== 'hidden' && field.type !== 'password' && CAMPO_USUARIO.test(field.name)));

/**
 * El formulario de acceso entre los de la página: `POST`, con contraseña y, si
 * se puede, con un campo de cuenta reconocible. Los de registro o de cambio de
 * contraseña no compiten con él.
 */
export function elegirFormularioDeAcceso(forms = []) {
  const candidatos = (Array.isArray(forms) ? forms : [])
    .filter(form => form && form.method === 'post' && form.action && tieneClave(form))
    .map(form => ({
      form,
      puntos: (tieneUsuario(form) ? 4 : -4)
        + (/\/(?:acceso|login|entrar|sesion|signin|iniciar)/i.test(form.action) ? 3 : 0)
        + (form.fields.some(field => CAMPO_CAPTCHA.test(field.name)) ? -2 : 0)
    }))
    .sort((a, b) => b.puntos - a.puntos);
  return candidatos.length && candidatos[0].puntos > 0 ? candidatos[0].form : null;
}

/**
 * Cuerpo del `POST` de acceso. Conserva todos los campos del formulario (CSRF y
 * ocultos incluidos) y solo cambia los dos que son credenciales.
 */
export function planDeAcceso(form, { usuario = '', clave = '' } = {}) {
  if (!form?.action) return { ok: false, motivo: 'sin_formulario', detalle: 'la página de acceso no trae un formulario POST' };
  const campoClave = form.fields.find(field => field.type === 'password') || form.fields.find(field => CAMPO_CLAVE.test(field.name));
  const campoUsuario = form.fields.find(field => field !== campoClave && field.type !== 'hidden' && CAMPO_USUARIO.test(field.name))
    || form.fields.find(field => field !== campoClave && ['text', 'email', 'tel'].includes(field.type));
  if (!campoClave) return { ok: false, motivo: 'sin_formulario', detalle: 'el formulario de acceso no pide contraseña' };
  if (!campoUsuario) return { ok: false, motivo: 'sin_formulario', detalle: 'el formulario de acceso no pide usuario ni correo' };
  if (form.fields.some(field => CAMPO_CAPTCHA.test(field.name))) {
    return { ok: false, motivo: 'captcha', detalle: 'el acceso pide un captcha: no se resuelve por código' };
  }
  const cuerpo = form.fields.map(field => {
    if (field === campoClave) return [field.name, String(clave)];
    if (field === campoUsuario) return [field.name, String(usuario)];
    return [field.name, String(field.value ?? '')];
  });
  return {
    ok: true,
    action: form.action,
    enctype: form.enctype,
    cuerpo,
    campos: { usuario: campoUsuario.name, clave: campoClave.name }
  };
}

const huellaDe = cookies => {
  const sesion = [...cookies].find(([nombre]) => /umbra/i.test(nombre)) || [...cookies][0];
  return sesion ? createHash('sha256').update(String(sesion[1])).digest('hex').slice(0, 12) : null;
};

const htmlDe = async response => {
  if (typeof response?.text !== 'function') return '';
  try {
    return String(await response.text() || '').slice(0, MAX_HTML);
  } catch {
    return '';
  }
};

/**
 * Inicia sesión con la cuenta y deja en `cookies` la sesión nueva.
 *
 * Devuelve `{ ok, motivo, detalle, resumen }`. Los motivos posibles son
 * `sin_credenciales`, `sin_formulario`, `captcha`, `credenciales_rechazadas`,
 * `redireccion_externa`, `red` y `no_verificada`; nunca incluye la contraseña.
 */
export async function renovarSesion({
  fetcher, cookies = new Map(), env = {}, base = '', sesion = null,
  userAgent = '', timeoutMs = TIMEOUT_MS, ahora = Date.now
} = {}) {
  const resumen = { cuando: new Date(ahora()).toISOString(), peticiones: 0, ruta: null, campos: null, motivo: '' };
  const credenciales = credencialesDe(env);
  if (!credenciales.configuradas) {
    return { ok: false, motivo: 'sin_credenciales', detalle: `faltan ${credenciales.faltan.join(' y ')}`, resumen };
  }
  const origen = normalizeUmbraBase(limpio(base || env.UMBRA_BASE_URL || DEFAULT_UMBRA_BASE));
  if (!origen) return { ok: false, motivo: 'red', detalle: 'UMBRA_BASE_URL no es un origen HTTPS público', resumen };
  const agente = limpio(userAgent || env.UMBRA_USER_AGENT || DEFAULT_USER_AGENT) || DEFAULT_USER_AGENT;
  const cabecera = () => [...cookies].map(([nombre, valor]) => `${nombre}=${valor}`).join('; ');

  const pedir = async (url, options = {}) => {
    resumen.peticiones += 1;
    return fetcher(url, {
      ...options,
      redirect: 'manual',
      headers: {
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'es-MX,es;q=0.9,en;q=0.5',
        'User-Agent': agente,
        ...(cookies.size ? { Cookie: cabecera() } : {}),
        ...options.headers
      },
      signal: AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || TIMEOUT_MS))
    });
  };

  const mismoOrigen = url => {
    try { return new URL(url).origin === new URL(origen).origin; } catch { return false; }
  };
  // Toda salida correcta guarda la sesión nueva antes de volver, venga del
  // formulario, de la redirección o de la comprobación con la API.
  const dentro = detalle => {
    if (sesion?.guardar) sesion.guardar(cookies);
    return { ok: true, motivo: '', detalle, resumen: { ...resumen, cookie: huellaDe(cookies) } };
  };

  // 1) Pantalla de acceso: la que diga UMBRA_LOGIN_PATH o las habituales.
  const rutas = [...new Set([limpio(env.UMBRA_LOGIN_PATH), ...RUTAS_ACCESO].filter(Boolean))]
    .map(ruta => { try { return new URL(ruta, `${origen}/`).href; } catch { return ''; } })
    .filter(mismoOrigen);
  let formulario = null;
  let captcha = '';
  try {
    for (const ruta of rutas) {
      const response = await pedir(ruta);
      aplicarSetCookie(response, cookies, { admitirNuevas: true });
      if (Number(response?.status) !== 200) continue;
      const html = await htmlDe(response);
      if (detectSession(html).autenticada) {
        resumen.ruta = new URL(ruta).pathname;
        return { ...dentro('la sesión ya estaba iniciada'), yaDentro: true };
      }
      if (CAPTCHA_HTML.test(html)) captcha = 'el acceso pide un captcha: no se resuelve por código';
      formulario = elegirFormularioDeAcceso(parseHtmlForms(html, ruta));
      if (formulario) { resumen.ruta = new URL(ruta).pathname; break; }
    }
  } catch (error) {
    return { ok: false, motivo: 'red', detalle: `no se pudo abrir la pantalla de acceso (${error?.message || 'error de red'})`, resumen };
  }
  if (!formulario) {
    return captcha
      ? { ok: false, motivo: 'captcha', detalle: captcha, resumen }
      : { ok: false, motivo: 'sin_formulario', detalle: 'no se encontró el formulario de acceso en la página', resumen };
  }
  if (!mismoOrigen(formulario.action)) {
    return { ok: false, motivo: 'redireccion_externa', detalle: 'el formulario de acceso apunta a otro origen', resumen };
  }

  // 2) Rellenar y enviar.
  const plan = planDeAcceso(formulario, { usuario: credenciales.usuario, clave: credenciales.clave });
  if (!plan.ok) return { ok: false, motivo: plan.motivo, detalle: plan.detalle, resumen };
  resumen.campos = plan.campos;
  let response;
  try {
    response = await pedir(plan.action, {
      method: 'POST',
      headers: {
        'Content-Type': plan.enctype === 'multipart/form-data'
          ? 'application/x-www-form-urlencoded'
          : plan.enctype || 'application/x-www-form-urlencoded',
        Origin: new URL(origen).origin,
        Referer: `${origen}${resumen.ruta || '/'}`
      },
      body: new URLSearchParams(plan.cuerpo).toString()
    });
  } catch (error) {
    return { ok: false, motivo: 'red', detalle: `no se pudo enviar el acceso (${error?.message || 'error de red'})`, resumen };
  }
  // Aquí llega la cookie nueva: puede venir en el 200 o en el 302 posterior.
  aplicarSetCookie(response, cookies, { admitirNuevas: true });

  // 3) Seguir la redirección (solo al mismo origen) y mirar si quedó dentro.
  let estado = Number(response?.status) || 0;
  for (let paso = 0; paso < MAX_REDIRECCIONES && estado >= 300 && estado < 400; paso += 1) {
    const destino = String(response?.headers?.get?.('location') || '');
    if (!destino) break;
    let url;
    try { url = new URL(destino, plan.action); } catch { break; }
    if (url.origin !== new URL(origen).origin) {
      return { ok: false, motivo: 'redireccion_externa', detalle: 'el acceso redirige a otro origen', resumen };
    }
    try {
      response = await pedir(url.href);
    } catch (error) {
      return { ok: false, motivo: 'red', detalle: `no se pudo seguir el acceso (${error?.message || 'error de red'})`, resumen };
    }
    aplicarSetCookie(response, cookies, { admitirNuevas: true });
    estado = Number(response?.status) || 0;
    if (estado === 200) {
      const html = await htmlDe(response);
      if (detectSession(html).autenticada) return dentro('sesión iniciada');
      if (CAPTCHA_HTML.test(html)) {
        return { ok: false, motivo: 'captcha', detalle: 'el sitio pide un captcha al iniciar sesión', resumen };
      }
    }
  }

  // 4) Confirmación de verdad: `/api/sesion` con la cookie nueva.
  try {
    const revision = await pedir(new URL('/api/sesion', `${origen}/`).href, { headers: { Accept: 'application/json' } });
    aplicarSetCookie(revision, cookies, { admitirNuevas: true });
    if (Number(revision?.status) === 200) return dentro('sesión iniciada y confirmada por la API');
    if (Number(revision?.status) === 429) {
      return { ok: false, motivo: 'limite', detalle: 'UMBRA pidió esperar antes de confirmar la sesión', resumen };
    }
  } catch (error) {
    return { ok: false, motivo: 'red', detalle: `no se pudo confirmar la sesión (${error?.message || 'error de red'})`, resumen };
  }
  return { ok: false, motivo: 'credenciales_rechazadas', detalle: 'el sitio devolvió la pantalla de acceso: revisa UMBRA_USUARIO y UMBRA_CLAVE', resumen };
}
