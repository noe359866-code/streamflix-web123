import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_BUNDLES, discoverApiRoutes, looksLikeSubmitRoute, scanApiRoutes } from '../addon/umbra-rutas.js';

// Trozos reales (simplificados) del JS público de UMBRA.
const BUNDLE = `
 const data=await api('/api/aportes/opciones?'+new URLSearchParams({q:query}));
 result=await request('/api/aportes/fuente/verificar',{method:'POST',headers:{'X-CSRF-Token':csrf}});
 result=await request('/api/aportes/torrent/trabajos/'+id,{},control.signal);
 await post('/api/aportes/duplicados/comprobar',payload,'POST',{signal});
 const url='/api/aportes/borradores/'+draftId;
 await post('/api/aportes/borradores',body,'POST');
 api('/api/puntos?period=month');
`;

test('scanApiRoutes lista rutas únicas con sus métodos', () => {
  const routes = scanApiRoutes(BUNDLE);
  const byPath = new Map(routes.map(route => [route.ruta, route]));
  assert.ok(byPath.has('/api/aportes/fuente/verificar'));
  assert.deepEqual(byPath.get('/api/aportes/fuente/verificar').metodos, ['POST']);
  assert.ok(byPath.has('/api/aportes/torrent/trabajos'));
  assert.ok(byPath.has('/api/aportes/duplicados/comprobar'));
  assert.ok(byPath.has('/api/puntos'));
  // Nada repetido y sin la puntuación final.
  assert.equal(new Set(routes.map(route => route.ruta)).size, routes.length);
  assert.ok(routes.every(route => !/[.,;]$/.test(route.ruta)));
});

test('scanApiRoutes marca las rutas con parámetro interpolado', () => {
  const routes = scanApiRoutes(BUNDLE);
  const trabajos = routes.find(route => route.ruta === '/api/aportes/torrent/trabajos');
  const borradores = routes.find(route => route.ruta === '/api/aportes/borradores');
  assert.equal(trabajos.interpolada, true);
  // La misma base se usa con y sin identificador: se marca como parametrizable.
  assert.equal(borradores.interpolada, true);
  assert.equal(scanApiRoutes("api('/api/aportes/obras/buscar?q=1')")[0].interpolada, false);
  assert.equal(scanApiRoutes('').length, 0);
  assert.equal(scanApiRoutes('const x = 1; // sin rutas').length, 0);
});

test('looksLikeSubmitRoute distingue el envío de las consultas', () => {
  assert.equal(looksLikeSubmitRoute('/api/aportes/borradores'), true);
  assert.equal(looksLikeSubmitRoute('/api/aportes/borradores/1/enviar'), true);
  assert.equal(looksLikeSubmitRoute('/api/aportes/obras/buscar'), false);
  assert.equal(looksLikeSubmitRoute('/api/aportes/fuente/verificar'), false);
  assert.equal(looksLikeSubmitRoute('/api/puntos'), false);
});

test('discoverApiRoutes descarga los bundles y anota dónde aparece cada ruta', async () => {
  const seen = [];
  const fetcher = async url => {
    seen.push(url);
    if (url.endsWith('/static/community.js')) return { status: 200, text: BUNDLE };
    return { status: 404, text: '' };
  };
  const result = await discoverApiRoutes(fetcher, {
    base: 'https://umbra-lat.org',
    bundles: ['/static/community.js', '/static/no-existe.js', 'https://otro.example/x.js']
  });
  // Nunca se pide un bundle de otro origen.
  assert.deepEqual(seen, ['https://umbra-lat.org/static/community.js', 'https://umbra-lat.org/static/no-existe.js']);
  assert.equal(result.escaneados, 1);
  assert.deepEqual(result.bundles.map(file => file.bundle), ['/static/community.js', '/static/no-existe.js']);
  assert.equal(result.bundles[1].estado, 404);
  const route = result.rutas.find(item => item.ruta === '/api/aportes/duplicados/comprobar');
  assert.deepEqual(route.vistas, ['/static/community.js']);
  // Las candidatas a envío van primero.
  assert.equal(result.rutas[0].envio, true);
});

test('discoverApiRoutes tolera fallos de red y usa la lista por defecto', async () => {
  let calls = 0;
  const result = await discoverApiRoutes(async () => { calls += 1; throw new Error('boom'); }, { base: 'https://umbra-lat.org' });
  assert.equal(calls, DEFAULT_BUNDLES.length);
  assert.equal(result.rutas.length, 0);
  assert.equal(result.bundles[0].error, 'Error');
});

test('scanApiRoutes reconstruye las rutas con sufijo concatenado o plantilla', () => {
  const routes = scanApiRoutes(`
    await post('/api/aportes/'+id+'/enviar',body,'POST');
    const url = \`/api/aportes/\${draftId}/retirar\`;
    await request('/api/aportes/'+id,{method:'PUT',body:JSON.stringify(payload)});
  `);
  const paths = routes.map(route => route.ruta);
  assert.ok(paths.includes('/api/aportes/:id/enviar'), paths.join(','));
  assert.ok(paths.includes('/api/aportes/:id/retirar'), paths.join(','));
  assert.ok(paths.includes('/api/aportes/:id'), paths.join(','));
  const enviar = routes.find(route => route.ruta === '/api/aportes/:id/enviar');
  assert.deepEqual(enviar.metodos, ['POST']);
  assert.equal(enviar.interpolada, true);
});

test('extractSnippets devuelve contexto fusionado y acotado', async () => {
  const { extractSnippets } = await import('../addon/umbra-rutas.js');
  const text = `aaa await post('/api/aportes',{payload,create_key:createKey},'POST'); bbb`.repeat(3);
  const snippets = extractSnippets(text, ['/api/aportes'], { window: 20, limit: 2 });
  assert.ok(snippets.length >= 1 && snippets.length <= 2);
  assert.ok(snippets[0].contexto.includes('/api/aportes'));
  assert.ok(snippets[0].contexto.length <= 200);
  assert.deepEqual(extractSnippets('', ['x']), []);
  // Las apariciones solapadas no se repiten.
  const close = extractSnippets('x/api/aportesy/api/aportesz', ['/api/aportes'], { window: 30, limit: 5 });
  assert.equal(close.length, 1);
});
