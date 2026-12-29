import test from 'node:test';
import assert from 'node:assert/strict';
import { getCatalogByGenre, getCatalogByProvider, getCatalogCollection, getCatalogItem, getCatalogPerson, getHomeCatalog } from '../addon/web-catalog.js';

const ENV = { TMDB_API_KEY: 'test-key' };

function tmdbMovie(id, extra = {}) {
  return {
    id,
    title: `Película ${id}`,
    vote_average: 7.4,
    release_date: '2026-12-25',
    poster_path: `/poster-${id}.jpg`,
    backdrop_path: `/backdrop-${id}.jpg`,
    overview: 'Sinopsis de prueba',
    ...extra
  };
}

function tmdbTv(id, extra = {}) {
  return {
    id,
    name: `Serie ${id}`,
    vote_average: 8.2,
    first_air_date: '2026-01-02',
    poster_path: `/poster-${id}.jpg`,
    backdrop_path: `/backdrop-${id}.jpg`,
    overview: 'Sinopsis de serie',
    ...extra
  };
}

function fakeFetcher() {
  return async rawUrl => {
    const url = new URL(String(rawUrl));
    if (url.pathname.endsWith('/movie/101')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          genres: [
            { id: 28, name: 'Acción' },
            { id: 878, name: 'Ciencia ficción' },
            { id: 18, name: 'Drama' },
            { id: 27, name: 'Terror' }
          ],
          images: { logos: [
            { iso_639_1: 'en', file_path: '/logo-en.jpg' },
            { iso_639_1: 'es', file_path: '/logo-es.jpg' }
          ] },
          watch_providers: {
            results: {
              ES: {
                flatrate: [
                  { provider_id: 8, provider_name: 'Netflix', logo_path: '/netflix.jpg' },
                  { provider_id: 119, provider_name: 'Prime Video', logo_path: '/prime.jpg' },
                  { provider_id: 8, provider_name: 'Netflix duplicado', logo_path: '/dup.jpg' }
                ]
              }
            }
          }
        })
      };
    }
    let results;
    if (url.pathname.endsWith('/trending/tv/day')) {
      results = Array.from({ length: 20 }, (_, i) => tmdbTv(600 + i, { media_type: 'tv' }));
    } else if (url.pathname.includes('/trending/')) {
      results = [
        tmdbMovie(101, { media_type: 'movie' }),
        tmdbTv(102, { media_type: 'tv' }),
        ...Array.from({ length: 18 }, (_, i) => tmdbMovie(200 + i, { media_type: 'movie' }))
      ];
    } else if (url.pathname.includes('/top_rated')) {
      results = Array.from({ length: 20 }, (_, i) => tmdbTv(300 + i));
    } else if (url.pathname.endsWith('/tv/popular') || url.pathname.endsWith('/tv/airing_today')) {
      results = Array.from({ length: 20 }, (_, i) => tmdbTv(500 + i, { media_type: 'tv' }));
    } else if (url.pathname.endsWith('/discover/tv')) {
      // Anime: animación en japonés.
      results = Array.from({ length: 20 }, (_, i) => tmdbTv(700 + i, { media_type: 'tv', name: `Anime ${700 + i}` }));
    } else {
      results = Array.from({ length: 20 }, (_, i) => tmdbMovie(400 + i));
    }
    return { ok: true, status: 200, json: async () => ({ results }) };
  };
}

test('getHomeCatalog normaliza TMDB: hero con las 5 primeras de tendencias y secciones de 20', async () => {
  const data = await getHomeCatalog({ fetcher: fakeFetcher(), env: ENV });

  assert.equal(data.hero.length, 5);
  assert.equal(data.hero[0].title, 'Película 101');
  assert.equal(data.hero[0].type, 'movie');
  assert.equal(data.hero[1].title, 'Serie 102');
  assert.equal(data.hero[1].type, 'tv');
  assert.equal(data.hero[1].date, '2026-01-02');
  assert.deepEqual(data.hero[0].providers, [
    { id: 8, name: 'Netflix', logoPath: '/netflix.jpg' },
    { id: 119, name: 'Prime Video', logoPath: '/prime.jpg' }
  ], 'hero: proveedores reales de watch_providers, sin duplicados');
  assert.deepEqual(data.hero[1].providers, [], 'sin ficha de proveedores: lista vacía sin romper el catálogo');
  assert.equal(data.hero[0].logoPath, '/logo-es.jpg', 'hero: logo del título en español primero');
  assert.deepEqual(data.hero[0].genres, ['Acción', 'Ciencia ficción', 'Drama'], 'hero: géneros en español, limitados a tres');
  assert.equal(data.hero[1].logoPath, null, 'sin logo en TMDB: null y el cliente usa el título de texto');
  assert.deepEqual(data.hero[1].genres, [], 'sin ficha de géneros: lista vacía sin romper el catálogo');

  assert.equal(data.sections.trending.length, 20);
  assert.equal(data.sections.popularMovies.length, 20);
  assert.equal(data.sections.topRatedTv.length, 20);
  assert.equal(data.sections.upcoming.length, 20);
  assert.equal(data.sections.topRatedTv[0].type, 'tv');
  assert.equal(data.sections.popularMovies[0].type, 'movie');
  assert.equal(data.sections.popularMovies[0].posterPath, '/poster-400.jpg');
  assert.match(data.sections.popularMovies[0].posterUrl, /openposterdb\.com\/[^/]+\/tmdb\/poster-default\/movie-400\.jpg/, 'póster principal desde OpenPosterDB');
  assert.equal(data.sections.popularMovies[0].backdropUrl, null, 'en listas el fondo no es OpenPosterDB: llega por backdropPath');
  assert.equal(data.sections.popularMovies[0].backdropSource, 'tmdb', 'fondo de listas desde TMDB');
  assert.match(data.sections.topRatedTv[0].posterUrl, /\/tmdb\/poster-default\/series-300\.jpg/, 'series: identidad TMDB en OpenPosterDB');
  assert.equal(data.sections.popularMovies[0].backdropPath, '/backdrop-400.jpg', 'ruta TMDB del fondo');
  assert.equal(data.sections.popularMovies[0].rating, 7.4);
  assert.equal(data.sections.popularMovies[0].year, 2026);

  // Series y anime: las páginas /tv y /anime usan listas propias de TMDb.
  assert.equal(data.sections.popularTv[0].type, 'tv');
  assert.equal(data.sections.trendingTv[0].type, 'tv');
  assert.equal(data.sections.airingNow[0].type, 'tv');
  assert.equal(data.sections.popularAnime[0].type, 'tv');
  assert.equal(data.sections.popularAnime[0].title, 'Anime 700');
  assert.equal(data.sections.popularTv.length, 20);
  assert.equal(data.sections.popularAnime.length, 20);
  assert.equal(data.sections.popularNetflix.length, 20, 'fila Popular en Netflix desde el discover por proveedor');
  assert.equal(data.sections.popularDisney.length, 20, 'fila Popular en Disney+ desde el discover por proveedor');
  assert.equal(data.sections.popularNetflix[0].type, 'movie');
  // Cartelera y aclamadas: dos secciones más del catálogo real.
  assert.equal(data.sections.nowPlaying.length, 20);
  assert.equal(data.sections.nowPlaying[0].type, 'movie');
  assert.equal(data.sections.topRatedMovies.length, 20);
  assert.equal(data.sections.topRatedMovies[0].type, 'movie');
});

test('la ficha de serie incluye los episodios reales de la temporada pedida', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.pathname.endsWith('/tv/1396/season/1')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          episodes: [
            { episode_number: 2, name: '', overview: '', still_path: null, air_date: '', runtime: 0, vote_average: 0 },
            { episode_number: 1, name: 'Pilot', overview: 'Un profesor se convierte en delincuente.', still_path: '/still-pilot.jpg', air_date: '2008-01-20', runtime: 58, vote_average: 8.37 }
          ]
        })
      };
    }
    return {
      ok: true, status: 200,
      json: async () => tmdbTv(1396, { external_ids: { imdb_id: 'tt0903747' } })
    };
  };
  const item = await getCatalogItem({ type: 'tv', id: 1396, season: 1, fetcher, env: ENV });
  assert.equal(item.seasonNumber, 1);
  assert.equal(item.episodes.length, 2);
  assert.equal(item.episodes[0].number, 1, 'ordenados por número de episodio');
  assert.equal(item.episodes[0].title, 'Pilot');
  assert.equal(item.episodes[0].stillPath, '/still-pilot.jpg');
  assert.equal(item.episodes[0].airDate, '2008-01-20');
  assert.equal(item.episodes[0].runtimeMinutes, 58);
  assert.equal(item.episodes[1].title, 'Episodio 2', 'sin título publicado se usa el número real');
  assert.equal(item.episodes[1].stillPath, null);
  assert.ok(calls.some(url => url.pathname.endsWith('/tv/1396/season/1')), 'consulta la temporada en TMDb');

  const sinTemporada = await getCatalogItem({ type: 'tv', id: 1396, fetcher, env: ENV });
  assert.equal(sinTemporada.episodes, undefined, 'sin season no se piden episodios');
});

test('la ficha pide el fondo a Cinemeta por IMDb y deja TMDB de respaldo; sin Cinemeta manda TMDB', async () => {
  const cinemetaStatus = { value: 200 };
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    if (url.hostname === 'v3-cinemeta.strem.io') {
      if (cinemetaStatus.value !== 200) return { ok: false, status: 503, json: async () => ({}) };
      return {
        ok: true, status: 200,
        json: async () => ({
          meta: {
            id: 'tt0133093', imdb_id: 'tt0133093', type: 'movie', name: 'The Matrix',
            background: 'https://images.metahub.space/background/medium/tt0133093/img'
          }
        })
      };
    }
    return {
      ok: true, status: 200,
      json: async () => tmdbMovie(603, { external_ids: { imdb_id: 'tt0133093' } })
    };
  };

  const conCinemeta = await getCatalogItem({ type: 'movie', id: 603, fetcher, env: ENV });
  assert.match(conCinemeta.posterUrl, /openposterdb\.com\/[^/]+\/tmdb\/poster-default\/movie-603\.jpg/, 'el póster de la ficha sigue siendo OpenPosterDB');
  assert.equal(conCinemeta.backdropUrl, 'https://images.metahub.space/background/medium/tt0133093/img', 'fondo principal desde Cinemeta');
  assert.equal(conCinemeta.backdropSource, 'cinemeta');
  assert.equal(conCinemeta.backdropFallbackUrl, 'https://image.tmdb.org/t/p/w1280/backdrop-603.jpg', 'TMDB w1280 de respaldo');

  cinemetaStatus.value = 503;
  const sinCinemeta = await getCatalogItem({ type: 'movie', id: 603, fetcher, env: ENV });
  assert.equal(sinCinemeta.backdropUrl, 'https://image.tmdb.org/t/p/w1280/backdrop-603.jpg', 'sin Cinemeta el fondo es TMDB');
  assert.equal(sinCinemeta.backdropSource, 'tmdb');
  assert.equal(sinCinemeta.backdropFallbackUrl, null);
});

test('el catálogo por plataforma consulta discover con watch_providers y cae a US si ES no devuelve', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    const results = url.searchParams.get('watch_region') === 'US'
      ? [tmdbMovie(693134)]
      : [];
    return { ok: true, status: 200, json: async () => ({ results }) };
  };
  const data = await getCatalogByProvider({ type: 'movie', providerId: 8, fetcher, env: ENV });
  assert.equal(data.type, 'movie');
  assert.equal(data.provider, 8);
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].title, 'Película 693134');
  assert.equal(calls.length, 2, 'primero ES y luego US');
  assert.equal(calls[0].pathname.endsWith('/discover/movie'), true);
  assert.equal(calls[0].searchParams.get('with_watch_providers'), '8');
  assert.equal(calls[0].searchParams.get('watch_region'), 'ES');
  assert.equal(calls[1].searchParams.get('watch_region'), 'US');

  await assert.rejects(
    () => getCatalogByProvider({ type: 'anime', providerId: 8, fetcher, env: ENV }),
    error => error.code === 'INVALID_CATALOG_ITEM' && error.status === 400
  );
  await assert.rejects(
    () => getCatalogByProvider({ type: 'movie', providerId: 8, fetcher, env: {} }),
    error => error.code === 'TMDB_NOT_CONFIGURED' && error.status === 503
  );
});

test('el catálogo por género consulta discover con with_genres', async () => {
  const calls = [];
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    return { ok: true, status: 200, json: async () => ({ results: [tmdbMovie(603)] }) };
  };
  const data = await getCatalogByGenre({ type: 'movie', genreId: 28, fetcher, env: ENV });
  assert.equal(data.type, 'movie');
  assert.equal(data.genre, 28);
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].id, 603);
  assert.equal(calls[0].pathname.endsWith('/discover/movie'), true);
  assert.equal(calls[0].searchParams.get('with_genres'), '28');

  await assert.rejects(
    () => getCatalogByGenre({ type: 'movie', genreId: 0, fetcher, env: ENV }),
    error => error.code === 'INVALID_CATALOG_ITEM' && error.status === 400
  );
});

test('la ficha de persona trae biografía y créditos reales ordenados por popularidad', async () => {
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    assert.equal(url.pathname.endsWith('/person/6384'), true);
    return {
      ok: true, status: 200,
      json: async () => ({
        id: 6384,
        name: 'Keanu Reeves',
        profile_path: '/keanu.jpg',
        biography: 'Actor canadiense.',
        birthday: '1964-09-02',
        place_of_birth: 'Beirut, Líbano',
        known_for_department: 'Acting',
        combined_credits: {
          cast: [
            { id: 245891, media_type: 'movie', title: 'John Wick 4', poster_path: '/jw4.jpg', release_date: '2023-03-22', character: 'John Wick', popularity: 40 },
            { id: 603, media_type: 'movie', title: 'The Matrix', poster_path: '/matrix.jpg', release_date: '1999-03-31', character: 'Neo', popularity: 90 },
            { id: 603, media_type: 'movie', title: 'The Matrix', poster_path: '/matrix.jpg', release_date: '1999-03-31', character: 'Neo (duplicate)', popularity: 10 },
            { id: 1396, media_type: 'tv', name: 'Serie derivada', first_air_date: '2020-01-01', poster_path: null, character: null, popularity: 5 }
          ]
        }
      })
    };
  };
  const person = await getCatalogPerson({ id: 6384, fetcher, env: ENV });
  assert.equal(person.name, 'Keanu Reeves');
  assert.equal(person.profilePath, '/keanu.jpg');
  assert.equal(person.birthday, '1964-09-02');
  assert.equal(person.knownForDepartment, 'Acting');
  assert.equal(person.credits.length, 3, 'sin duplicados por obra');
  assert.equal(person.credits[0].title, 'The Matrix', 'primero el crédito más popular');
  assert.equal(person.credits[0].character, 'Neo');
  assert.equal(person.credits[0].year, 1999);
  assert.equal(person.credits[2].type, 'tv');

  await assert.rejects(
    () => getCatalogPerson({ id: 'abc', fetcher, env: ENV }),
    error => error.code === 'INVALID_CATALOG_ITEM' && error.status === 400
  );
});

test('sin credencial TMDB en el servidor rechaza con TMDB_NOT_CONFIGURED', async () => {
  await assert.rejects(
    () => getHomeCatalog({ fetcher: fakeFetcher(), env: {} }),
    error => error.code === 'TMDB_NOT_CONFIGURED' && error.status === 503
  );
});

test('los géneros de TV y los idiomas se sirven en español, no como los manda TMDb', async () => {
  const fetcher = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      id: 224377,
      name: 'Harry Potter',
      first_air_date: '2026-12-25',
      overview: 'Sinopsis',
      genres: [{ id: 10765, name: 'Sci-Fi & Fantasy' }, { id: 10759, name: 'Action & Adventure' }],
      spoken_languages: [
        { iso_639_1: 'en', english_name: 'English', name: 'English' },
        { iso_639_1: 'es', english_name: 'Spanish', name: 'Spanish' }
      ]
    })
  });
  const item = await getCatalogItem({ type: 'tv', id: 224377, fetcher, env: ENV });
  assert.deepEqual(item.genres, ['Ciencia ficción y fantasía', 'Acción y aventura'], 'géneros de TV traducidos por id');
  assert.deepEqual(item.languages, ['Inglés', 'Español'], 'idiomas por ISO en español');
});

test('un género o idioma desconocido conserva el nombre de TMDb', async () => {
  const fetcher = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      id: 1,
      title: 'Rara',
      release_date: '2026-01-01',
      overview: 'Sinopsis',
      genres: [{ id: 999999, name: 'Género raro' }],
      spoken_languages: [{ iso_639_1: 'xx', english_name: 'Klingon', name: 'Klingon' }]
    })
  });
  const item = await getCatalogItem({ type: 'movie', id: 1, fetcher, env: ENV });
  assert.deepEqual(item.genres, ['Género raro']);
  assert.deepEqual(item.languages, ['Klingon']);
});

test('la ficha expone la saga de TMDb y sólo cuando existe', async () => {
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    if (url.pathname.includes('/movie/603')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          id: 603,
          title: 'The Matrix',
          release_date: '1999-03-31',
          poster_path: '/matrix.jpg',
          backdrop_path: '/matrix-back.jpg',
          vote_average: 8.2,
          overview: 'Neo descubre la verdad.',
          belongs_to_collection: {
            id: 2344,
            name: 'The Matrix: Colección',
            poster_path: '/saga.jpg',
            backdrop_path: '/saga-back.jpg'
          }
        })
      };
    }
    if (url.pathname.includes('/movie/604')) {
      return {
        ok: true, status: 200,
        json: async () => ({ id: 604, title: 'Suelta', release_date: '2000-01-01', poster_path: null, backdrop_path: null, vote_average: 5 })
      };
    }
    return { ok: false, status: 404, json: async () => ({ status_message: 'Not found' }) };
  };
  const conSaga = await getCatalogItem({ type: 'movie', id: 603, fetcher, env: ENV });
  assert.deepEqual(conSaga.collection, {
    id: 2344,
    name: 'The Matrix: Colección',
    posterPath: '/saga.jpg',
    backdropPath: '/saga-back.jpg'
  });
  const sinSaga = await getCatalogItem({ type: 'movie', id: 604, fetcher, env: ENV });
  assert.equal(sinSaga.collection, null, 'sin belongs_to_collection no hay saga');
});

test('la saga se pide aparte, en orden de estreno y sin inventar partes', async () => {
  const fetcher = async rawUrl => {
    const url = new URL(String(rawUrl));
    assert.match(url.pathname, /\/collection\/2344$/);
    return {
      ok: true, status: 200,
      json: async () => ({
        id: 2344,
        name: 'The Matrix: Colección',
        overview: 'Una trilogía sobre la simulación.',
        poster_path: '/saga.jpg',
        backdrop_path: '/saga-back.jpg',
        parts: [
          { id: 605, title: 'The Matrix Revolutions', release_date: '2003-11-05', vote_average: 6.7, poster_path: '/rev.jpg' },
          { id: 603, title: 'The Matrix', release_date: '1999-03-31', vote_average: 8.2, poster_path: '/matrix.jpg' },
          { id: 604, title: 'The Matrix Reloaded', release_date: '2003-05-15', vote_average: 7.2, poster_path: '/reloaded.jpg' },
          { id: 603, title: 'The Matrix', release_date: '1999-03-31', vote_average: 8.2, poster_path: '/matrix.jpg' },
          { id: null, title: 'Sin id', release_date: '2001-01-01' }
        ]
      })
    };
  };
  const collection = await getCatalogCollection({ id: 2344, fetcher, env: ENV });
  assert.equal(collection.name, 'The Matrix: Colección');
  assert.deepEqual(collection.parts.map(part => part.id), [603, 604, 605], 'orden de estreno y sin duplicados');
  assert.equal(collection.parts[0].year, 1999);
  assert.match(collection.parts[0].posterUrl, /openposterdb\.com\/[^/]+\/tmdb\/poster-default\/movie-603\.jpg/);
});

test('la saga valida el ID y exige credencial de TMDb', async () => {
  await assert.rejects(
    () => getCatalogCollection({ id: 'abc', fetcher: async () => ({ ok: true, status: 200, json: async () => ({}) }), env: ENV }),
    error => error.code === 'INVALID_CATALOG_ITEM' && error.status === 400
  );
  await assert.rejects(
    () => getCatalogCollection({ id: 2344, fetcher: async () => ({ ok: true, status: 200, json: async () => ({}) }), env: {} }),
    error => error.code === 'TMDB_NOT_CONFIGURED'
  );
  await assert.rejects(
    () => getCatalogCollection({
      id: 2344,
      fetcher: async () => ({ ok: false, status: 404, json: async () => ({ status_message: 'Not found' }) }),
      env: ENV
    }),
    error => error.code === 'CATALOG_ITEM_NOT_FOUND'
  );
});
