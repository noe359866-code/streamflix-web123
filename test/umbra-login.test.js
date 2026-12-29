import assert from 'node:assert/strict';
import { test } from 'node:test';
import { credencialesDe, elegirFormularioDeAcceso, planDeAcceso, renovarSesion } from '../addon/umbra-login.js';
import { parseHtmlForms } from '../addon/umbra-aportar.js';

const PAGINA_ACCESO = `<!doctype html><html lang="es"><body>
  <form action="/acceso" method="post">
    <input type="hidden" name="csrf_token" value="tok-123">
    <input type="email" name="email" required>
    <input type="password" name="password" required>
    <button type="submit">Entrar</button>
  </form>
</body></html>`;

const PAGINA_SESION = `<!doctype html><html lang="es"><head><meta name="csrf-token" content="tok-meta"></head>
<body data-authenticated="true"><a href="/perfil">Mi cuenta</a>
<form action="/salir" method="post"><input type="hidden" name="csrf_token" value="tok-meta"></form>
</body></html>`;

const respuesta = (status, body = '', cabeceras = {}) => {
  const lista = cabeceras['set-cookie'];
  return {
    status,
    headers: {
      get: nombre => cabeceras[String(nombre).toLowerCase()] ?? null,
      ...(lista ? { getSetCookie: () => (Array.isArray(lista) ? lista : [lista]) } : {})
    },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
  };
};

const CUENTA = { UMBRA_USUARIO: 'cuenta@example.com', UMBRA_CLAVE: 'clave-secreta-123' };

test('sin UMBRA_USUARIO y UMBRA_CLAVE no se intenta nada', async () => {
  assert.deepEqual(credencialesDe({}).faltan, ['UMBRA_USUARIO', 'UMBRA_CLAVE']);
  assert.equal(credencialesDe({ UMBRA_USUARIO: 'a@b.c' }).faltan.join(), 'UMBRA_CLAVE');
  assert.equal(credencialesDe({ UMBRA_USUARIO: 'a@b.c', UMBRA_CLAVE: 'abc' }).faltan.join(), 'UMBRA_CLAVE', 'una clave de 3 letras no se usa');
  assert.equal(credencialesDe(CUENTA).configuradas, true);
  let pedidos = 0;
  const intento = await renovarSesion({ fetcher: async () => { pedidos += 1; }, cookies: new Map(), env: {} });
  assert.equal(intento.ok, false);
  assert.equal(intento.motivo, 'sin_credenciales');
  assert.equal(pedidos, 0, 'sin credenciales no se gasta ni una petición');
});

test('se elige el formulario de acceso y se conservan los campos ocultos', () => {
  const formularios = parseHtmlForms(`<html><body>
    <form action="/registro" method="post"><input name="email"><input type="password" name="password"><input type="password" name="password2"></form>
    <form action="/acceso" method="post"><input type="hidden" name="csrf_token" value="tok-123"><input type="email" name="email"><input type="password" name="password"></form>
  </body></html>`, 'https://umbra-lat.org/');
  const form = elegirFormularioDeAcceso(formularios);
  assert.equal(new URL(form.action).pathname, '/acceso');
  const plan = planDeAcceso(form, { usuario: 'cuenta@example.com', clave: 'secreta' });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.campos, { usuario: 'email', clave: 'password' });
  assert.deepEqual(plan.cuerpo, [['csrf_token', 'tok-123'], ['email', 'cuenta@example.com'], ['password', 'secreta']]);
  // Un formulario con captcha no se rellena a ciegas.
  const conCaptcha = parseHtmlForms('<form action="/acceso" method="post"><input name="usuario"><input type="password" name="clave"><input type="hidden" name="g-recaptcha-response"></form>', 'https://umbra-lat.org/')[0];
  assert.equal(planDeAcceso(conCaptcha, { usuario: 'u', clave: 'c' }).motivo, 'captcha');
});

test('la cuenta inicia sesión, se adopta la cookie nueva y se confirma con la API', async () => {
  const cookies = new Map([['__Host-umbra', 'vieja-caducada']]);
  const pedidas = [];
  const guardadas = [];
  const fetcher = async (url, options = {}) => {
    const { pathname } = new URL(String(url));
    pedidas.push({ pathname, metodo: options.method || 'GET', cookie: options.headers?.Cookie || '', cuerpo: options.body || '' });
    if (pathname === '/acceso' && (options.method || 'GET') === 'GET') return respuesta(200, PAGINA_ACCESO);
    if (pathname === '/acceso' && options.method === 'POST') {
      return respuesta(302, '', { location: '/aportar', 'set-cookie': '__Host-umbra=sesion-nueva-123; Path=/; Secure; HttpOnly' });
    }
    if (pathname === '/aportar') return respuesta(200, PAGINA_SESION);
    if (pathname === '/api/sesion') {
      return String(options.headers?.Cookie || '').includes('sesion-nueva-123') ? respuesta(200, { ok: true }) : respuesta(401, { ok: false });
    }
    return respuesta(404, '');
  };
  const intento = await renovarSesion({ fetcher, cookies, env: CUENTA, sesion: { guardar: mapa => guardadas.push([...mapa]) } });
  assert.equal(intento.ok, true, intento.detalle);
  assert.equal(cookies.get('__Host-umbra'), 'sesion-nueva-123');
  assert.equal(guardadas.length, 1, 'la sesión nueva se guarda cifrada');
  assert.equal(intento.resumen.ruta, '/acceso');
  assert.deepEqual(intento.resumen.campos, { usuario: 'email', clave: 'password' });
  // La contraseña viaja en el cuerpo del POST y no se queda en ningún sitio.
  assert.match(pedidas.find(p => p.metodo === 'POST').cuerpo, /password=clave-secreta-123/);
  assert.equal(JSON.stringify(intento).includes('clave-secreta-123'), false);
  assert.equal(JSON.stringify(intento).includes(CUENTA.UMBRA_USUARIO), false, 'la cuenta tampoco se copia al informe');
  // Todo va al mismo origen y la cookie se manda al sitio.
  assert.ok(pedidas.every(p => p.pathname.startsWith('/')), 'sin salir del origen');
  assert.match(pedidas.find(p => p.pathname === '/aportar').cookie, /sesion-nueva-123/, 'la cookie nueva acompaña a la siguiente petición');
});

test('un captcha o unas credenciales rechazadas no dejan la sesión a medias', async () => {
  const conCaptcha = async url => (new URL(String(url)).pathname === '/acceso'
    ? respuesta(200, '<html><body><div class="g-recaptcha" data-sitekey="x"></div><form action="/acceso" method="post"><input name="email"><input type="password" name="password"><input type="hidden" name="g-recaptcha-response"></form></body></html>')
    : respuesta(404, ''));
  const captcha = await renovarSesion({ fetcher: conCaptcha, cookies: new Map([['__Host-umbra', 'vieja']]), env: CUENTA });
  assert.equal(captcha.ok, false);
  assert.equal(captcha.motivo, 'captcha');

  const rechazadas = async (url, options = {}) => {
    const { pathname } = new URL(String(url));
    if (pathname === '/acceso' && (options.method || 'GET') === 'GET') return respuesta(200, PAGINA_ACCESO);
    if (pathname === '/acceso') return respuesta(200, PAGINA_ACCESO);
    return respuesta(401, '');
  };
  const cookies = new Map([['__Host-umbra', 'vieja']]);
  const intento = await renovarSesion({ fetcher: rechazadas, cookies, env: CUENTA });
  assert.equal(intento.ok, false);
  assert.equal(intento.motivo, 'credenciales_rechazadas');
  assert.equal(cookies.get('__Host-umbra'), 'vieja', 'la cookie vieja no se pisa');
  assert.match(intento.detalle, /UMBRA_USUARIO y UMBRA_CLAVE/);
});

test('no se envían las credenciales a otro origen', async () => {
  const pedidas = [];
  const fetcher = async (url, options = {}) => {
    pedidas.push(String(url));
    const { pathname } = new URL(String(url));
    if (pathname === '/acceso' && (options.method || 'GET') === 'GET') {
      return respuesta(200, '<form action="https://otro.example/acceso" method="post"><input name="email"><input type="password" name="password"></form>');
    }
    return respuesta(404, '');
  };
  const intento = await renovarSesion({ fetcher, cookies: new Map([['__Host-umbra', 'x']]), env: CUENTA });
  assert.equal(intento.ok, false);
  assert.equal(intento.motivo, 'redireccion_externa');
  assert.ok(pedidas.every(url => new URL(url).hostname === 'umbra-lat.org'));
});

test('el aportador renueva la sesión caducada y sigue con el aporte', async () => {
  const BTIH = 'd'.repeat(40);
  const PAGE = `<!doctype html><html lang="es"><head><meta name="csrf-token" content="tok-meta"></head>
<body data-authenticated="true"><a href="/perfil">Mi cuenta</a>
<form action="/salir" method="post"><input type="hidden" name="csrf_token" value="tok-meta"></form></body></html>`;
  const escrituras = [];
  const fetcher = async (url, options = {}) => {
    const { pathname } = new URL(String(url));
    const metodo = options.method || 'GET';
    const cookie = String(options.headers?.Cookie || '');
    const dentro = cookie.includes('sesion-nueva-123');
    if (metodo !== 'GET') escrituras.push({ pathname, cuerpo: options.body || '' });
    if (pathname === '/aportar') return dentro ? respuesta(200, PAGE) : respuesta(302, '', { location: '/acceso' });
    if (pathname === '/acceso' && metodo === 'GET') return respuesta(200, PAGINA_ACCESO);
    if (pathname === '/acceso') return respuesta(302, '', { location: '/aportar', 'set-cookie': '__Host-umbra=sesion-nueva-123; Path=/' });
    if (pathname === '/api/sesion') return dentro ? respuesta(200, { ok: true }) : respuesta(401, { ok: false });
    if (!dentro) return respuesta(401, { ok: false });
    if (pathname === '/api/aportes/obras/buscar') return respuesta(200, { results: [{ id: 42, title: 'El protegido', year: 2000, kind: 'movie' }], has_more: false });
    if (pathname === '/api/aportes/fuente/verificar') {
      return respuesta(200, { job: { id: 9, state: 'complete', inspection: { id: 31, source: { kind: 'torrent', identifier: BTIH }, files: [{ path: 'Peli/peli.mkv', size_bytes: 1000e9 }], metadata_verified: true } } });
    }
    if (pathname === '/api/aportes/duplicados/comprobar') return respuesta(200, {});
    if (pathname === '/api/aportes' && metodo === 'POST') return respuesta(200, { contribution: { id: 5, revision: 1, state: 'draft' } });
    if (pathname === '/api/aportes/5/submit') return respuesta(200, { contribution: { id: 5, revision: 2, state: 'submitted' } });
    return respuesta(404, { error: 'not_found' });
  };
  const { runAportarApi } = await import('../scripts/umbra-aportar-api.js');
  const result = await runAportarApi({
    fetcher,
    env: {
      UMBRA_COOKIE: '__Host-umbra=vieja-caducada',
      UMBRA_USUARIO: CUENTA.UMBRA_USUARIO,
      UMBRA_CLAVE: CUENTA.UMBRA_CLAVE,
      UMBRA_MODO: 'publicar',
      UMBRA_TITULO: 'El protegido',
      UMBRA_ANIO: '2000',
      UMBRA_REPORTE: 'sin-archivo.json'
    },
    writeFile: () => {},
    log: () => {},
    findTorrentFn: async () => ({
      torrent: { name: 'El Protegido 2000 1080p WEB-DL Castellano', infoHash: BTIH, quality: '1080p', languages: [{ label: 'Castellano' }] },
      candidates: 1,
      filters: { languages: ['castellano'], qualities: ['1080p'] }
    })
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(result.report.sesion_renovada?.ok, true);
  assert.equal(result.report.aportes[0].resultado, 'enviado a revisión');
  assert.ok(result.report.pasos.some(paso => paso.paso === 'sesión' && /renovada con la cuenta/.test(paso.estado || '')));
  // La contraseña no aparece en el informe ni en las escrituras a UMBRA.
  assert.equal(JSON.stringify(result.report).includes(CUENTA.UMBRA_CLAVE), false);
  // La contraseña solo va al formulario de acceso; ninguna escritura de aportes la lleva.
  assert.ok(escrituras.filter(item => item.pathname !== '/acceso').every(item => !String(item.cuerpo).includes(CUENTA.UMBRA_CLAVE)));
});

test('el resumen y el doctor cuentan la renovación sin filtrar credenciales', async () => {
  const { resumenMarkdown } = await import('../scripts/umbra-resumen.js');
  const { runDoctorUmbra, formatearDoctorMarkdown } = await import('../scripts/umbra-doctor.js');
  const clave = 'clave-que-no-debe-salir';
  const reporte = {
    generado: '2026-12-30T05:00:00Z',
    resultados: [],
    sesion_renovada: { ok: true, peticiones: 4, ruta: '/acceso', motivo: '', campos: { usuario: 'email', clave: 'password' } }
  };
  const texto = resumenMarkdown(reporte);
  assert.match(texto, /Sesión de UMBRA: renovada con la cuenta \(4 petición\(es\) desde \/acceso\)/);
  const fallo = resumenMarkdown({ ...reporte, sesion_renovada: { ok: false, motivo: 'captcha', detalle: 'el acceso pide un captcha' } });
  assert.match(fallo, /no se pudo renovar con la cuenta \(captcha\)/);

  const env = { UMBRA_COOKIE: '__Host-umbra=cookie-de-prueba-1234', UMBRA_USUARIO: 'cuenta@example.com', UMBRA_CLAVE: clave };
  const doc = await runDoctorUmbra({ env, sinRed: true, readFile: () => undefined, now: () => Date.parse('2026-12-30T05:00:00Z') });
  assert.deepEqual(doc.sesion.cuenta, { configurada: true, faltan: [] });
  const markdown = formatearDoctorMarkdown(doc);
  assert.match(markdown, /Renovación con la cuenta/);
  assert.equal(JSON.stringify(doc).includes(clave), false);
  assert.equal(markdown.includes('cuenta@example.com'), false, 'la cuenta tampoco sale en el diagnóstico');

  const sinCuenta = await runDoctorUmbra({ env: { UMBRA_COOKIE: '__Host-umbra=cookie-de-prueba-1234' }, sinRed: true, readFile: () => undefined });
  assert.equal(sinCuenta.sesion.cuenta.configurada, false);
  assert.ok(sinCuenta.recomendaciones.some(linea => /UMBRA_USUARIO y UMBRA_CLAVE/.test(linea)));
});
