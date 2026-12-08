import { getProviders } from '../providers.js';
import { deleteCustomProvider } from '../store.js';
import { esc, toast } from '../ui.js';
import { openSettings } from '../dialogs.js';

export function renderProviders(context) {
  const { view, reload } = context;
  document.title = 'Servidores — StreamFlix';
  const providers = getProviders();
  const languages = new Set(providers.flatMap((provider) => provider.langs || []));
  const customCount = providers.filter((provider) => provider.custom).length;

  view.innerHTML = `
    <div class="page-head">
      <div class="eyebrow">Índice de reproductores · Web principal</div>
      <h1>Reproductores y SpinFlix Bot</h1>
      <p>La web principal utiliza el bot de <strong>SpinFlix (LaMovieBot)</strong> para buscar y resolver automáticamente opciones en español, latino y subtitulado, junto con enlaces de respaldo por plantilla. Esta configuración es independiente del addon de Stremio.</p>
    </div>

    <div class="stats">
      <div class="stat"><strong>${providers.length + 1}</strong><span>fuentes configuradas</span></div>
      <div class="stat"><strong>${customCount}</strong><span>personalizados</span></div>
      <div class="stat"><strong>${languages.size}</strong><span>idiomas anunciados</span></div>
    </div>

    <div class="toolbar">
      <button class="btn btn-primary btn-sm" type="button" id="add-provider">+ Añadir servidor</button>
    </div>

    <div class="provider-grid">
      <article class="provider-card provider-card-bot">
        <div class="provider-head">
          <div class="provider-icon">⚡</div>
          <div>
            <div class="provider-name">
              SpinFlix Bot (LaMovieBot)
              <span class="lang latino">Motor principal web</span>
            </div>
            <div class="provider-domain">spinoff.link/pelis/ · lamoviebot.tvymas.workers.dev</div>
          </div>
        </div>
        <p class="provider-desc">Resuelve automáticamente películas, series y anime por título, año, IMDb o TMDb en la aplicación web, detectando idiomas reales, episodios y enlaces de reproducción (embed y MP4 directo cuando está disponible). No altera el addon de Stremio.</p>
        <div class="provider-pattern">
          <span>Catálogos</span><code>/api/bot/catalog?kind=peliculas|series|animes</code>
          <span>Resolución</span><code>/api/bot/resolve?type=…&amp;id=…</code>
        </div>
        <div class="lang-row">
          <span class="lang latino">Latino</span>
          <span class="lang latino">Castellano</span>
          <span class="lang">Subtitulado</span>
          <span class="lang">Anime</span>
        </div>
        <div class="provider-foot">
          <span class="chip small">1080p / HD</span>
          <span class="chip small">IMDb · TMDb · Slug</span>
        </div>
      </article>
      ${providers.map(providerCardHTML).join('')}
    </div>

    <div class="note-card">
      <h3>¿Qué se puede comprobar?</h3>
      <p>StreamFlix valida el formato del enlace y los identificadores necesarios. La reproducción, los idiomas, la calidad y los anuncios dependen del servicio externo y no se verifican en tiempo real.</p>
      <p>Que una página responda o que el iframe termine de cargar no demuestra que el vídeo funcione. Si no inicia, prueba otro servidor o ábrelo en una pestaña nueva.</p>
      <p class="muted small">StreamFlix no aloja ni distribuye archivos. Los enlaces provienen de reproductores externos; verifica la legalidad según tu país.</p>
    </div>
  `;

  document.getElementById('add-provider')?.addEventListener('click', () => openSettings({ refresh: reload }));

  view.querySelectorAll('[data-delete-provider]').forEach((button) => {
    button.addEventListener('click', () => {
      deleteCustomProvider(button.dataset.deleteProvider);
      toast('Servidor eliminado', 'info');
      renderProviders(context);
    });
  });
}

function providerCardHTML(provider) {
  const domains = (provider.domains || []).join(' · ');
  return `
    <article class="provider-card">
      <div class="provider-head">
        <div class="provider-icon">${esc(provider.flag)}</div>
        <div>
          <div class="provider-name">
            ${esc(provider.name)}
            <span class="lang">Sin comprobar en vivo</span>
            ${provider.custom ? '<span class="lang">Personalizado</span>' : ''}
          </div>
          <div class="provider-domain">${esc(domains)}</div>
        </div>
      </div>
      <p class="provider-desc">${esc(provider.description || '')}</p>
      <div class="provider-pattern">
        <span>Película</span><code>${esc(provider.movie || '—')}</code>
        <span>Serie</span><code>${esc(provider.series || '—')}</code>
      </div>
      <div class="lang-row">
        ${(provider.langs || []).map((lang) => `
          <span class="lang ${/latino|castellano|español/i.test(lang) ? 'latino' : ''}">${esc(lang)}</span>`).join('')}
      </div>
      <div class="provider-foot">
        <span class="chip small">${esc(provider.quality || 'HD')}</span>
        <span class="chip small">${provider.idType === 'tmdb' ? 'ID TMDb' : 'ID IMDb'}</span>
        ${provider.spanish ? '<span class="lang latino">Español</span>' : ''}
        ${provider.custom ? `<button class="icon-btn small" type="button" data-delete-provider="${esc(provider.id)}" title="Eliminar servidor" aria-label="Eliminar servidor">🗑</button>` : ''}
      </div>
    </article>`;
}
