/* Ficha de persona del reparto: biografía y créditos reales de TMDb.
   Destino de los nombres del reparto en las fichas de película/serie. */
(() => {
  'use strict';

  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const pathMatch = /^\/person\/(\d{1,10})$/.exec(path);
  const queryId = new URLSearchParams(window.location.search).get('id') || '';
  const personId = pathMatch ? pathMatch[1] : (/^\d{1,10}$/.test(queryId) ? queryId : '');
  if (!/^\d{1,10}$/.test(personId) || Number(personId) < 1) return;
  // La plantilla también es accesible como asset directo (/person.html?id=…).
  if (!pathMatch && path !== '/person.html') return;

  const nameEl = document.getElementById('person-name');
  const breadcrumbEl = document.getElementById('person-breadcrumb');
  const cardEl = document.getElementById('person-card');
  const bioEl = document.getElementById('person-bio');
  const creditsEl = document.getElementById('person-credits');
  const creditsTitle = document.getElementById('person-credits-title');
  const creditsDescription = document.getElementById('person-credits-description');
  const statusEl = document.getElementById('person-status');
  if (!nameEl || !creditsEl) return;

  const DEPARTMENTS = {
    Acting: 'Actuación',
    Directing: 'Dirección',
    Production: 'Producción',
    Writing: 'Guion',
    Camera: 'Cámara',
    Sound: 'Sonido',
    Editing: 'Montaje',
    Art: 'Arte',
    'Costume & Make-Up': 'Vestuario y maquillaje',
    Lighting: 'Iluminación',
    Creator: 'Creación'
  };

  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  };
  const tmdbImage = (size, value) => {
    if (typeof value !== 'string' || !/^\/[\w./-]+$/.test(value)) return '';
    return `https://image.tmdb.org/t/p/${size}${value}`;
  };
  const longDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return '';
    const date = new Date(`${value}T00:00:00Z`);
    // Una fecha imposible (31 de febrero) rodaría a otro día: no se muestra.
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
      ? date.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
      : '';
  };

  function render(person) {
    const name = String(person?.name || '').trim().slice(0, 200);
    if (!name) return;
    document.title = `${name} · Torrent Pro`;
    nameEl.textContent = name;
    if (breadcrumbEl) breadcrumbEl.textContent = name;

    if (cardEl) {
      cardEl.replaceChildren();
      const photoUrl = tmdbImage('w500', person.profilePath);
      if (photoUrl) {
        const photo = make('img', 'person-photo');
        photo.src = photoUrl;
        photo.alt = `Foto de ${name}`;
        photo.loading = 'eager';
        photo.decoding = 'async';
        photo.referrerPolicy = 'no-referrer';
        photo.addEventListener('error', () => { photo.hidden = true; });
        cardEl.appendChild(photo);
      } else {
        cardEl.appendChild(make('span', 'person-photo person-photo--initials', (name[0] || 'P').toUpperCase()));
      }
      const facts = make('dl', 'person-facts');
      const addFact = (term, value) => {
        if (!value) return;
        facts.appendChild(make('dt', '', term));
        facts.appendChild(make('dd', '', value));
      };
      const birthday = longDate(person.birthday);
      addFact('Nacimiento', birthday ? `${birthday}${person.placeOfBirth ? ` · ${person.placeOfBirth}` : ''}` : person.placeOfBirth);
      addFact('Fallecimiento', longDate(person.deathday));
      addFact('Área', person.knownForDepartment ? (DEPARTMENTS[person.knownForDepartment] || person.knownForDepartment) : null);
      if (facts.children.length) cardEl.appendChild(facts);
      cardEl.hidden = false;
    }

    if (bioEl) {
      const bio = String(person.biography || '').trim();
      bioEl.textContent = bio.slice(0, 2000);
      bioEl.hidden = !bio;
    }

    creditsEl.replaceChildren();
    const credits = (Array.isArray(person.credits) ? person.credits : []).filter(credit =>
      credit && Number.isSafeInteger(credit.id) && credit.id > 0
      && (credit.type === 'movie' || credit.type === 'tv')
      && typeof credit.title === 'string' && credit.title.trim());
    if (!credits.length) {
      creditsEl.appendChild(make('p', 'catalog-unavailable', 'TMDb no publica créditos de actuación para esta persona.'));
      if (creditsTitle) creditsTitle.textContent = 'Filmografía';
      if (creditsDescription) creditsDescription.textContent = 'Sin créditos publicados por TMDb.';
    } else {
      const grid = make('div', 'media-grid');
      for (const credit of credits) {
        const card = make('a', 'media-card');
        card.href = credit.type === 'tv'
          ? `/torrent/tv/${credit.id}?auto=1&season=1&episode=1`
          : `/torrent/movie/${credit.id}?auto=1`;
        card.setAttribute('aria-label', `Ver ficha de ${credit.title} y buscar torrents`);
        const media = make('span', 'media-card-image');
        const posterUrl = tmdbImage('w500', credit.posterPath);
        if (posterUrl) {
          const image = make('img');
          image.src = posterUrl;
          image.alt = `Póster de ${credit.title}`;
          image.loading = 'lazy';
          image.decoding = 'async';
          image.referrerPolicy = 'no-referrer';
          image.addEventListener('error', () => { image.hidden = true; });
          media.appendChild(image);
        }
        media.appendChild(make('span', 'media-card-type', credit.type === 'tv' ? 'Serie' : 'Película'));
        card.appendChild(media);
        const body = make('span', 'media-card-body');
        if (Number.isInteger(credit.year) && credit.year > 0) {
          const facts = make('span', 'media-card-facts');
          facts.appendChild(make('span', 'is-year', String(credit.year)));
          body.appendChild(facts);
        }
        body.appendChild(make('span', 'media-card-title', credit.title.trim().slice(0, 200)));
        if (typeof credit.character === 'string' && credit.character.trim()) {
          body.appendChild(make('span', 'media-card-meta', credit.character.trim().slice(0, 100)));
        }
        body.appendChild(make('span', 'media-card-cta', 'Ver ficha y torrents'));
        card.appendChild(body);
        grid.appendChild(card);
      }
      creditsEl.appendChild(grid);
      if (creditsTitle) creditsTitle.textContent = 'Filmografía';
      if (creditsDescription) {
        creditsDescription.textContent = `${grid.children.length} ${grid.children.length === 1 ? 'crédito publicado' : 'créditos publicados'} por TMDb.`;
      }
    }
    if (statusEl) statusEl.hidden = true;
  }

  async function load() {
    try {
      const response = await fetch(`/api/catalog?person=${encodeURIComponent(personId)}`, {
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      let data = null;
      try { data = await response.json(); } catch { data = null; }
      if (!response.ok) {
        const message = data?.code === 'TMDB_NOT_CONFIGURED'
          ? 'El catálogo necesita la credencial de TMDb configurada como secreto en el servidor. El buscador por título sigue disponible.'
          : data?.code === 'CATALOG_ITEM_NOT_FOUND'
            ? 'TMDb no encuentra a esta persona.'
            : `No se pudo obtener la ficha de TMDb${response.status ? ` (HTTP ${response.status})` : ''}. Inténtalo de nuevo en unos segundos.`;
        throw new Error(message);
      }
      const person = data?.person;
      if (!person || String(person.id) !== String(Number(personId))) {
        throw new Error('La ficha devuelta no corresponde a esta persona.');
      }
      render(person);
    } catch (error) {
      creditsEl.replaceChildren();
      if (creditsTitle) creditsTitle.textContent = 'Filmografía';
      if (creditsDescription) creditsDescription.textContent = 'La ficha no está disponible ahora mismo.';
      if (statusEl) {
        statusEl.textContent = String(error?.message || 'No se pudo cargar la ficha.').slice(0, 400);
        statusEl.hidden = false;
      }
    }
  }
  load();
})();
