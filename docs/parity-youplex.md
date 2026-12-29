# Paridad visual con `youplex.cc`

Documento de trabajo para igualar la experiencia de `https://youplex.cc/` sin copiar su
marca ni su código de reproducción. Se apoya en la lectura de su repositorio público
(`steveyout/youplex`) y de sus páginas servidas.

## 1. Fuente y licencia

| Dato | Valor |
| --- | --- |
| Repositorio | `steveyout/youplex` (público) |
| Stack | Next.js 15 (App Router) + Material UI v6 + Emotion + Yarn + PM2 |
| Plantilla base | Minimal UI (`theme/`, `components/`, `sections/`) |
| Homepage del repo | `https://www.youplex.site/` |
| Licencia declarada | README: «Distributed under the MIT License» |
| Archivo `LICENSE` | **No existe** (la API responde `Not Found`) |
| Marca | No cubierta por MIT: nombre, logo, dominio, Telegram, Discord |

Consecuencias prácticas:

- Un README que declara MIT es una autorización expresa del autor, pero al no haber
  archivo `LICENSE` conviene pedirle que lo añada antes de reutilizar código. Mientras
  tanto, si se reutiliza, hay que **conservar el aviso de copyright y el texto MIT** en
  un tercio aparte (`THIRD-PARTY-NOTICES`), nunca en el CSS.
- Su **marca no se copia**: nombre, logotipo, favicon, dominio y enlaces de comunidad son
  suyos y quedan fuera de cualquier licencia de código.
- Su **reproductor multiproveedor** (VidLink Pro, VidSrc VIP, RiveStream, VidNest) no
  entra en este proyecto: Torrent Pro no incrusta reproducción ni aloja vídeo. La paridad
  se hace sobre catálogo, fichas, tabla de torrents y navegación.

## 2. Lo que ya coincide

| Su web | Nuestra implementación |
| --- | --- |
| Tipografía **Inter** (`defaultFont = 'Inter'`) | `--font: "Inter"` con `inter.woff2` variable autoalojado |
| Rojo de marca `#FF3030` en su preset | Crimson `#ff2442` (dentro del mismo rango) |
| Fondo `#050505`, papel `#0A0A0A` | `--bg #08090c`, `--panel #0f1217` (tinta cálida propia) |
| Hero con carrusel de destacados, nota, tipo, sinopsis | `#hero-track` con diapositivas, puntos, flechas y avance automático |
| Filas editoriales con recuento | `#catalog-rows` con `.row-count` real por fila |
| Tarjetas retrato con nota, año, tipo y mes de estreno | `buildCard()` con `card-badge--ok/warn/bad` (mismo criterio 7/5) |
| Tarjetas anchas con CTA visible | `.card--wide` + `.card-cta` visible en reposo |
| Etiqueta de sección sobre las filas | `.home-kicker` («TMDb · CATÁLOGO EN DIRECTO») |
| Ficha con póster, nota, estado, duración, reparto | `ts-work-*`, `ts-cast-list`, chip de estado |
| Tabla de torrents con filtros y paginación | `ts-table`, chips de calidad/idioma/seeders, `ts-page-size`, `ts-pager-range` |
| Releases recomendados | `ts-recommended-list` |
| FAQ en acordeón | `details.faq-item` en `/faqs` |

## 3. Diferencias que quedan

1. **Geometría**: ellos usan MUI (`shape.borderRadius: 8`, `Card`, `Stack`, `Grid`); nosotros
   hojas propias con radios y densidades crimson. Igualar esto es trabajo por componente,
   no un cambio de token.
2. **Composición**: sus secciones son componentes React con estados propios; las nuestras
   son HTML servido + JS sin bundler. Cualquier paridad se reescribe, no se importa.
3. **Paleta neutra**: su negro frío (`#050505`/`#0A0A0A`) frente a nuestra tinta cálida.
   Cambiarla afecta a los contrastes ya verificados y a los tests de diseño.

## 4. Cómo seguimos

- [x] Orden editorial de filas y «Ver todo» real por fila
- [x] CTA visible en tarjetas anchas y «Ver todo» como píldora
- [x] Estado de estreno y duración legible en la ficha
- [x] Filas de cartelera: **En cines ahora**, **Series al día** (último episodio `T2 E3` y su fecha) y **Aclamadas**
- [ ] Densidad de rejilla en `/movies`, `/tv` y `/anime` frente a sus filas de 20
- [ ] Cabecera interior de catálogo (título, recuento y orden) al estilo de su `post-details-toolbar`
- [ ] Estado vacío y esqueletos con su ritmo de carga
