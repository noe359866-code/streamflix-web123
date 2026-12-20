# Puntuaciones locales, sin APIs

El configurador incluye un **Modo local · sin APIs** en la sección **04 · Puntuaciones**. Cuando `ratings.offline` está activo, la obtención de puntuaciones termina antes de crear cualquier consulta a Cinemeta, MDBList, TMDb, Wikidata, Rotten Tomatoes, Rating Aggregator u `RATINGS_INDEX_URL`. Esto sigue siendo así aunque un enlace antiguo contenga claves, `publicLookup: true` o `publicAggregator: true`; el configurador además fuerza ambos interruptores públicos a `false` al generar el token y desactiva el proveedor externo de pósters.

El modo local **no descarga ni deduce notas**. Muestra solamente los valores que aporta el usuario o el operador. Si un título no está en los datos locales, no aparece la tarjeta de puntuaciones; Magnetar no inventa un valor.

> La garantía de cero APIs se aplica a las puntuaciones y a los pósters/badges: el backend conserva el arte original y no genera URLs de OpenPosterDB, BetterPosters o RPDB en este modo. Los torrents, catálogos y enlaces HLS configurados independientemente pueden seguir consultando sus fuentes; las imágenes originales de Cinemeta también las carga el cliente. Los enlaces IMDb/TMDb de la tarjeta solo se abren si el usuario pulsa sobre ellos.

## Uso desde `/configure`

1. Abre **04 · Puntuaciones por plataforma**.
2. Activa **Modo local · sin APIs**.
3. Activa **Tarjeta en streams** y, opcionalmente, **Chips en ficha (meta)** y **Nota por episodio y mapa**.
4. Pega el JSON en **Datos locales** o pulsa **Importar archivo JSON**.
5. Copia e instala el enlace generado.

Los datos incrustados se guardan en el token base64url del enlace. **Base64url no cifra la información**: cualquier persona con el enlace puede decodificar esos datos. No uses este campo para secretos.

Para que el recurso `meta` funcione sin Cinemeta, la entrada debe incluir `name`. Sin `name`, las puntuaciones pueden seguir mostrándose en la tarjeta de streams, pero no se crea una ficha meta local. `description` y `certification` son opcionales.

## Formato

El editor acepta un array o un objeto con una propiedad `titles` que contenga el array. Este ejemplo es **solo de sintaxis y no representa datos reales de ningún título**:

```json
[
  {
    "id": "tt1234567",
    "type": "movie",
    "name": "Título de ejemplo",
    "description": "Descripción local opcional",
    "certification": "TP",
    "imdb": 8.4,
    "tomatoes": 91,
    "popcorn": 87,
    "metacritic": 75,
    "letterboxd": 4.2,
    "filmaffinity": 7.8
  },
  {
    "id": "tt7654321",
    "type": "series",
    "name": "Serie de ejemplo",
    "imdb": 8.9,
    "seasons": {
      "1": [
        { "e": 1, "r": 8.6, "v": 1200 },
        { "e": 2, "r": 9.1, "v": 1500, "source": "imdb" }
      ]
    }
  }
]
```

Sustituye los IDs y valores de ejemplo por datos reales. El ID debe ser el que utiliza Stremio en la petición:

- IMDb: `tt` seguido de 5 a 12 dígitos, por ejemplo `tt1234567`.
- TMDb: `tmdb:123`. En TMDb, `type` es obligatorio (`movie` o `series`) porque una película y una serie pueden compartir el mismo número.
- En una petición de episodio, el ID local es el de la serie, sin `:temporada:episodio`; por ejemplo, `tt7654321` cubre `tt7654321:1:2`.

### Plataformas y escalas

Los nombres de propiedad son los mismos que los de la tarjeta. Todos los valores deben ser mayores que `0` y no superar la escala indicada.

| Propiedad | Plataforma | Escala máxima |
| --- | --- | ---: |
| `imdb` | IMDb | 10 |
| `tomatoes` | Rotten Tomatoes — Tomatometer | 100 |
| `popcorn` | Popcornmeter | 100 |
| `metacritic` | Metacritic | 100 |
| `metacriticuser` | Metacritic User | 10 |
| `letterboxd` | Letterboxd | 5 |
| `trakt` | Trakt | 100 |
| `tmdb` | TMDb | 10 |
| `filmaffinity` | FilmAffinity | 10 |
| `rogerebert` | Roger Ebert | 4 |
| `mal` | MyAnimeList | 10 |
| `mdblist` | MDBList | 100 |

Solo se muestran las plataformas seleccionadas en **Plataformas a mostrar** que tengan un valor en la entrada.

### Episodios

`seasons` agrupa los episodios por temporada. La forma compacta recomendada es:

```json
"seasons": {
  "1": [
    { "e": 1, "r": 8.6, "v": 1200 },
    { "e": 2, "r": 9.1, "v": 1500 }
  ]
}
```

- `e`: número de episodio, entero positivo.
- `r`: nota mayor que `0` y como máximo `10`.
- `v`: votos, entero no negativo opcional.
- `source`: `imdb` (predeterminado) o `tmdb`.

También se aceptan los alias `episode`, `rating`, `value` y `votes`. Activa **Nota por episodio y mapa** para incluirlos en la tarjeta.

### Enlaces opcionales

`urls` permite asociar un enlace HTTPS de una plataforma a una nota. Solo se admiten los dominios oficiales ya permitidos por el motor de puntuaciones; no se aceptan URL con credenciales ni dominios arbitrarios.

```json
"urls": {
  "imdb": "https://www.imdb.com/title/tt1234567/",
  "tomatoes": "https://www.rottentomatoes.com/m/example"
}
```

Estos enlaces no se consultan para obtener las notas.

## Archivo grande en el servidor

Para superar el límite del enlace, el operador puede definir:

```sh
RATINGS_LOCAL_FILE=/ruta/segura/ratings.json
```

La ruta relativa se resuelve desde el directorio de trabajo del proceso. El archivo admite el mismo array anterior o:

```json
{
  "titles": [
    { "id": "tt1234567", "type": "movie", "name": "Ejemplo", "imdb": 8.4 }
  ]
}
```

Límites del archivo: 8 MiB y 10.000 títulos. Se valida todo el contenido; un archivo inválido se ignora en lugar de mostrar datos parciales. La caché local se renueva cuando cambia el tamaño o `mtime` del archivo; también puede reiniciarse el proceso.

Si existe una entrada para el mismo ID y tipo tanto en el enlace como en el archivo, **la entrada completa del enlace tiene prioridad**. Si el título no está en el enlace, se busca en el archivo.

Límites de los datos incrustados en el enlace: 24 títulos y 4 KB una vez normalizados. Para colecciones mayores, usa `RATINGS_LOCAL_FILE`.

En Beamup/Dokku, añade la variable en la configuración de la app y monta o despliega el JSON en una ruta persistente del contenedor. No guardes credenciales en este archivo.

## Compatibilidad y pruebas

Con `offline` ausente o `false`, el comportamiento en línea existente no cambia: Cinemeta, índice estático, TMDb, MDBList y búsqueda pública opcional siguen funcionando como antes. La nueva resolución automática es otro interruptor opt-in independiente (`publicAggregator`); no se activa por haber actualizado el addon. Véase [ratings-aggregator.md](ratings-aggregator.md).

```sh
node --test test/ratings-local.test.js test/ratings.test.js
```

Las pruebas comprueban, entre otros casos, que no se realiza ninguna llamada de red para obtener notas, que la ficha `meta` funciona sin Cinemeta, que los datos se restauran desde el enlace y que los valores fuera de escala bloquean la generación del enlace.
