import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const scripts = {};
for (const file of ['config-theme.js', 'config-i18n.js', 'config-poster-studio.js', 'config-main.js', 'config-platform.js', 'config-navigation.js']) scripts[file] = await readFile(new URL(`../public/js/${file}`, import.meta.url), 'utf8');
let html = await readFile(new URL('../public/addon.html', import.meta.url), 'utf8');
for (const file of ['config-theme.js', 'config-i18n.js', 'config-poster-studio.js', 'config-main.js', 'config-platform.js', 'config-navigation.js']) {
  html = html.replace(`<script src="/js/${file}"></script>`, () => `<script>${scripts[file]}</script>`);
}
function setup(url = 'https://example.com/configure') {
  return new JSDOM(html, { url, runScripts: 'dangerously' });
}

test('resumen reactivo y validación conservan enlaces coherentes', () => {
  const dom = setup();
  try {
    const { document, Event } = dom.window;
    assert.match(document.querySelector('#summary-region').textContent, /Nicaragua/);
    assert.match(document.querySelector('#summary-quality').textContent, /4K/);
    document.querySelector('#limit').value = '50';
    document.querySelector('#limit').dispatchEvent(new Event('change', { bubbles: true }));
    assert.match(document.querySelector('#summary-results').textContent, /50 máx/);
    for (const checkbox of document.querySelectorAll('[name="qualities"]')) checkbox.checked = false;
    document.querySelector('#config').dispatchEvent(new Event('change'));
    assert.equal(document.querySelector('#summary-quality').textContent, 'Sin seleccionar');
    assert.equal(document.querySelector('#install').hasAttribute('href'), false);
    assert.equal(document.querySelector('#copy').disabled, true);
  } finally { dom.window.close(); }
});

test('buscar idioma ignora acentos y no cambia la selección ni el enlace', () => {
  const dom = setup();
  try {
    const { document, Event } = dom.window;
    const search = document.querySelector('#language-search');
    const originalUrl = document.querySelector('#url').textContent;
    search.value = 'japones';
    search.dispatchEvent(new Event('input'));
    const visible = [...document.querySelectorAll('.language-grid .choice')].filter(el => !el.hidden);
    assert.equal(visible.length, 1);
    assert.equal(visible[0].querySelector('input').value, 'japones');
    assert.equal(document.querySelector('#url').textContent, originalUrl);
    search.value = 'no-existe';
    search.dispatchEvent(new Event('input'));
    assert.equal(document.querySelector('#language-empty').hidden, false);
    search.value = '';
    search.dispatchEvent(new Event('input'));
    assert.equal(document.querySelectorAll('.language-grid .choice[hidden]').length, 0);
    assert.equal(document.querySelector('#language-empty').hidden, true);
  } finally { dom.window.close(); }
});

test('primera visita exige plataforma y adapta instalación sin inventar protocolos', async () => {
  const dom = setup();
  try {
    await new Promise(resolve => dom.window.addEventListener('load', resolve, { once: true }));
    const { document, Event } = dom.window;
    assert.equal(document.querySelector('#configuration-content').hidden, true);
    assert.equal(document.querySelector('#platform-continue').disabled, true);
    for (const platform of ['aiostreams', 'nuvio', 'skystream', 'wuplay', 'stremio']) {
      const radio = document.querySelector(`[name="platform"][value="${platform}"]`);
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#platform-continue').click();
      assert.equal(document.querySelector('#configuration-content').hidden, false);
      assert.equal(document.querySelector('#platform-gate').hidden, true);
      assert.equal(document.querySelector('#install').hidden, platform !== 'stremio');
      assert.equal(dom.window.localStorage.getItem('magnetar-platform'), platform);
      assert.match(document.querySelector('#url').textContent, /^https:\/\/example.com\//);
      document.querySelector('#change-platform').click();
      assert.equal(document.querySelector('#configuration-content').hidden, true);
    }
  } finally { dom.window.close(); }
});

test('idiomas de página traducen interfaz sin modificar filtros y permiten volver a español', async () => {
  const dom = setup();
  try {
    await new Promise(resolve => dom.window.addEventListener('load', resolve, { once: true }));
    const { document, Event } = dom.window;
    const originalUrl = document.querySelector('#url').textContent;
    const select = document.querySelector('#page-language');
    for (const [locale, heading, modeHeading, modeSummary] of [
      ['en', 'Your region', 'Result types', 'Torrents + direct links'],
      ['pt', 'Sua região', 'Tipos de resultados', 'Torrents + links diretos'],
      ['fr', 'Votre région', 'Types de résultats', 'Torrents + liens directs'],
      ['es', 'Tu región', 'Tipo de resultados', 'Torrents + enlaces directos']
    ]) {
      select.value = locale;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      assert.equal(document.documentElement.lang, locale);
      assert.equal(document.querySelector('#region-title').textContent, heading);
      assert.equal(document.querySelector('#source-mode-title').textContent, modeHeading);
      assert.equal(document.querySelector('#summary-link-mode').textContent, modeSummary);
      assert.equal(document.querySelector('[name="linkMode"][value="both"]').closest('label').querySelector('strong').textContent, modeSummary);
      assert.equal(document.querySelector('[name="linkMode"][value="both"]').checked, true);
      assert.equal(document.querySelector('#url').textContent, originalUrl);
      assert.equal(document.querySelector('#region').value, 'NI');
      assert.equal(dom.window.localStorage.getItem('magnetar-ui-locale'), locale);
    }
    assert.equal(document.querySelector('[name="languages"][value="japones"]').closest('label').querySelector('strong').textContent, '日本語 · Japonés');
  } finally { dom.window.close(); }
});

test('el modo de resultados persiste y los tokens anteriores se restauran como combinado', () => {
  let dom, restored, legacy;
  try {
    dom = setup();
    const { document, Event } = dom.window;
    const hlsRadio = document.querySelector('[name="linkMode"][value="hls"]');
    hlsRadio.checked = true;
    hlsRadio.dispatchEvent(new Event('change', { bubbles: true }));
    const hlsUrl = document.querySelector('#url').textContent;
    const hlsToken = new URL(hlsUrl).pathname.split('/')[1];
    assert.equal(JSON.parse(Buffer.from(hlsToken, 'base64url').toString()).linkMode, 'hls');

    restored = setup(hlsUrl.replace('/manifest.json', '/configure'));
    assert.equal(restored.window.document.querySelector('[name="linkMode"][value="hls"]').checked, true);
    assert.equal(restored.window.document.querySelector('#summary-link-mode').textContent, 'Solo enlaces directos');
    assert.equal(restored.window.document.querySelector('#url').textContent, hlsUrl);

    const oldToken = Buffer.from(JSON.stringify({ qualities: ['1080p'], languages: ['latino'], languageVersion: 2, sort: 'seeders', limit: 10 })).toString('base64url');
    legacy = setup(`https://example.com/${oldToken}/configure`);
    assert.equal(legacy.window.document.querySelector('[name="linkMode"][value="both"]').checked, true);
    const migratedToken = new URL(legacy.window.document.querySelector('#url').textContent).pathname.split('/')[1];
    assert.equal(JSON.parse(Buffer.from(migratedToken, 'base64url').toString()).linkMode, 'both');
  } finally { legacy?.window.close(); restored?.window.close(); dom?.window.close(); }
});

test('seis diseños se aplican sin alterar el manifiesto ni los filtros', () => {
  const dom = setup();
  try {
    const { document, Event } = dom.window;
    const originalUrl = document.querySelector('#url').textContent;
    assert.equal(document.querySelectorAll('[name="page-theme"]').length, 6);
    for (const theme of ['cinema', 'ocean', 'forest', 'paper', 'terminal', 'outline']) {
      const input = document.querySelector(`[name="page-theme"][value="${theme}"]`);
      input.checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      assert.equal(document.documentElement.dataset.theme, theme);
      assert.equal(dom.window.localStorage.getItem('magnetar-page-theme'), theme);
      assert.equal(document.querySelector('#url').textContent, originalUrl);
      assert.equal(document.querySelector('#region').value, 'NI');
    }
  } finally { dom.window.close(); }
});

test('diseño guardado se restaura y valores desconocidos usan Outline', () => {
  for (const [saved, expected] of [['paper', 'paper'], ['invalid', 'outline']]) {
    const dom = new JSDOM(html, {
      url: 'https://example.com/configure', runScripts: 'dangerously',
      beforeParse(window) { window.localStorage.setItem('magnetar-page-theme', saved); }
    });
    try {
      assert.equal(dom.window.document.documentElement.dataset.theme, expected);
      assert.equal(dom.window.document.querySelector('[name="page-theme"]:checked').value, expected);
    } finally { dom.window.close(); }
  }
});

test('Signature y los 15 diseños de proyectos de GitHub cambian la vista previa real por plataforma y persisten en el enlace', () => {
  const dom = setup();
  let restored;
  try {
    const { document, Event } = dom.window;
    const style = document.querySelector('#stream-style');
    const githubOptions = [...style.querySelectorAll('optgroup')[1].querySelectorAll('option')].map(o => o.value);
    assert.equal(githubOptions.length, 15);
    assert.equal(document.querySelectorAll('[data-style-pick]').length, 17);

    // Selecting a platform updates the live client mockup automatically.
    for (const platform of ['nuvio', 'skystream', 'aiostreams', 'wuplay', 'stremio']) {
      const radio = document.querySelector(`[name="platform"][value="${platform}"]`);
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#platform-continue').click();
      assert.equal(document.querySelector('#signature-preview').dataset.previewPlatform, platform);
      assert.ok(document.querySelector(`#platform-stream-stage [data-client="${platform}"]`), `mockup para ${platform}`);
    }

    // "Todas (5)" mode shows how every platform renders the chosen design side by side.
    document.querySelector('[data-preview-target="all"]').click();
    assert.equal(document.querySelectorAll('#platform-stream-stage [data-client]').length, 5);
    document.querySelector('[data-preview-target="selected"]').click();
    assert.equal(document.querySelectorAll('#platform-stream-stage [data-client]').length, 1);

    // Every GitHub project design updates repo badge, preview and token, and restores cleanly.
    for (const id of ['signature', ...githubOptions]) {
      document.querySelector(`[data-style-pick="${id}"]`).click();
      assert.equal(style.value, id);
      assert.match(document.querySelector('#stream-style-repo').textContent, /^github\.com\//);
      const url = document.querySelector('#url').textContent;
      const token = new URL(url).pathname.split('/')[1];
      assert.equal(JSON.parse(Buffer.from(token, 'base64url')).streamStyle, id);
    }

    const tamtaroUrl = document.querySelector('#url').textContent;
    restored = new JSDOM(html, { url: tamtaroUrl.replace('manifest.json', 'configure'), runScripts: 'dangerously' });
    assert.equal(restored.window.document.querySelector('#stream-style').value, 'debridio');

    style.value = 'classic';
    style.dispatchEvent(new Event('change', { bubbles: true }));
    const classicToken = new URL(document.querySelector('#url').textContent).pathname.split('/')[1];
    assert.equal(JSON.parse(Buffer.from(classicToken, 'base64url')).streamStyle, undefined);
  } finally { restored?.window.close(); dom.window.close(); }
});

test('atajos de audio simplifican selección y búsqueda abre opciones manuales', () => {
  const dom = setup();
  try {
    const { document, Event } = dom.window;
    assert.equal(document.querySelector('#manual-languages').open, false);
    document.querySelector('[data-audio-preset="latino"]').click();
    assert.deepEqual([...document.querySelectorAll('[name="languages"]:checked')].map(el => el.value), ['latino']);
    assert.equal(document.querySelector('[data-audio-preset="latino"]').getAttribute('aria-pressed'), 'true');
    assert.equal(document.querySelector('[data-audio-preset="all"]').getAttribute('aria-pressed'), 'false');
    const search = document.querySelector('#language-search');
    search.value = 'japones';
    search.dispatchEvent(new Event('input'));
    assert.equal(document.querySelector('#manual-languages').open, true);
    assert.equal(document.querySelectorAll('[name="languages"]:checked').length, 1);
    document.querySelector('[data-audio-preset="all"]').click();
    assert.equal(document.querySelectorAll('[name="languages"]:checked').length, 31);
  } finally { dom.window.close(); }
});

test('navegación apunta a secciones reales y resumen precede instalación', () => {
  const dom = setup();
  try {
    const { document, Node } = dom.window;
    for (const anchor of document.querySelectorAll('.config-navigation a, .mobile-install-bar a')) {
      assert.ok(document.querySelector(anchor.getAttribute('href')));
    }
    const summary = document.querySelector('.summary-panel');
    const installation = document.querySelector('#install-section');
    assert.ok(summary.compareDocumentPosition(installation) & Node.DOCUMENT_POSITION_FOLLOWING);
    assert.equal(document.querySelectorAll('#copy').length, 1);
    assert.equal(document.querySelectorAll('#install').length, 1);
  } finally { dom.window.close(); }
});


test('navegación de ajustes marca la sección activa sin cambiar el enlace del addon', () => {
  const dom = setup();
  try {
    const { document } = dom.window;
    const original = document.querySelector('#url').textContent;
    assert.equal(document.querySelector('.config-navigation [aria-current]').getAttribute('href'), '#region-section');
    document.querySelector('.config-navigation a[href="#style-section"]').click();
    assert.equal(document.querySelectorAll('.config-navigation [aria-current]').length, 1);
    assert.equal(document.querySelector('.config-navigation [aria-current]').getAttribute('href'), '#style-section');
    assert.equal(document.querySelector('#url').textContent, original);
    assert.ok(document.querySelector('link[href="/css/config-cinema.css"]'));
  } finally { dom.window.close(); }
});

test('apoyo opcional abre Ko-fi de forma segura y se traduce sin modificar configuración', async () => {
  const dom = setup();
  try {
    const { document, Event } = dom.window;
    await new Promise(resolve => dom.window.addEventListener('load', resolve, { once: true }));
    const link = document.querySelector('.coffee-button');
    assert.equal(link.href, 'https://ko-fi.com/magnetar1');
    assert.equal(link.target, '_blank');
    assert.match(link.rel, /noopener/);
    assert.match(link.rel, /noreferrer/);
    assert.equal(link.closest('#configuration-content'), null);
    const originalUrl = document.querySelector('#url').textContent;
    const locale = document.querySelector('#page-language');
    locale.value = 'en';
    locale.dispatchEvent(new Event('change', { bubbles: true }));
    assert.match(link.textContent, /Buy me a coffee/);
    assert.equal(document.querySelector('#url').textContent, originalUrl);
  } finally { dom.window.close(); }
});

test('la instalación de both con información recuerda priorizar Magnetar sobre Cinemeta', async () => {
  const config = { region: 'NI', linkMode: 'hls', displayMode: 'info' };
  const token = Buffer.from(JSON.stringify(config)).toString('base64url');
  const dom = setup(`https://example.com/${token}/configure`);
  try {
    await new Promise(resolve => dom.window.setTimeout(resolve, 30));
    const { document, Event } = dom.window;
    const instructions = document.querySelector('#platform-instructions');
    assert.doesNotMatch(instructions.textContent, /por encima de Cinemeta/);
    document.querySelector('#display-poster').checked = true;
    document.querySelector('#display-poster').dispatchEvent(new Event('change', { bubbles: true }));
    assert.equal(document.querySelector('#display-info').checked, true);
    assert.match(instructions.textContent, /por encima de Cinemeta/);

    document.querySelector('#page-language').value = 'en';
    document.querySelector('#page-language').dispatchEvent(new Event('change', { bubbles: true }));
    assert.match(instructions.textContent, /above Cinemeta/);

    document.querySelector('#display-info').checked = false;
    document.querySelector('#display-info').dispatchEvent(new Event('change', { bubbles: true }));
    assert.doesNotMatch(instructions.textContent, /above Cinemeta/);
  } finally { dom.window.close(); }
});

test('reconfigurar desde el manifiesto restaura ajustes y facilita volver a Stremio', () => {
  const config = { region: 'NI', qualities: ['1080p'], languages: ['latino'], languageVersion: 2, sort: 'quality', limit: 20 };
  const token = Buffer.from(JSON.stringify(config)).toString('base64url');
  const dom = new JSDOM(html, { url: `https://example.com/${token}/configure`, runScripts: 'dangerously' });
  try {
    const { document, Event } = dom.window;
    assert.equal(document.querySelector('#platform-gate').hidden, true);
    assert.equal(document.querySelector('#configuration-content').hidden, false);
    assert.equal(document.querySelector('[name="platform"]:checked').value, 'stremio');
    assert.equal(document.querySelector('[name="languages"][value="latino"]').checked, true);
    assert.equal(document.querySelector('[name="languages"][value="ingles"]').checked, false);
    assert.equal(document.querySelector('[name="linkMode"][value="both"]').checked, true);
    assert.equal(document.querySelector('#limit').value, '20');
    assert.match(document.querySelector('#platform-instructions').textContent, /confirma la instalación/);
    document.querySelector('#limit').value = '30';
    document.querySelector('#limit').dispatchEvent(new Event('change', { bubbles: true }));
    const newUrl = document.querySelector('#url').textContent;
    assert.notEqual(newUrl, `https://example.com/${token}/manifest.json`);
    assert.equal(document.querySelector('#install').href, newUrl.replace('https:', 'stremio:'));
    const newConfig = JSON.parse(Buffer.from(new URL(newUrl).pathname.split('/')[1], 'base64url').toString());
    assert.equal(newConfig.limit, 30);
    assert.equal(newConfig.linkMode, 'both');
    document.querySelector('#change-platform').click();
    assert.equal(document.querySelector('#platform-gate').hidden, false);
  } finally { dom.window.close(); }
});

test('al reconfigurar conserva la plataforma guardada y maneja el almacenamiento inaccesible', () => {
  const token = Buffer.from(JSON.stringify({ qualities: ['720p'], languages: ['ingles'] })).toString('base64url');
  for (const saved of ['nuvio', null]) {
    const dom = new JSDOM(html, { url: `https://example.com/${token}/configure`, runScripts: 'dangerously', beforeParse(window) {
      if (saved) window.localStorage.setItem('magnetar-platform', saved);
      else Object.defineProperty(window, 'localStorage', { get() { throw Error('blocked'); } });
    } });
    try {
      assert.equal(dom.window.document.querySelector('#configuration-content').hidden, false);
      assert.equal(dom.window.document.querySelector('[name="platform"]:checked').value, saved || 'stremio');
      assert.equal(dom.window.document.querySelector('[name="linkMode"][value="both"]').checked, true);
    } finally { dom.window.close(); }
  }
});

test('el indicador sigue la plataforma, los ajustes y la instalación; Escape cierra el menú', () => {
  const dom = setup();
  try {
    const { document, KeyboardEvent } = dom.window;
    const current = () => [...document.querySelectorAll('.journey [aria-current="step"] b')].map(el => el.textContent);
    assert.deepEqual(current(), ['1']);
    const themes = document.querySelector('.topbar details');
    themes.querySelector('summary').click();
    assert.ok(themes.open);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    assert.equal(themes.open, false);
    assert.equal(document.activeElement, themes.querySelector('summary'));
    document.querySelector('[name="platform"][value="stremio"]').click();
    document.querySelector('#platform-continue').click();
    assert.deepEqual(current(), ['2']);
    document.querySelector('.config-navigation [href="#install-section"]').click();
    assert.deepEqual(current(), ['3']);
    document.querySelector('#change-platform').click();
    assert.deepEqual(current(), ['1']);
    document.querySelector('#platform-continue').click();
    assert.deepEqual(current(), ['2']);
  } finally { dom.window.close(); }
});

test('el configurador no consulta ni muestra la configuración interna del servidor', async () => {
  const requests = [];
  const dom = new JSDOM(html, {
    url: 'https://example.com/configure', runScripts: 'dangerously',
    beforeParse(window) {
      window.fetch = async url => {
        requests.push(String(url));
        return { ok: false, json: async () => ({}) };
      };
    }
  });
  try {
    await new Promise(resolve => dom.window.setTimeout(resolve, 20));
    const { document, Event } = dom.window;
    const sourceSection = document.querySelector('#source-mode-section');
    assert.equal(requests.includes('/api/direct-sources'), false);
    assert.equal(document.querySelector('#direct-source-telegram'), null);
    assert.equal(document.querySelector('#direct-source-youplex'), null);
    assert.equal(document.querySelector('#tmdb-server-status'), null);
    assert.doesNotMatch(sourceSection.textContent, /Telegram|Youplex|PencariMovie|servidor/i);
    assert.match(sourceSection.textContent, /Las fuentes disponibles se agregan automáticamente/);
    assert.equal(document.querySelector('[name="linkMode"][value="both"]').checked, true);
    document.querySelector('#page-language').value = 'en';
    document.querySelector('#page-language').dispatchEvent(new Event('change', { bubbles: true }));
    assert.match(sourceSection.textContent, /Available sources are added automatically/);
  } finally { dom.window.close(); }
});
