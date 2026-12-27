/*
 * Catálogo de portada estilo Youplex: hero en carrusel, filas horizontales
 * de tarjetas anchas (16:9) y de póster (2:3). Al pulsar una tarjeta se
 * rellena el buscador existente (título + ID de TMDb + episodio 1 en
 * series) y se lanza la búsqueda, igual que llevaría a la ficha.
 */
(() => {
  'use strict';

  const TMDB = 'https://image.tmdb.org/t/p/';
  const reducedMotion = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const img = (size, path) => `${TMDB}${size}/${path}`;

  /* Destacados del hero: backdrop original + sinopsis breve */
  const HERO = [
    {
      title: 'Mission: Cross 2', type: 'movie', rating: 7.1, year: 2026, tmdb: 1579433,
      backdrop: 'hzEDpvrYkhSzNhT6Y51JoHMUUjV.jpg',
      overview: 'Vuelve la misión encubierta: una operación imposible, un equipo reducido y cero margen de error.'
    },
    {
      title: 'On Your Ground', type: 'series', rating: 2.0, year: 2026, tmdb: 302986,
      backdrop: 'u6lLmH2AyIHhi2gRS7eOoYAbMF7.jpg',
      overview: 'Una historia de resistencia y de volver a empezar, en el lugar donde todo empezó.'
    },
    {
      title: 'Werwulf', type: 'movie', rating: 7.6, year: 2026, tmdb: 1421903,
      backdrop: 'jmW9NkzbpI9vhyxJU2x644Nj7VU.jpg',
      overview: 'En un bosque prohibido, algo despierta tras la luna llena y la frontera entre el hombre y la bestia empieza a desdibujarse.'
    },
    {
      title: 'King', type: 'movie', rating: 5.9, year: 2026, tmdb: 1145110,
      backdrop: 'tInyP783MTHruydmJMSo7mfag1U.jpg',
      overview: 'Un trono en disputa y una corte donde cada paso puede ser el último.'
    },
    {
      title: 'Jumanji: Open World', type: 'movie', rating: 7.1, year: 2026, tmdb: 1260649,
      backdrop: 'a8xudyesPoFALJ7l56MY27MJivu.jpg',
      overview: 'Un nuevo mundo de juego abre sus puertas y el equipo deberá recorrer niveles cada vez más peligrosos hasta encontrar la salida.'
    }
  ];

  /* Filas: las 4 primeras tarjetas de cada fila son anchas (backdrop 16:9). */
  const ROWS = [
    {
      id: 'cat-tendencias',
      heading: 'Tendencias en películas y series',
      items: [
        { t: 'Mission: Cross 2', r: 7.2, y: 2026, type: 'movie', date: '25 dic 2026', tmdb: 1579433, img: 'hzEDpvrYkhSzNhT6Y51JoHMUUjV.jpg', wide: true },
        { t: 'On Your Ground', r: 2.0, y: 2026, type: 'series', date: '25 dic 2026', tmdb: 302986, img: 'u6lLmH2AyIHhi2gRS7eOoYAbMF7.jpg', wide: true },
        { t: 'Werwulf', r: 7.8, y: 2026, type: 'movie', date: '24 dic 2026', tmdb: 1421903, img: 'jmW9NkzbpI9vhyxJU2x644Nj7VU.jpg', wide: true },
        { t: 'King', r: 5.8, y: 2026, type: 'movie', date: '23 dic 2026', tmdb: 1145110, img: 'tInyP783MTHruydmJMSo7mfag1U.jpg', wide: true },
        { t: 'Jumanji: Open World', r: 7.2, y: 2026, type: 'movie', date: 'Dic 2026', tmdb: 1260649, img: 'qGFuvcXqQdXS5ZNblDlVTOmK6mq.jpg' },
        { t: 'Tantara', r: 8.0, y: 2026, type: 'series', date: 'Dic 2026', tmdb: 256726, img: '63basY5kmrmqYRsgV2K6WToZdnl.jpg', wide: true },
        { t: 'Ray Gunn', r: 7.9, y: 2026, type: 'movie', date: 'Dic 2026', tmdb: 940009, img: 'rpP29aOKpHy1FhX8OZQdUICEs2j.jpg', wide: true },
        { t: 'Aakasamlo Oka Tara', r: 8.1, y: 2026, type: 'movie', date: 'Nov 2026', tmdb: 1322273, img: 'tN7NLrqxwhDsAgXuJSMg3CPmtTj.jpg', wide: true },
        { t: 'Ebenezer', r: 7.5, y: 2026, type: 'movie', date: 'Nov 2026', tmdb: 1567605, img: 'dW6CyAIlQTsvdJ3bLrCxY2SSchn.jpg', wide: true },
        { t: 'Club Kid', r: 7.8, y: 2026, type: 'movie', date: 'Nov 2026', tmdb: 1585239, img: 'o1qMU0ZB5XDX8IXJFFu3AkhOqjh.jpg' },
        { t: 'Wildwood', r: 8.2, y: 2026, type: 'movie', date: 'Oct 2026', tmdb: 791523, img: 'snFM00mpNAfUzUtkdEW0uDEvXA0.jpg' },
        { t: 'Resident Evil', r: 7.5, y: 2026, type: 'movie', date: 'Sep 2026', tmdb: 1423191, img: 'gAgWJhUSQWCgtKR8170nMkYlBda.jpg' },
        { t: 'Spider-Man: Brand New Day', r: 8.4, y: 2026, type: 'movie', date: 'Jul 2026', tmdb: 969681, img: 'bjiS5ipwxb9JFy3XRRN4OAilSeX.jpg' },
        { t: 'The Odyssey', r: 8.0, y: 2026, type: 'movie', date: 'Jul 2026', tmdb: 1368337, img: '5rhTDKUhPYvpdQIijFIs5VoWsON.jpg' },
        { t: 'Obsession', r: 8.1, y: 2026, type: 'movie', date: 'May 2026', tmdb: 1339713, img: 'bRwnj8WEKBCvmfeUNOukJPwB43K.jpg' },
        { t: 'Fatherland', r: 7.1, y: 2026, type: 'movie', date: 'Jun 2026', tmdb: 1437696, img: 'oNejN1l69nBF8LdQwy5FkAQZT44.jpg' },
        { t: 'The Åre Murders', r: 6.7, y: 2025, type: 'series', date: 'Feb 2025', tmdb: 224021, img: '9hUh2yK71us4uO3cKeDq9ONu69.jpg' },
        { t: 'Dexter: Resurrection', r: 8.6, y: 2025, type: 'series', date: 'Jul 2025', tmdb: 259909, img: 'o2Oyi3boT100bY5kCP4MBiTeetO.jpg' },
        { t: 'Black Clover', r: 8.5, y: 2017, type: 'series', date: 'Oct 2017', tmdb: 73223, img: 'uZUtoVChBGhNj9OfrM2LYpwBm8E.jpg' },
        { t: 'Proxies', r: 7.8, y: 2026, type: 'movie', date: 'Dic 2026', tmdb: 1623160, img: '3WZXLIvgxsz2S9DcGEgsg4mYa5l.jpg' }
      ]
    },
    {
      id: 'cat-peliculas',
      heading: 'Películas populares',
      items: [
        { t: 'Avengers: Secret Wars', r: null, y: 2027, type: 'movie', date: '15 dic 2027', tmdb: 1003598, img: 'rytc6Lf4447C0CDncwFa4gxe0vY.jpg', wide: true },
        { t: 'Revenge', r: 4.7, y: 2026, type: 'movie', date: '23 dic 2026', tmdb: 1620334, img: '9yYJleNiTZYsdFkHh9pV1EK3DhO.jpg', wide: true },
        { t: 'King', r: 5.9, y: 2026, type: 'movie', date: '23 dic 2026', tmdb: 1145110, img: 'tInyP783MTHruydmJMSo7mfag1U.jpg', wide: true },
        { t: 'Jumanji: Open World', r: 7.5, y: 2026, type: 'movie', date: '23 dic 2026', tmdb: 1260649, img: 'a8xudyesPoFALJ7l56MY27MJivu.jpg', wide: true },
        { t: 'Avengers: Doomsday', r: 6.6, y: 2026, type: 'movie', date: 'Dic 2026', tmdb: 1003596, img: '3DSrNTHvf7Kiaz6yCqx1665pm9T.jpg' },
        { t: 'Dune: Part Three', r: 7.4, y: 2026, type: 'movie', date: 'Dic 2026', tmdb: 1170608, img: 'd43fvHQsIMa4kpyhKXw0haEJIvI.jpg' },
        { t: 'Proxies', r: 7.8, y: 2026, type: 'movie', date: 'Dic 2026', tmdb: 1623160, img: '3WZXLIvgxsz2S9DcGEgsg4mYa5l.jpg' },
        { t: 'Recep Ivedik 8 - Part 1', r: 5.2, y: 2026, type: 'movie', date: 'Dic 2026', tmdb: 1584720, img: 'ceBi43r8lBssQ59hFqWxzN1tJ0s.jpg' },
        { t: 'Ray Gunn', r: 7.9, y: 2026, type: 'movie', date: 'Dic 2026', tmdb: 940009, img: 'rpP29aOKpHy1FhX8OZQdUICEs2j.jpg' },
        { t: 'The Further Mis-Adventures of Cliff Booth', r: 7.4, y: 2026, type: 'movie', date: 'Nov 2026', tmdb: 1457866, img: 'thX8Rs7nfgmPHfCgjoFuRovy49l.jpg' },
        { t: 'The Hunger Games: Sunrise on the Reaping', r: 7.6, y: 2026, type: 'movie', date: 'Nov 2026', tmdb: 1300968, img: '5ffVOGY3x3Sn3jovzvycJeizpks.jpg' },
        { t: 'Ramayana: Rise of a Legend', r: 7.4, y: 2026, type: 'movie', date: 'Nov 2026', tmdb: 656908, img: 'vBQ7wks68OhJKlb3RnXSl2yXBXK.jpg' },
        { t: 'Spider-Man: Brand New Day', r: 8.4, y: 2026, type: 'movie', date: 'Jul 2026', tmdb: 969681, img: 'bjiS5ipwxb9JFy3XRRN4OAilSeX.jpg' },
        { t: 'The Odyssey', r: 8.0, y: 2026, type: 'movie', date: 'Jul 2026', tmdb: 1368337, img: '5rhTDKUhPYvpdQIijFIs5VoWsON.jpg' },
        { t: 'War of the Worlds', r: 4.0, y: 2025, type: 'movie', date: 'Jul 2025', tmdb: 755898, img: 'yvirUYrva23IudARHn3mMGVxWqM.jpg' },
        { t: 'Dune: Part Two', r: 8.1, y: 2024, type: 'movie', date: 'Feb 2024', tmdb: 693134, img: '6izwz7rsy95ARzTR3poZ8H6c5pp.jpg' },
        { t: 'Dune', r: 7.8, y: 2021, type: 'movie', date: 'Sep 2021', tmdb: 438631, img: 'v1tRXZ4JtD2Iv6fjkPvT4GiwslV.jpg' },
        { t: 'Avengers: Infinity War', r: 8.2, y: 2018, type: 'movie', date: 'Abr 2018', tmdb: 299536, img: '7WsyChQLEftFiDOVTGkv3hFpyyt.jpg' },
        { t: 'Home Alone 2: Lost in New York', r: 6.8, y: 1992, type: 'movie', date: 'Nov 1992', tmdb: 772, img: 'uuitWHpJwxD1wruFl2nZHIb4UGN.jpg' },
        { t: 'Home Alone', r: 7.5, y: 1990, type: 'movie', date: 'Nov 1990', tmdb: 771, img: 'onTSipZ8R3bliBdKfPtsDuHTdlL.jpg' }
      ]
    },
    {
      id: 'cat-series',
      heading: 'Series mejor valoradas',
      items: [
        { t: 'The Remarried Empress', r: 8.8, y: 2026, type: 'series', date: '3 nov 2026', tmdb: 279246, img: 'fNcpHmuZLKoyhNMBEzdqzX8iIvg.jpg', wide: true },
        { t: 'Dragon Ball Super: Beerus', r: 9.6, y: 2026, type: 'series', date: '11 oct 2026', tmdb: 312359, img: 'kIDWT8gOEu6AufLKvT3Zq0gRodh.jpg', wide: true },
        { t: 'Avatar: Seven Havens', r: 8.8, y: 2026, type: 'series', date: '9 oct 2026', tmdb: 284833, img: 't2KFGH07Al4XuIZLHRlF1Hj9IJB.jpg', wide: true },
        { t: 'The Polygamist', r: 8.8, y: 2026, type: 'series', date: '12 jun 2026', tmdb: 322430, img: 'hGCQ0tsJMpKjfrnCyYY0kMY2kY1.jpg', wide: true },
        { t: 'Teach You a Lesson', r: 9.3, y: 2026, type: 'series', date: 'Jun 2026', tmdb: 276161, img: 'fMECSPrTmRClSViMsXFYmiYIcWP.jpg' },
        { t: 'Among Us', r: 8.9, y: 2026, type: 'series', date: 'Jun 2026', tmdb: 229544, img: 'ourBbG4B1dAjfFUCzuUYEZpR101.jpg' },
        { t: 'Dutton Ranch', r: 9.1, y: 2026, type: 'series', date: 'May 2026', tmdb: 299167, img: 'xsiecCxd8lkcAluw0wWwbW5CwSv.jpg' },
        { t: 'Off Campus', r: 8.8, y: 2026, type: 'series', date: 'May 2026', tmdb: 273240, img: 'tcPc5ZMBO4y2BtCJMe3o2nwZb2B.jpg' },
        { t: 'Perfect Crown', r: 8.9, y: 2026, type: 'series', date: 'Abr 2026', tmdb: 278573, img: 'ocXkHSslrSWMz2ZJGl5MjF6dQr3.jpg' },
        { t: 'When Life Gives You Tangerines', r: 8.8, y: 2025, type: 'series', date: 'Mar 2025', tmdb: 219246, img: '1VC3sEFxYXYDqQUCAnvWfUsYg1s.jpg' },
        { t: 'Wizards Beyond Waverly Place', r: 8.8, y: 2024, type: 'series', date: 'Oct 2024', tmdb: 245026, img: '5hrBpjFzIqmN9k7QxEC610gwZGw.jpg' },
        { t: 'No One Will Miss Us', r: 8.8, y: 2024, type: 'series', date: 'Ago 2024', tmdb: 259666, img: 'jMWihiG2mY8RLJNEe1fehtQn3o6.jpg' },
        { t: "Frieren: Beyond Journey's End", r: 8.8, y: 2023, type: 'series', date: 'Sep 2023', tmdb: 209867, img: 'dqZENchTd7lp5zht7BdlqM7RBhD.jpg' },
        { t: 'The Good Bad Mother', r: 8.9, y: 2023, type: 'series', date: 'Abr 2023', tmdb: 214999, img: 'm3xAWhl5Au7EYm6d2EQ26lPjuQF.jpg' },
        { t: 'Arcane', r: 8.7, y: 2021, type: 'series', date: 'Nov 2021', tmdb: 94605, img: '87C0wecB8bHb1PsrKBI4kJiEkgV.jpg' },
        { t: 'Chernobyl', r: 8.7, y: 2019, type: 'series', date: 'May 2019', tmdb: 87108, img: 'hlLXt2tOPT6RRnjiUmoxyG1LTFi.jpg' },
        { t: 'The Chosen', r: 8.9, y: 2019, type: 'series', date: 'Abr 2019', tmdb: 85077, img: 'nr0r7YTn1l84KLG1iCSO5ofHTvO.jpg' },
        { t: 'Breaking Bad', r: 9.0, y: 2008, type: 'series', date: 'Ene 2008', tmdb: 1396, img: 'anFx9aTOOYqgS3v7x3R84Kz67ly.jpg' },
        { t: 'Avatar: The Last Airbender', r: 8.8, y: 2005, type: 'series', date: 'Feb 2005', tmdb: 246, img: 'yaGt4GIutpbXHsv48tWceWg6s56.jpg' },
        { t: 'One Piece', r: 8.8, y: 1999, type: 'series', date: 'Oct 1999', tmdb: 37854, img: 'dB4EDhre2dsC2kxYDavyKWqLQwi.jpg' }
      ]
    },
    {
      id: 'cat-proximos',
      heading: 'Próximos estrenos',
      items: [
        { t: 'Werwulf', r: 7.8, y: 2026, type: 'movie', date: '24 dic 2026', tmdb: 1421903, img: 'jmW9NkzbpI9vhyxJU2x644Nj7VU.jpg', wide: true },
        { t: 'King', r: 5.6, y: 2026, type: 'movie', date: '23 dic 2026', tmdb: 1145110, img: 'tInyP783MTHruydmJMSo7mfag1U.jpg', wide: true },
        { t: 'Jumanji: Open World', r: 7.3, y: 2026, type: 'movie', date: '23 dic 2026', tmdb: 1260649, img: 'a8xudyesPoFALJ7l56MY27MJivu.jpg', wide: true },
        { t: 'The Angry Birds Movie 3', r: 7.4, y: 2026, type: 'movie', date: '23 dic 2026', tmdb: 1300926, img: 'ieAytQ8YcWEZGQpbBy7vHVddwd.jpg', wide: true },
        { t: 'Avengers: Doomsday', r: 6.6, y: 2026, type: 'movie', date: 'Dic 2026', tmdb: 1003596, img: '3DSrNTHvf7Kiaz6yCqx1665pm9T.jpg' },
        { t: 'Zero A.D.: The Birth of Christ', r: 7.8, y: 2026, type: 'movie', date: 'Dic 2026', tmdb: 1408207, img: 'dUeEofJFpp04OjRr2hatZGCFrlR.jpg' },
        { t: 'Focker In-Law', r: 7.0, y: 2026, type: 'movie', date: 'Nov 2026', tmdb: 1400336, img: 'bZhYdECsSuCrmbfYhKAc2bgsNz.jpg' },
        { t: 'Inherit', r: 8.0, y: 2026, type: 'movie', date: 'Nov 2026', tmdb: 1480276, img: 'mcHtO8g68IESEsoAwg4kJzztMlV.jpg' },
        { t: 'Paper Tiger', r: 7.1, y: 2026, type: 'movie', date: 'Nov 2026', tmdb: 1381273, img: 'p6oLmq5KmuWY6uRXBQBL2q30jia.jpg' },
        { t: 'I Play Rocky', r: 8.1, y: 2026, type: 'movie', date: 'Nov 2026', tmdb: 1286656, img: 'dvIH9e3WyiyRwFaZF6D8k3FBJgp.jpg' },
        { t: 'Ramayana: Rise of a Legend', r: 7.4, y: 2026, type: 'movie', date: 'Nov 2026', tmdb: 656908, img: 'vBQ7wks68OhJKlb3RnXSl2yXBXK.jpg' },
        { t: 'Club Kid', r: 7.8, y: 2026, type: 'movie', date: 'Nov 2026', tmdb: 1585239, img: 'o1qMU0ZB5XDX8IXJFFu3AkhOqjh.jpg' },
        { t: 'The Cat in the Hat', r: 7.0, y: 2026, type: 'movie', date: 'Oct 2026', tmdb: 1117898, img: 'mWN6knIVJ2o7eGwSm7mOgSCwNUc.jpg' },
        { t: 'Wildwood', r: 8.2, y: 2026, type: 'movie', date: 'Oct 2026', tmdb: 791523, img: 'snFM00mpNAfUzUtkdEW0uDEvXA0.jpg' },
        { t: 'You Can See Everything', r: 8.2, y: 2026, type: 'movie', date: 'Oct 2026', tmdb: 1765072, img: 'mVh3qkw2NUFxWWyF0G1hg2Wh0K5.jpg' },
        { t: 'The Only Living Pickpocket in New York', r: 7.1, y: 2026, type: 'movie', date: 'Oct 2026', tmdb: 1458099, img: 'zNh3rksFBTAGC426LBTwQlhehdB.jpg' },
        { t: 'La Bola Negra', r: 7.8, y: 2026, type: 'movie', date: 'Sep 2026', tmdb: 1422041, img: 'jT5SR5qc9KvVg7HUEmjMWEUYMce.jpg' },
        { t: 'Runner', r: 8.0, y: 2026, type: 'movie', date: 'Sep 2026', tmdb: 1377237, img: 'vJk2TW1QZAmBiD7oj9ZF9EPTYY1.jpg' },
        { t: 'Coyote vs. Acme', r: 8.1, y: 2026, type: 'movie', date: 'Ago 2026', tmdb: 1204680, img: 'kYDCl2y0VPvhT5eYWbMRInPoB03.jpg' },
        { t: 'Spider-Man: Brand New Day', r: 8.4, y: 2026, type: 'movie', date: 'Jul 2026', tmdb: 969681, img: 'bjiS5ipwxb9JFy3XRRN4OAilSeX.jpg' }
      ]
    }
  ];

  const typeLabel = type => (type === 'series' ? 'Serie' : 'Película');

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function ratingBadge(rating) {
    if (rating == null) return make('span', 'card-badge card-badge--none', 'Próximamente');
    const variant = rating >= 7 ? 'card-badge--ok' : rating >= 5 ? 'card-badge--warn' : 'card-badge--bad';
    const badge = make('span', `card-badge ${variant}`);
    badge.appendChild(make('span', 'star', '★'));
    badge.appendChild(make('span', '', rating.toFixed(1)));
    return badge;
  }

  /* ---------- Abrir una obra en el buscador ---------- */
  function fireEvent(element, type) {
    const view = element.ownerDocument?.defaultView || window;
    const Ctor = view.Event || window.Event;
    if (Ctor) element.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true }));
  }

  function openInSearch(item) {
    const form = document.getElementById('ts-form');
    const nameInput = document.getElementById('ts-name');
    const tmdbInput = document.getElementById('ts-tmdb');
    const imdbInput = document.getElementById('ts-imdb');
    const seasonInput = document.getElementById('ts-season');
    const episodeInput = document.getElementById('ts-episode');
    if (!form || !nameInput) return;

    const type = item.type === 'series' ? 'series' : 'movie';
    const radio = form.querySelector(`input[name="ts-type"][value="${type}"]`);
    if (radio && !radio.checked) {
      radio.checked = true;
      fireEvent(radio, 'change');
    }
    nameInput.value = String(item.title || item.t || '').slice(0, 120);
    if (tmdbInput) tmdbInput.value = item.tmdb ? String(item.tmdb) : '';
    if (imdbInput) imdbInput.value = '';
    if (seasonInput) seasonInput.value = '1';
    if (episodeInput) episodeInput.value = '1';

    const target = document.getElementById('torrent-search');
    if (target && typeof target.scrollIntoView === 'function') {
      try { target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' }); } catch { /* sin scroll */ }
    }
    fireEvent(form, 'submit');
  }

  /* ---------- Hero en carrusel ---------- */
  function buildHero() {
    const track = document.getElementById('hero-track');
    const dotsBox = document.getElementById('hero-dots');
    const hero = document.getElementById('hero');
    if (!track || !dotsBox || !HERO.length) return;

    const slides = [];
    const dots = [];
    HERO.forEach((item, index) => {
      const slide = make('article', 'hero-slide');
      slide.setAttribute('aria-roledescription', 'slide');
      slide.setAttribute('aria-label', `${index + 1} de ${HERO.length}: ${item.title}`);
      slide.setAttribute('aria-hidden', index === 0 ? 'false' : 'true');

      const bg = make('img', 'hero-bg');
      bg.src = img('w1280', item.backdrop);
      bg.alt = '';
      bg.loading = index === 0 ? 'eager' : 'lazy';
      bg.decoding = 'async';
      bg.referrerPolicy = 'no-referrer';
      slide.appendChild(bg);
      slide.appendChild(make('div', 'hero-shade'));

      const content = make('div', 'hero-content wrap');
      const textBox = make('div', 'hero-text');
      const badges = make('div', 'hero-badges');
      const rating = make('span', 'hero-badge hero-badge--rating');
      rating.appendChild(make('span', 'star', '★'));
      rating.appendChild(make('span', '', item.rating.toFixed(1)));
      badges.appendChild(rating);
      badges.appendChild(make('span', 'hero-badge hero-badge--type', typeLabel(item.type)));
      textBox.appendChild(badges);
      textBox.appendChild(make('h2', 'hero-title', item.title));
      textBox.appendChild(make('p', 'hero-overview', item.overview));

      const actions = make('div', 'hero-actions');
      const cta = make('button', 'hero-cta');
      cta.type = 'button';
      cta.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3v10m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      cta.appendChild(make('span', '', 'Obtener torrents'));
      cta.addEventListener('click', () => openInSearch(item));
      actions.appendChild(cta);
      const more = make('a', 'hero-more', 'Ir al buscador');
      more.href = '#torrent-search';
      actions.appendChild(more);
      textBox.appendChild(actions);

      content.appendChild(textBox);
      slide.appendChild(content);
      track.appendChild(slide);
      slides.push(slide);

      const dot = make('button', 'hero-dot');
      dot.type = 'button';
      dot.setAttribute('aria-label', `Ir al destacado ${index + 1}: ${item.title}`);
      if (index === 0) dot.setAttribute('aria-current', 'true');
      dot.addEventListener('click', () => { show(index); restart(); });
      dotsBox.appendChild(dot);
      dots.push(dot);
    });

    let current = 0;
    let timer = null;
    function show(index) {
      current = (index + slides.length) % slides.length;
      slides.forEach((slide, i) => {
        const active = i === current;
        slide.classList.toggle('is-active', active);
        slide.setAttribute('aria-hidden', active ? 'false' : 'true');
      });
      dots.forEach((dot, i) => {
        dot.classList.toggle('is-active', i === current);
        if (i === current) dot.setAttribute('aria-current', 'true');
        else dot.removeAttribute('aria-current');
      });
    }
    function stop() {
      if (timer) { window.clearInterval(timer); timer = null; }
    }
    function restart() {
      stop();
      if (reducedMotion || slides.length < 2) return;
      timer = window.setInterval(() => {
        if (document.hidden) return;
        show(current + 1);
      }, 6000);
    }

    show(0);
    restart();

    const prev = document.getElementById('hero-prev');
    const next = document.getElementById('hero-next');
    prev?.addEventListener('click', () => { show(current - 1); restart(); });
    next?.addEventListener('click', () => { show(current + 1); restart(); });

    if (hero) {
      hero.addEventListener('mouseenter', stop);
      hero.addEventListener('mouseleave', restart);
      hero.addEventListener('focusin', stop);
      hero.addEventListener('focusout', restart);
    }
    window.addEventListener('pagehide', stop);
  }

  /* ---------- Tarjetas y filas ---------- */
  function buildCard(item) {
    const li = make('li', item.wide ? 'is-wide' : 'is-poster');
    li.dataset.type = item.type;
    li.dataset.year = String(item.y);
    li.dataset.rating = item.r == null ? '0' : String(item.r);
    li.dataset.title = item.t.toLowerCase();
    const button = make('button', item.wide ? 'card card--wide' : 'card card--poster');
    button.type = 'button';
    button.setAttribute('aria-label', `${item.t} (${item.y}): obtener torrents`);

    const media = make('span', 'card-media');
    const image = make('img');
    image.src = img(item.wide ? 'w780' : 'w500', item.img);
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    media.appendChild(image);

    if (item.wide) {
      const badges = make('span', 'card-wide-badges');
      badges.appendChild(ratingBadge(item.r));
      badges.appendChild(make('span', 'card-badge card-badge--torrents', 'Torrents'));
      media.appendChild(badges);
      media.appendChild(make('span', 'card-shade'));
      const body = make('span', 'card-body');
      const meta = make('span', 'card-meta');
      meta.appendChild(make('span', 'card-typechip', typeLabel(item.type)));
      meta.appendChild(make('span', 'card-metasep', `• ${item.y} • ${item.date}`));
      body.appendChild(meta);
      body.appendChild(make('span', 'card-title', item.t));
      const cta = make('span', 'card-cta');
      cta.appendChild(make('span', 'card-cta-icon', '↓'));
      cta.appendChild(make('span', '', 'Obtener torrents'));
      body.appendChild(cta);
      media.appendChild(body);
      button.appendChild(media);
    } else {
      media.appendChild(ratingBadge(item.r));
      media.appendChild(make('span', 'card-yearbadge', String(item.y)));
      button.appendChild(media);
      button.appendChild(make('span', 'card-title', item.t));
      const meta = make('span', 'card-meta');
      meta.appendChild(make('span', `card-type card-type--${item.type}`, typeLabel(item.type)));
      meta.appendChild(make('span', 'card-date', item.date));
      button.appendChild(meta);
    }
    button.addEventListener('click', () => openInSearch(item));
    li.appendChild(button);
    return li;
  }

  function buildRows() {
    // Las cabeceras de fila viven en el HTML (anclas válidas sin JS);
    // aquí solo se rellenan las tarjetas y se cablean las flechas.
    for (const row of ROWS) {
      const section = document.getElementById(row.id);
      const track = section?.querySelector('.row-track');
      if (!section || !track) continue;

      const heading = section.querySelector('h2')?.textContent?.trim() || row.heading;
      const items = row.id === 'cat-tendencias' ? row.items.slice(5) : row.items;
      const count = section.querySelector('.row-count');
      if (count) count.textContent = String(items.length);

      for (const item of items) track.appendChild(buildCard(item));

      const page = direction => {
        if (typeof track.scrollBy !== 'function') return;
        track.scrollBy({ left: direction * Math.max(320, (track.clientWidth || 640) * 0.85), behavior: reducedMotion ? 'auto' : 'smooth' });
      };
      for (const arrow of section.querySelectorAll('.row-arrow')) {
        const direction = arrow.dataset.dir === '-1' ? -1 : 1;
        arrow.setAttribute('aria-label', `Desplazar ${heading} hacia ${direction < 0 ? 'atrás' : 'adelante'}`);
        arrow.addEventListener('click', () => page(direction));
      }
    }
  }

  function applyCatalogFilter(filter) {
    for (const row of ROWS) {
      const section = document.getElementById(row.id);
      if (!section) continue;
      section.hidden = (filter === 'movie' && row.id === 'cat-series')
        || (filter === 'series' && (row.id === 'cat-peliculas' || row.id === 'cat-proximos'));
      let visible = 0;
      for (const li of section.querySelectorAll('.row-track > li')) {
        const show = filter === 'all' || li.dataset.type === filter;
        li.hidden = !show;
        if (show) visible++;
      }
      if (row.id === 'cat-tendencias') {
        const count = section.querySelector('.row-count');
        if (count) count.textContent = String(visible);
      }
    }
  }

  function sortCatalogRows(mode) {
    const comparators = {
      recent: (a, b) => (Number(b.dataset.year || 0) - Number(a.dataset.year || 0)) || (Number(b.dataset.rating || 0) - Number(a.dataset.rating || 0)),
      top: (a, b) => Number(b.dataset.rating || 0) - Number(a.dataset.rating || 0),
      az: (a, b) => (a.dataset.title || '').localeCompare(b.dataset.title || '', 'es')
    };
    const compare = comparators[mode];
    if (!compare) return;
    for (const track of document.querySelectorAll('.row-track')) {
      const items = [...track.children];
      items.sort(compare);
      for (const li of items) track.appendChild(li);
    }
  }

  function buildCatalogChrome() {
    for (const tab of document.querySelectorAll('.catalog-tab')) {
      tab.addEventListener('click', () => {
        for (const other of document.querySelectorAll('.catalog-tab')) {
          const active = other === tab;
          other.classList.toggle('is-active', active);
          other.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
        applyCatalogFilter(tab.dataset.filter || 'all');
      });
    }
    const sort = document.getElementById('catalog-sort');
    if (sort) sort.addEventListener('change', () => sortCatalogRows(sort.value));
    const form = document.getElementById('catalog-search-form');
    const input = document.getElementById('catalog-search');
    if (form) {
      form.addEventListener('submit', event => {
        event.preventDefault();
        const query = (input?.value || '').replace(/\s+/g, ' ').trim();
        if (!query) { input?.focus(); return; }
        openInSearch({ title: query, type: 'movie', tmdb: '' });
      });
    }
  }

  /* ---------- Buscador de la cabecera ---------- */
  function buildHeaderSearch() {
    const form = document.getElementById('site-search-form');
    const input = document.getElementById('site-search');
    if (!form || !input) return;
    form.addEventListener('submit', event => {
      event.preventDefault();
      const query = input.value.replace(/\s+/g, ' ').trim();
      if (!query) { input.focus(); return; }
      openInSearch({ title: query, type: 'movie', tmdb: '' });
    });
  }

  buildHero();
  buildRows();
  buildCatalogChrome();
  buildHeaderSearch();
})();
