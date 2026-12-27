import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile, access } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { handleRequest } from '../server.js';

const pages = [
  ['/legal', 'legal.html', /Centro legal/],
  ['/terms', 'terms.html', /Términos de uso/],
  ['/privacy', 'privacy.html', /Política de privacidad/],
  ['/cookies', 'cookies.html', /Cookies y almacenamiento local/],
  ['/dmca', 'dmca.html', /DMCA y derechos de autor/]
];
const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('las páginas legales tienen IDs únicos, anclas válidas, pie común y ningún apoyo externo', async () => {
  for (const [route, file, heading] of [['/', 'index.html', /Tu próxima historia/], ...pages]) {
    const html = await read(`../public/${file}`);
    const doc = new JSDOM(html, { url: `https://app.example${route}` }).window.document;
    assert.match(doc.querySelector('h1')?.textContent || doc.title, heading, file);
    const ids = [...doc.querySelectorAll('[id]')].map(node => node.id);
    assert.equal(new Set(ids).size, ids.length, `${file}: IDs duplicados`);
    for (const anchor of doc.querySelectorAll('a[href^="#"]')) {
      const id = anchor.getAttribute('href').slice(1);
      assert.ok(id && doc.getElementById(id), `${file}: ancla rota ${anchor.getAttribute('href')}`);
    }
    const footer = doc.querySelector('footer.site-footer nav[aria-label="Enlaces legales"]');
    assert.ok(footer, `${file}: falta el pie común`);
    for (const [legalRoute] of pages) {
      assert.ok(footer.querySelector(`a[href="${legalRoute}"]`), `${file}: falta ${legalRoute}`);
    }
    assert.doesNotMatch(html, /discord|ko-fi|kofi|donation-card|donation\.html|crypto-wallet|cripto|criptomoneda/i, file);
    assert.doesNotMatch(html, /<script\s*>/i, file);
  }
});

test('los textos no inventan identidad, jurisdicción ni canal DMCA y explican notificación y contra-notificación', async () => {
  const legal = await read('../public/legal.html');
  for (const label of ['Razón social', 'Domicilio y jurisdicción', 'Correo general / privacidad', 'Correo y agente DMCA']) {
    assert.match(legal, new RegExp(label, 'i'));
  }
  assert.match(legal, /pendientes? de confirmar/i);
  const terms = await read('../public/terms.html');
  assert.match(terms, /No alojamos archivos de vídeo/);
  assert.match(terms, /jurisdicción.*pendientes/i);
  const privacy = await read('../public/privacy.html');
  assert.match(privacy, /Torrentio/);
  assert.match(privacy, /FreeClaw/);
  assert.match(privacy, /hash truncado de la IP/);
  assert.doesNotMatch(privacy, /background-music|preferencia de silencio/i);
  assert.match(privacy, /tp-recent-works-v1/);
  const cookies = await read('../public/cookies.html');
  assert.match(cookies, /no establece cookies propias/i);
  assert.doesNotMatch(cookies, /background-music|preferencia de silencio/i);
  assert.match(cookies, /tp-recent-works-v1/);
  const dmca = await read('../public/dmca.html');
  assert.match(dmca, /Canal DMCA todavía no activo/);
  assert.match(dmca, /Correo DMCA/);
  assert.match(dmca, /Pendiente de confirmar/);
  assert.match(dmca, /Cómo preparar una notificación/);
  assert.match(dmca, /Cómo preparar una contra-notificación/);
  assert.match(dmca, /No almacenamos archivos de vídeo, torrents ni contenido multimedia/);
  assert.match(dmca, /cachés HTTP\/de búsqueda, contadores de límite de peticiones y registros técnicos de seguridad y auditoría/);
  assert.match(dmca, /infohash BTIH de 40 caracteres/);
  assert.doesNotMatch(dmca, /mailto:|@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, 'no debe inventar un correo de agente');
});

test('las URLs limpias sirven los documentos y las rutas de apoyo desaparecen', async t => {
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const [route, file] of pages) {
    for (const path of [route, `${route}/`]) {
      const response = await fetch(origin + path);
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get('content-type') || '', /text\/html/, path);
      assert.match(response.headers.get('content-security-policy') || '', /script-src 'self';/, path);
      assert.doesNotMatch(response.headers.get('content-security-policy') || '', /ko-fi|kofi|discord/i, path);
      const html = await response.text();
      assert.equal(html, await read(`../public/${file}`), path);
    }
    const head = await fetch(origin + route, { method: 'HEAD' });
    assert.equal(head.status, 200, route);
    assert.equal(await head.text(), '', route);
  }
  for (const route of ['/donation', '/donation/', '/donation.html', '/js/donation.js', '/css/donation.css', '/css/support.css']) {
    const response = await fetch(origin + route);
    assert.equal(response.status, 404, route);
  }
});

test('los assets retirados no siguen publicados', async () => {
  for (const file of [
    '../public/donation.html', '../public/js/donation.js', '../public/css/donation.css',
    '../public/css/support.css', '../addon/support-message.js',
    '../public/images/magnetar-animado.svg', '../public/images/orbit.jpg'
  ]) {
    await assert.rejects(access(new URL(file, import.meta.url)), { code: 'ENOENT' }, file);
  }
  const legacy = await read('../addon/legacy-http.js');
  assert.doesNotMatch(legacy, /discord|support-message|DISCORD_INVITE_URL|supportTitle/i);
});
