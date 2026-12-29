import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildSitemap, sitemapOrigin, SITEMAP_ROUTES } from '../addon/sitemap.js';
import { handleRequest } from '../server.js';

const robots = await readFile(new URL('../public/robots.txt', import.meta.url), 'utf8');

function mockRes() {
  let statusCode = 200;
  let headers = {};
  let body;
  return {
    get headersSent() { return body !== undefined; },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = Object.fromEntries(Object.entries(hdrs).map(([k, v]) => [k.toLowerCase(), v]));
    },
    end(chunk) { if (chunk !== undefined) body = typeof chunk === 'string' ? chunk : String(chunk); },
    get status() { return statusCode; },
    get headers() { return headers; },
    get text() { return body; }
  };
}

test('el sitemap publica URLs absolutas del origen real, sin www', () => {
  const xml = buildSitemap('https://torrent-pro.top/');
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(xml, /<loc>https:\/\/torrent-pro\.top\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/torrent-pro\.top\/movies<\/loc>/);
  assert.doesNotMatch(xml, /www\.torrent-pro\.top/);
  assert.equal((xml.match(/<url>/g) || []).length, SITEMAP_ROUTES.length);
  // Un origen inválido no se publica: manda el de la web.
  assert.match(buildSitemap('javascript:alert(1)'), /<loc>https:\/\/torrent-pro\.top\/<\/loc>/);
  assert.equal(sitemapOrigin('https://staging.torrent-pro.top///'), 'https://staging.torrent-pro.top');
});

test('robots.txt anuncia el sitemap', () => {
  assert.match(robots, /^Sitemap: https:\/\/torrent-pro\.top\/sitemap\.xml$/m);
});

test('/sitemap.xml se sirve en XML con caché y responde a HEAD', async () => {
  const get = mockRes();
  await handleRequest({ method: 'GET', url: '/sitemap.xml', headers: { host: 'app.example' }, socket: { remoteAddress: '8.8.8.8' } }, get);
  assert.equal(get.status, 200);
  assert.match(get.headers['content-type'], /application\/xml/);
  assert.match(get.headers['cache-control'], /max-age=3600/);
  assert.match(get.text, /<loc>https:\/\/torrent-pro\.top\/movies<\/loc>/);

  const head = mockRes();
  await handleRequest({ method: 'HEAD', url: '/sitemap.xml', headers: { host: 'app.example' }, socket: { remoteAddress: '8.8.8.8' } }, head);
  assert.equal(head.status, 200);
  assert.equal(head.text, undefined, 'HEAD no reenvía el cuerpo');

  const post = mockRes();
  await handleRequest({ method: 'POST', url: '/sitemap.xml', headers: { host: 'app.example' }, socket: { remoteAddress: '8.8.8.8' } }, post);
  assert.equal(post.status, 405);
});
