import { getPlatformLists, getPlatformTitles } from '../api.js';
import { getPrefs, savePrefs } from '../store.js';
import { esc, cardHTML, skeletonGrid, emptyHTML, bindFavButtons } from '../ui.js';

export async function renderPlatforms({ view, signal, isCurrent }) {
  document.title = 'Plataformas — StreamFlix';
  const regionCodes = `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(/\s+/);
  let names;
  try { names = new Intl.DisplayNames(['es'], { type: 'region' }); } catch { /* Usar códigos. */ }
  const countryName = code => names?.of(code) || code;
  const savedRegion = getPrefs().catalogRegion;
  let region = regionCodes.includes(savedRegion) ? savedRegion : 'NI';
  let catalogs = [];
  let currentItems = [];
  let offset = 0;
  let generation = 0;

  view.innerHTML = `
    <div class="page-head">
      <div class="eyebrow">Explorar · TMDb</div>
      <h1>Catálogos por plataforma</h1>
      <p>Explora títulos populares de las plataformas de tu país, según TMDb y JustWatch. Los títulos se ordenan por popularidad general en TMDb; las plataformas, por su prioridad regional, no por audiencia. La disponibilidad puede incluir alquiler o compra y no garantiza reproducción.</p>
    </div>
    <div class="toolbar platform-controls">
      <label class="select-inline">País o región <select id="platform-region">${[...regionCodes].sort((a, b) => countryName(a).localeCompare(countryName(b), 'es')).map(code => `<option value="${code}">${esc(countryName(code))} (${code})</option>`).join('')}</select></label>
      <label class="select-inline">Catálogo <select id="platform-list" disabled><option>Cargando…</option></select></label>
    </div>
    <div id="platform-highlights" class="platform-highlights"></div>
    <div id="platform-results" aria-live="polite">${skeletonGrid(10)}</div>
    <p class="muted small platform-credit">Datos de disponibilidad proporcionados por TMDb y JustWatch. Este producto utiliza la API de TMDb, pero no está avalado ni certificado por TMDb.</p>
  `;
  const regionSelect = view.querySelector('#platform-region');
  const listSelect = view.querySelector('#platform-list');
  const results = view.querySelector('#platform-results');
  const highlights = view.querySelector('#platform-highlights');
  regionSelect.value = region;
  const active = token => isCurrent() && results.isConnected && token === generation;
  const showError = (title, retry) => {
    results.innerHTML = emptyHTML(title, 'No se pudo consultar TMDb. Comprueba las variables del servidor y vuelve a intentarlo.', '<button class="btn btn-primary" type="button" id="platform-retry">Reintentar</button>');
    results.querySelector('#platform-retry').addEventListener('click', retry);
  };

  function drawHighlights() {
    const group = type => {
      const top = catalogs.filter(item => item.type === type).slice(0, 8);
      if (!top.length) return '';
      return `<div class="platform-highlight-group"><h2>${type === 'movie' ? 'Películas' : 'Series'} · plataformas destacadas</h2><div class="provider-row">${top.map(item => `<button class="chip-btn ${item.id === listSelect.value ? 'active' : ''}" type="button" data-platform-catalog="${esc(item.id)}" aria-pressed="${item.id === listSelect.value}">${esc(item.name.replace(/ · (Películas|Series)$/, ''))}</button>`).join('')}</div></div>`;
    };
    highlights.innerHTML = group('movie') + group('series');
    highlights.querySelectorAll('[data-platform-catalog]').forEach(button => button.addEventListener('click', () => {
      listSelect.value = button.dataset.platformCatalog;
      drawHighlights();
      loadTitles();
    }));
  }

  async function loadTitles(append = false) {
    const token = ++generation;
    const catalog = catalogs.find(item => item.id === listSelect.value);
    if (!catalog) return;
    const provider = catalog.id.match(/^watch_(?:movie|series)_(\d+)$/)?.[1];
    if (!provider) return;
    if (!append) { offset = 0; currentItems = []; results.innerHTML = skeletonGrid(10); }
    else { results.querySelector('#platform-more')?.setAttribute('disabled', ''); }
    try {
      const items = await getPlatformTitles(catalog.type, provider, region, offset, { signal });
      if (!active(token)) return;
      currentItems = [...currentItems, ...items];
      offset += items.length;
      results.innerHTML = currentItems.length
        ? `<div class="grid">${currentItems.map(cardHTML).join('')}</div>${items.length === 20 && offset <= 980 ? '<div class="platform-more"><button id="platform-more" class="btn btn-ghost" type="button">Cargar más</button></div>' : ''}`
        : emptyHTML('Sin títulos para esta selección', 'TMDb no ha devuelto títulos con identificador IMDb en este catálogo. Prueba otra plataforma o región.');
      results.querySelector('#platform-more')?.addEventListener('click', () => loadTitles(true));
      bindFavButtons(results);
    } catch {
      if (!active(token)) return;
      if (append) {
        const button = results.querySelector('#platform-more');
        if (button) { button.disabled = false; button.textContent = 'No se pudo cargar más · Reintentar'; }
      } else showError('No se pudo cargar el catálogo', () => loadTitles());
    }
  }
  async function loadLists() {
    const token = ++generation;
    listSelect.disabled = true;
    highlights.innerHTML = '';
    listSelect.innerHTML = '<option>Cargando…</option>';
    results.innerHTML = skeletonGrid(10);
    try {
      const lists = await getPlatformLists(region, { signal });
      if (!active(token)) return;
      catalogs = lists.filter(item => /^(movie|series)$/.test(item.type) && new RegExp(`^watch_${item.type}_\\d+$`).test(item.id) && typeof item.name === 'string');
      if (!catalogs.length) {
        listSelect.innerHTML = '<option>Sin plataformas</option>';
        results.innerHTML = emptyHTML('Sin plataformas disponibles', 'TMDb no informa plataformas para esta región. Prueba con otra.');
        return;
      }
      listSelect.innerHTML = catalogs.map(item => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('');
      listSelect.disabled = false;
      drawHighlights();
      await loadTitles();
    } catch {
      if (active(token)) { listSelect.innerHTML = '<option>No disponible</option>'; showError('No se pudieron cargar las plataformas', loadLists); }
    }
  }
  regionSelect.addEventListener('change', () => { region = regionSelect.value; savePrefs({ catalogRegion: region }); loadLists(); });
  listSelect.addEventListener('change', () => { drawHighlights(); loadTitles(); });
  await loadLists();
}
