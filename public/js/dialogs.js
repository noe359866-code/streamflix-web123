import { getProfiles, getActiveProfile, setActiveProfile, createProfile, getPrefs, savePrefs, addCustomProvider, deleteCustomProvider } from './store.js';
import { getProviders, validProviderTemplate } from './providers.js';
import { esc, toast, openModal, closeModal } from './ui.js';

export function updateProfileButton() {
  const button = document.getElementById('profile-btn');
  if (button) { button.textContent = getActiveProfile().name.slice(0, 1).toUpperCase(); button.setAttribute('aria-label', `Perfil: ${getActiveProfile().name}. Cambiar perfil`); }
}

export function openProfiles({ refresh }) {
  const active = getActiveProfile();
  openModal({ title: '¿Quién va a ver?', body: `<p class="profile-intro">Un espacio para cada quien.</p><div class="profile-grid">${getProfiles().map((profile, i) => `<button class="profile-choice ${profile.id === active.id ? 'selected' : ''}" data-profile="${esc(profile.id)}" aria-pressed="${profile.id === active.id}"><span class="profile-face face-${i}">${esc(profile.name.slice(0, 1).toUpperCase())}</span><strong>${esc(profile.name)}</strong><small>${profile.id === active.id ? 'Perfil activo' : 'Seleccionar'}</small></button>`).join('')}</div>${getProfiles().length < 5 ? '<form id="new-profile-form" class="new-profile-form"><label for="profile-name">Crear perfil</label><div><input id="profile-name" maxlength="24" required placeholder="Nombre del perfil" autocomplete="off"><button class="btn btn-primary" type="submit">Añadir</button></div></form>' : ''}<p class="profile-disclaimer">Perfiles locales · Hasta 5 perfiles. Las listas y el historial se guardan por separado en este navegador; no son cuentas en línea ni se sincronizan entre dispositivos.</p>`, onMount: modal => {
    modal.querySelectorAll('[data-profile]').forEach(button => button.addEventListener('click', () => {
      setActiveProfile(button.dataset.profile); updateProfileButton(); closeModal(); refresh(); toast(`Hola, ${getActiveProfile().name}`, 'success');
    }));
    modal.querySelector('form')?.addEventListener('submit', event => {
      event.preventDefault();
      const profile = createProfile(modal.querySelector('input').value);
      if (!profile) return;
      setActiveProfile(profile.id); updateProfileButton(); closeModal(); refresh(); toast('Perfil creado', 'success');
    });
  }});
}

/* ============================================================
   Configuración
   ============================================================ */

export function openSettings({ refresh }) {
  const prefs = getPrefs();
  const providers = getProviders();
  const custom = providers.filter((provider) => provider.custom);

  const body = `
    <div class="settings-section">
      <h4>Preferencias</h4>
      <div class="form-field">
        <label for="pref-server">Servidor predeterminado</label>
        <select id="pref-server">
          <option value="spinflix-bot" ${prefs.defaultServer === 'spinflix-bot' ? 'selected' : ''}>
            ⚡ SpinFlix Bot (LaMovieBot · automático)
          </option>
          ${providers.map((provider) => `
            <option value="${esc(provider.id)}" ${provider.id === prefs.defaultServer ? 'selected' : ''}>
              ${provider.flag} ${esc(provider.name)}${provider.spanish ? ' · ES' : ''}
            </option>`).join('')}
        </select>
        <p class="hint">Se usará al abrir el reproductor si está disponible. Si SpinFlix Bot no encuentra el título, se usan las plantillas de respaldo.</p>
      </div>
      <div class="form-field">
        <label for="pref-subs">Idioma de subtítulos</label>
        <select id="pref-subs">
          <option value="es" ${prefs.subsLang === 'es' ? 'selected' : ''}>Español</option>
          <option value="es-MX" ${prefs.subsLang === 'es-MX' ? 'selected' : ''}>Español latino</option>
          <option value="en" ${prefs.subsLang === 'en' ? 'selected' : ''}>Inglés</option>
        </select>
        <p class="hint">Se aplica en los servidores que soportan idioma por URL (VidCore).</p>
      </div>
      <p class="hint">Los reproductores pertenecen a terceros: su disponibilidad, contenido y publicidad pueden cambiar. Solo se ofrecen enlaces compatibles con los IDs del título.</p>
    </div>

    <div class="settings-section">
      <h4>Servidores personalizados</h4>
      <p class="muted small" style="margin-bottom:14px">Usa URLs HTTPS con <code>{imdb}</code> o <code>{tmdb}</code>, y <code>{s}</code>/<code>{e}</code> para episodios.
      Ejemplo: <code>https://mi-sitio.com/embed/movie/{imdb}</code></p>

      <div class="custom-list">
        ${custom.length
          ? custom.map((provider) => `
            <div class="custom-row">
              <span>${provider.flag} <strong>${esc(provider.name)}</strong> <span class="muted small">· ${esc((provider.langs || []).join(', '))}</span></span>
              <button class="icon-btn small" type="button" data-delete-provider="${esc(provider.id)}" aria-label="Eliminar">✕</button>
            </div>`).join('')
          : '<p class="muted small">Sin servidores personalizados.</p>'}
      </div>

      <div class="form-grid">
        <div class="form-field">
          <label for="cp-name">Nombre</label>
          <input id="cp-name" placeholder="Mi servidor" />
        </div>
        <div class="form-field">
          <label for="cp-langs">Idiomas</label>
          <input id="cp-langs" placeholder="Latino, Español, Subtitulado" />
        </div>
        <div class="form-field full">
          <label for="cp-movie">URL películas</label>
          <input id="cp-movie" placeholder="https://ejemplo.com/embed/movie/{imdb}" />
        </div>
        <div class="form-field full">
          <label for="cp-series">URL series</label>
          <input id="cp-series" placeholder="https://ejemplo.com/embed/tv/{imdb}/{s}/{e}" />
        </div>
        <div class="form-field full">
          <label for="cp-desc">Descripción</label>
          <input id="cp-desc" placeholder="Opcional" />
        </div>
      </div>
      <button class="btn btn-primary btn-sm" type="button" id="cp-add">Guardar servidor</button>
    </div>
  `;

  openModal({
    title: 'Configuración',
    body,
    footer: `
      <button class="btn btn-ghost" type="button" data-close-modal>Cerrar</button>
      <button class="btn btn-primary" type="button" id="save-prefs">Guardar</button>
    `,
    onMount(modal) {
      modal.querySelector('#save-prefs')?.addEventListener('click', () => {
        savePrefs({
          defaultServer: modal.querySelector('#pref-server')?.value,
          subsLang: modal.querySelector('#pref-subs')?.value
        });
        toast('Preferencias guardadas', 'success');
        closeModal();
        if (location.hash.startsWith('#/ver')) refresh();
      });

      modal.querySelector('#cp-add')?.addEventListener('click', () => {
        const name = modal.querySelector('#cp-name')?.value.trim();
        const movie = modal.querySelector('#cp-movie')?.value.trim();
        const series = modal.querySelector('#cp-series')?.value.trim();

        if (!name || (!movie && !series)) {
          toast('Completa el nombre y al menos una URL', 'error');
          return;
        }
        if (movie && !validProviderTemplate(movie)) {
          toast('La URL de películas debe ser HTTPS, sin credenciales, y contener {imdb} o {tmdb}', 'error');
          return;
        }
        if (series && !validProviderTemplate(series)) {
          toast('La URL de series debe ser HTTPS, sin credenciales, y contener {imdb} o {tmdb}', 'error');
          return;
        }

        const langs = (modal.querySelector('#cp-langs')?.value || '')
          .split(',')
          .map((lang) => lang.trim())
          .filter(Boolean);

        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        const id = `custom-${slug || 'server'}-${Date.now().toString(36)}`;

        addCustomProvider({
          id,
          name,
          flag: '⭐',
          custom: true,
          spanish: true,
          verificationStatus: 'unknown',
          idType: (movie || series).includes('{tmdb}') ? 'tmdb' : 'imdb',
          langs: langs.length ? langs : ['Español'],
          quality: 'HD',
          description: modal.querySelector('#cp-desc')?.value.trim() || 'Servidor personalizado.',
          movie,
          series,
          domains: []
        });

        toast('Servidor agregado', 'success');
        closeModal();
        refresh();
      });

      modal.querySelectorAll('[data-delete-provider]').forEach((button) => {
        button.addEventListener('click', () => {
          deleteCustomProvider(button.dataset.deleteProvider);
          toast('Servidor eliminado', 'info');
          closeModal();
          refresh();
        });
      });
    }
  });
}
