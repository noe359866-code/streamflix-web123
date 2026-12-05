# StreamFlix

Web de streaming en español **sin anuncios** que indexa reproductores embebidos de terceros y permite cambiar de servidor sin salir del reproductor. No aloja ni distribuye archivos: solo construye y muestra iframes de proveedores externos a partir de los IDs de IMDb o TMDb. Los servidores se prueban uno a uno y se descartan los que muestran publicidad o bloquean el embed.

## Características

- Catálogo de películas y series sin clave de API (Cinemeta).
- Buscador combinado de películas y series.
- Fichas con sinopsis, reparto, géneros, tráiler y episodios por temporada.
- Reproductor con selector de servidores **sin anuncios**, recarga y apertura en pestaña nueva.
- Navegación de temporada/episodio con anterior y siguiente.
- Índice de servidores verificados y soporte de IDs IMDb y TMDb.
- Mi lista (favoritos) y configuración persistidas en `localStorage`.
- Servidores personalizados con plantillas `{imdb}`, `{s}` y `{e}`.
- Interfaz oscura responsive, sin dependencias ni build step.

## Servidores verificados (sin anuncios)

Solo se incluyen proveedores que pasaron la prueba del 23 de noviembre de 2026: **sin anuncios ni popups**, **iframe permitido** y **reproductor cargando**.

| Servidor | Idiomas | ID | Notas |
| --- | --- | --- | --- |
| **PlayLatinSRC** | Latino, Castellano, Subtitulado | IMDb | Selector de idioma y servidores (Dropload, Supervideo, Doodstream, Mixdrop). En series abre la lista de episodios |
| **EmbedWave** | Español, Latino, Subtitulado, VO | TMDb | API gratuita sin anuncios inyectados, multi-servidor con cambio en vivo |
| **BingeAPI** | Español, Latino, Subtitulado, VO | IMDb | +100.000 películas y +540.000 episodios, 12 servidores con conmutación automática |
| **VidCore** | Español, Subtitulado, VO | TMDb | Player 4K sin anuncios, subtítulos en 30+ idiomas y audio en español |

### Descartados en la prueba

- **UnLimPlay**: muestra prerroll ("Anuncio 1 de 1") a pesar de anunciar "sin publicidad".
- **Embed69, 2Embed, VidSrc (todos los dominios), Vidlink, Videasy, AutoEmbed, Embed.su**: anuncios, popups o popunders.
- **MultiEmbed Clean**: HTTP 500 en el momento de la prueba.
- **VidSrc.pm**: dominio caído (404).

Los dominios y la disponibilidad cambian con frecuencia; si un servidor deja de cargar, se puede probar otro desde el reproductor.

## Ejecutar

Requiere Node.js 22+.

```bash
npm start
# http://localhost:3000
```

También se puede servir la carpeta `public/` con cualquier servidor estático.

Variables de entorno: `PORT` (por defecto `3000`) y `HOST` (por defecto `0.0.0.0`).

## Estructura

```
public/
  index.html          Shell de la SPA
  css/styles.css      Diseño responsive
  js/api.js           Cliente Cinemeta + catálogo demo sin conexión
  js/providers.js     Índice de servidores y construcción de URLs
  js/store.js         Favoritos, preferencias y servidores personalizados
  js/ui.js            Utilidades de interfaz, toasts y modales
  js/app.js           Router (hash) y vistas
server.js             Servidor estático sin dependencias
```

## Agregar un servidor

Desde **Configuración → Servidores personalizados**:

- Nombre: `Mi servidor`
- URL películas: `https://ejemplo.com/embed/movie/{imdb}`
- URL series: `https://ejemplo.com/embed/tv/{imdb}/{s}/{e}`
- Idiomas: `Latino, Español, Subtitulado`

Las plantillas admiten `{imdb}`, `{s}` (temporada) y `{e}` (episodio). Embed69 usa episodios con dos dígitos; el reproductor los rellena automáticamente si el proveedor lo indica.

## Aviso legal

StreamFlix no aloja, sube ni distribuye contenido. Es un índice de reproductores embebidos de terceros y los enlaces se generan en el navegador del usuario. Verifica la legislación de tu país antes de reproducir contenido protegido por derechos de autor.

## Addon de torrents para Stremio

El mismo servidor ofrece un addon de streams independiente, sin modificar el catálogo web. Arranca con `npm start` y abre `/addon.html` para instalarlo, o añade la URL pública `https://TU-DOMINIO/manifest.json` en Stremio. Para usarlo desde otros dispositivos, despliega el servidor en una dirección HTTPS accesible; localhost solo sirve en el mismo dispositivo. El endpoint de streams es `/stream/movie/tt...json` o `/stream/series/tt...:temporada:episodio.json`.

Consulta Knaben y The Black Hole Bay en paralelo. Cinemeta aporta el nombre para buscar; se filtran por título y, para series, por episodio concreto. Se deduplican hashes y se omiten packs para evitar seleccionar un archivo incorrecto. El filtro puede excluir releases válidos y la disponibilidad o compatibilidad de las API externas puede cambiar; si una fuente falla, las demás siguen funcionando. Knaben documenta su API de búsqueda en `api.knaben.org/v1` (la URL proporcionada es la página de documentación). Ambas fuentes devolvieron resultados en la prueba de GitHub Actions; su disponibilidad puede cambiar.

Usa únicamente contenido cuya reproducción esté autorizada. Al usar torrents tu dirección IP puede ser visible para otros participantes. Ejecuta las pruebas con `npm test`.

### Desplegar en Render

El archivo `render.yaml` configura un servicio web gratuito de Node.js. El servidor usa el puerto `PORT` proporcionado por Render, escucha en `0.0.0.0` y dispone de una comprobación de salud en `/health`.

1. Sube esta rama a GitHub y asegúrate de que Render tenga acceso al repositorio.
2. En Render selecciona **New → Blueprint**, conecta el repositorio y selecciona la rama que contiene estos cambios. Render leerá `render.yaml`.
3. Crea el servicio y espera a que termine el despliegue. También puedes crear un **Web Service** manualmente con Node.js 22, build command `npm install` y start command `npm start`.
4. Abre `https://TU-SERVICIO.onrender.com/addon.html` y pulsa **Instalar en Stremio**. También puedes copiar `https://TU-SERVICIO.onrender.com/manifest.json` y añadirlo en Stremio.

No se necesitan claves de API. En el plan gratuito Render puede suspender el servicio por inactividad, por lo que la primera solicitud puede tardar. El despliegue no garantiza que las fuentes externas estén disponibles ni que acepten conexiones desde Render.

### Configuración del addon

Abre `/configure` (o `/addon.html`) para elegir fuentes, calidades, orden y máximo de resultados; después instala el enlace generado. La configuración viaja codificada en la URL, no es secreta ni necesita base de datos. En Stremio puedes volver a configurar el addon desde su opción de configuración; al cambiar ajustes instala el nuevo enlace y elimina la instalación anterior si aparece duplicada. Las calidades se infieren del nombre del release; «Otra o desconocida» incluye las que no se pueden identificar. Orden por calidad usa seeders como desempate. El filtro de episodios no incluye packs de temporada.

En la configuración también puedes filtrar por idioma: español latino, castellano, español sin especificar, inglés o desconocido. El idioma se infiere solo de etiquetas explícitas del nombre del torrent y no garantiza el audio real; los torrents sin etiqueta se clasifican como desconocidos. Para no perder posibles resultados en español, mantén activado «Idioma desconocido». Los enlaces de configuración anteriores siguen funcionando con todos los idiomas activados.

Los trackers válidos presentes en magnets se incluyen como fuentes de descubrimiento en Stremio; los hashes Base32 se convierten a hexadecimal. Se excluyen los releases con varios episodios reconocibles porque el addon no inspecciona el contenido del torrent ni determina `fileIdx`. Aun así, sin inspeccionar los archivos no es posible garantizar que Stremio elija el vídeo correcto: por defecto selecciona el archivo más grande. El emparejamiento por título y la detección de idioma son aproximados.

### Pruebas en GitHub Actions

El workflow `Pruebas del addon` ejecuta las pruebas unitarias, comprueba las rutas HTTP locales y consulta Cinemeta y las dos API reales desde el runner de GitHub. La comprobación en vivo falla si alguna fuente no responde o cambia de formato; la disponibilidad externa puede variar. Se puede iniciar manualmente desde **Actions → Pruebas del addon → Run workflow**.

YTS y SolidTorrents se retiraron tras la prueba en GitHub Actions: YTS respondió HTTP 403 y SolidTorrents no devolvió streams para los títulos probados. Los enlaces antiguos ignoran esas fuentes; si solo tenías seleccionadas fuentes retiradas, vuelve a configurar e instalar el addon.
