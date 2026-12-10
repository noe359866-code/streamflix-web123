# Qué cuestan los 50 USD, cuánto duran y qué no somos

Este documento responde a una pregunta concreta: **si alguien pide una película
o un episodio desde Stremio, ¿cuánto cuesta, cuántos meses alcanzan 50 USD y
qué recibe a cambio del dinero?** Está escrito para que se pueda comprobar: las
cifras de tráfico y CPU salen de medir el código de este repositorio, no de una
estimación de folleto.

## 1. Qué pasa exactamente cuando pides un contenido

El addon `Torrent Pro` expone la ruta de Stremio `/stream/movie/<imdb>.json` (o
`/stream/series/<imdb>:<temporada>:<episodio>.json`). Al abrirla, el servidor:

1. **Consulta los metadatos** en Cinemeta (nombre, año, IMDb) para saber cómo
   buscar en cada fuente.
2. **Traduce títulos** cuando hace falta (AKAs de IMDb) para que las fuentes en
   español encuentren la película con su título local.
3. **Consulta en paralelo un conjunto de fuentes públicas** (torrents, anime,
   fuentes en español y un Torznab opcional), cada una con su ritmo máximo y
   su *cooldown* si falla.
4. **Descarga las fichas** que hagan falta para ordenar por idioma y
   calidad —incluidos los `.torrent` cuando la fuente solo da un enlace— y
   elige los torrents que coinciden.
5. **Devuelve la lista de streams** a tu cliente Stremio. El vídeo **no pasa por
   nuestro servidor**: se reproduce entre pares con BitTorrent, igual que un
   magnet cualquiera.

Nada de eso se guarda sobre ti: no hay cuentas, no se registra qué buscas y no
se guarda la IP (ver [privacidad](#8-privacidad-lo-que-no-hacemos-y-lo-que-no-podemos-prometer)).

### Lo que se midió (con los fixtures del repositorio)

Una petición de stream en **frío**:

| Métrica | Película | Serie (episodio) |
| --- | --- | --- |
| Peticiones salientes a fuentes | ~60 | ~58 |
| Bytes descargados de fuentes | ~506 KB | ~166 KB |
| Respuesta al cliente | ~10 KB | ~1.3 KB |
| CPU del proceso | ~50 ms | ~50 ms |

Y en **caliente** (mismo título repetido dentro de la misma instancia):

- El *coalescing* funciona: **100 peticiones simultáneas del mismo título
  tardaron lo mismo que una** (2.5 s en total, ~25 ms por petición). La primera
  búsqueda hace el trabajo; las demás esperan el mismo resultado.
- Pero cuando **alguna** fuente falla (lo normal en la vida real), la respuesta
  sale con `Cache-Control: no-store` **a propósito**: un fallo parcial no debe
  quedarse cacheado 15 minutos. En la práctica esto significa que **una parte
  importante del tráfico real no se sirve desde caché** y vuelve a consultar
  fuentes. Medido con los fixtures: la segunda petición idéntica aún hizo ~23
  peticiones salientes (4 KB) porque los fixtures simulan fuentes caídas.
- Con todas las fuentes respondiendo bien, la segunda petición idéntica sale de
  la caché en memoria (15 min para listas con resultados, 1 min para vacías) y
  **no consulta nada**.

Si el CDN del host puede cachear la respuesta (Vercel, Netlify, Beamup), una misma
combinación título+configuración se sirve desde el borde hasta 15 minutos, y
eso no gasta invocación. Si el host no tiene CDN (Render, Railway, Koyeb, Fly),
**cada petición entra al proceso**.

## 2. Las cuentas: qué cuesta una petición según dónde viva

Worst case honesto: **tráfico de salida 170 MB por 1.000 peticiones** en frío
(~170 KB de media entre películas y series) y **50 ms de CPU por petición**.
Los planes gratuitos no cobran dinero, cobran cuota; esto es lo que da de sí
cada una con esas cifras:

| Host | Límite gratuito que se agota primero | Peticiones que aguanta antes de agotarse |
| --- | --- | --- |
| **Vercel Hobby** | 4 h de CPU activa/mes | ~**280.000** peticiones/mes por CPU (o 1 M por invocaciones) |
| **Vercel Hobby** | 360 GB-h de memoria provisionada | ~**648.000** a 1 GB (1.024 MB) × ~2 s de reloj; ~**162.000** a 1 GB × ~8 s; ~**81.000** a 2 GB × ~8 s |
| **Render free** | 750 h-instancia/mes (~31 días) | **Ilimitadas** mientras la instancia esté despierta; se suspende el mes si se consumen |
| **Netlify free** | 125.000 invocaciones/mes | ~**125.000** peticiones/mes (10 s por función; presupuesto propio de 9.000 ms salvo `REQUEST_BUDGET_MS`) |
| **Koyeb / Fly free** | se duermen por inactividad | sin cuota de peticiones; la instancia se apaga sola |
| **Beamup** | 1,2 CPU / 1 GB por app y 20 apps por cuenta | sin cuota de peticiones ni suspensión; el nginx cachea 2 h en el borde y el despliegue desde GitHub Actions no cuesta nada |
| **Upstash free** | 500.000 comandos/mes | ~**500.000** lecturas de la meta de Ko-fi, no depende de las peticiones |

En Vercel **qué cuota se agota primero depende de la espera de reloj**, no solo
de la CPU. La aritmética: 4 h de CPU son 14.400 s → `14.400 / 0,05 ≈ 288.000`
búsquedas (~280.000 redondeando a la baja). Y 360 GB-h son `360 × 3.600 =
1.296.000 GB-s`: con 1 GB (1.024 MB = 1 GiB), el cruce entre ambas cuotas está en
`1.296.000 / 288.000 = 4,5 s` de reloj por búsqueda. Por debajo de ~4,5 s se
agota antes la CPU; por encima (índices lentos o fichas `.torrent` pesadas), la
memoria provisionada: a ~8 s y 1 GB quedan ~162.000 búsquedas/mes, y si la
función tiene 2 GB asignados, ~81.000. Reducir la memoria de 1.024 MB a 512 MB
duplica el tope por memoria; es aritmética del límite publicado, no una medición
de Vercel. Además, Vercel puede considerar los *scrapers* uso no permitido en su
plan gratuito, límite contractual que ninguna cuenta de cuotas elimina.
Si quieres que los 50 USD duren, Vercel es el peor sitio para un addon que abre
decenas de descargas en paralelo; Render/Koyeb/Fly son más baratos pero se
duermen, y Beamup no tiene cuota de peticiones pero es un servicio de Stremio
pensado para addons, sin compromiso de disponibilidad.

## 3. Cuántos meses alcanzan 50 USD

Depende de **cuánto tráfico y qué host**, no de cuántas donaciones lleguen. Con
precios de diciembre de 2026 (redondeados, sin impuestos):

### Opción A — VPS propio (lo que dice la meta)

| Proveedor | Precio | 50 USD alcanzan |
| --- | --- | --- |
| Hetzner CX22 (2 vCPU, 4 GB) | ~4,60 USD/mes | **~10 meses** |
| Netcup / Contabo básico | 4–6 USD/mes | **~8–12 meses** |
| VPS 1 vCPU / 1 GB (mínimo viable) | ~3,50 USD/mes | **~14 meses** |
| Hetzner CX32 (4 vCPU, 8 GB) | ~6,80 USD/mes | **~7 meses** |

Un VPS de 50 USD al año: **12 meses**. La meta está pensada para eso, y 50 USD
no llegan a **4 años** ni aunque el servidor sea muy barato.

### Opción B — seguir en planes gratuitos (0 USD de alojamiento)

Los 50 USD **no se gastan en alojamiento**: se gastarían solo en extras
opcionales (dominio ~10–15 USD/año, Upstash de pago si se supera la cuota
gratuita, alertas). Duración: **indefinida mientras el plan gratuito no se
agote**. Lo que se agota no es el dinero, es la cuota (tabla anterior).

### Opción C — planes de pago en la nube (peor relación)

- **Vercel Pro**: 20 USD/mes → 50 USD duran **2 meses y medio**.
- **Plan gratuito superado** (si el host lo permite): a 0,128 USD/h de CPU,
  50 USD son ~**390 h de CPU**, que a 50 ms/petición son ~**28 millones** de
  búsquedas. El dinero rinde mucho en CPU; lo que duele es la cuota mensual
  mínima, no el consumo.

### La cifra que nadie debe esconder

Si el tráfico crece lo suficiente, **ningún plan gratuito alcanza** y **50 USD
tampoco son un presupuesto anual**: un VPS de 5 USD/mes son 60 USD/año. Es
decir, la meta cubre **el primer año con holgura o dos años justos**, y el
proyecto necesita o más donaciones o menos funciones. Eso se dice, no se
maquilla.

## 4. Qué NO hacemos con ese dinero (honestidad)

- **No pagamos por contenido.** No compramos películas, no tenemos licencias,
  no pagamos a ninguna plataforma. Los 50 USD son para **infraestructura**.
- **No hay sueldos.** Nadie cobra por esto; es un proyecto de una persona con
  ayuda de la comunidad.
- **No hay reembolsos automáticos ni suscripciones.** Ko-fi hace el cobro;
  nosotros no pedimos datos de pago ni los vemos completos.
- **No prometemos disponibilidad.** Un plan gratuito puede dormirse, caerse o
  cambiar sus condiciones mañana. Si el dinero no llega, el servicio sigue
  funcionando en la medida de lo posible en planes gratuitos, con sus límites.
- **No somos un servicio de streaming.** Somos un buscador de enlaces
  BitTorrent y un catálogo. El vídeo se sirve entre pares; nosotros no
  alojamos ni retransmitimos vídeo.

## 5. Qué sí financia el proyecto

- Alojamiento (VPS o nube) y dominio.
- Upstash si el límite gratuito de comandos se queda corto.
- Tiempo de desarrollo de mejoras (mantener fuentes, arreglar extracciones,
  traducir).
- Nada más. Si sobra, se queda como reserva para el mes siguiente y se dice
  en el historial de abajo.

## 6. Cuándo se actualiza esta página y cómo verificarla

- El progreso de la meta se calcula con los pagos que Ko-fi notifica al
  webhook; **no es el saldo oficial de Ko-fi** y puede diferir por reembolsos,
  eventos perdidos o ajustes (ver [docs/kofi-goal.md](kofi-goal.md)).
- Se puede comprobar en `/api/kofi/goal` (JSON con `amountCents`,
  `targetCents`, `estimated`).
- Las cifras de tráfico y CPU son de este repositorio y se pueden repetir con
  los fixtures (sección siguiente). No son una promesa de rendimiento en
  producción: el tráfico real depende de cuántas fuentes respondan.

## 7. Reproducir las mediciones

```bash
# Bytes de la RESPUESTA al cliente (no el tráfico saliente a fuentes):
node --import ./scripts/mock-upstreams.mjs server.js &
curl -s http://127.0.0.1:3000/stream/movie/tt7654321.json | wc -c

# Llamadas salientes y bytes descargados de fuentes: envolver el transporte en
# un contador de peticiones y bytes de cuerpo (como hace scripts/providers-live-audit.js
# para peticiones y códigos HTTP) sobre los mismos fixtures locales.

# Presupuesto de tiempo y adaptadores por host (no mide CPU por petición):
node --test test/deploy-hosts.test.js
```

Los números de esta página salen de ejecutar el servidor con
`scripts/mock-upstreams.mjs` y contar las llamadas al transporte. Si cambian
las fuentes, cambian los números: vuelve a medir antes de fiarte de la tabla.

## 8. Privacidad: lo que no hacemos y lo que no podemos prometer

- **No** hay cuentas, perfiles ni historial en el servidor. El configurador y la
  música de fondo guardan preferencias en `localStorage` de tu navegador.
- El límite de peticiones usa la IP **hasheada** cuando está configurada la
  salt de auditoría; los rechazos se auditan sin IP en claro ni tokens.
- La búsqueda **sí** sale desde nuestro servidor: las fuentes ven la IP del
  servidor, no la tuya, al consultar sus fichas.
- Al reproducir un torrent, **otros pares y trackers sí ven tu IP**. Eso no lo
  controlamos y es inherente al P2P. Si configuras debrid, el servicio ve la IP
  del servidor y registra en tu cuenta los magnets añadidos o resueltos.
- El addon no puede garantizar que una fuente no registre la consulta: solo
  puede evitar registrar la tuya.

## 9. Política de uso y límites legales (sinceridad)

- El addon consulta **sitios de terceros**. Cada uno tiene sus términos y
  algunos prohíben el acceso automatizado. **No podemos garantizar que usar
  una fuente sea legal en tu país**: eres responsable de lo que descargas y
  compartes.
- Algunos hosts (por ejemplo Vercel) clasifican los *scrapers* como uso no
  permitido en sus planes. Por eso este repositorio incluye configuraciones
  para hosts que lo permiten, y **no** prometemos que Vercel vaya a tolerar el
  tráfico real.
- Si una autoridad o un titular de derechos pide retirar contenido o una
  fuente, se retira: la lista de fuentes es configurable y se puede apagar sin
  tocar el código.
- El proyecto no vende datos de usuarios, no muestra anuncios ni recibe dinero
  de terceros por posicionar fuentes.

## 10. Resumen en una tabla

| Pregunta | Respuesta corta |
| --- | --- |
| ¿Cuánto cuesta una petición? | ~170 KB de tráfico y ~50 ms de CPU (medido con fixtures) |
| ¿Cuántos meses duran 50 USD en un VPS de 5 USD? | **~10 meses**; 12 si es de 4,16 USD/mes |
| ¿Cuántos si seguimos en planes gratuitos? | **Indefinido** hasta agotar la cuota de peticiones/CPU de cada host |
| ¿Cuántas peticiones aguanta el plan gratuito de Vercel? | ~280.000/mes por CPU y ~81.000/mes por memoria a 1.024 MB (512 MB lo duplica); se agota antes la memoria |
| ¿Cuántas aguanta Netlify? | ~125.000/mes |
| ¿Cuántas Render? | Sin límite de peticiones; 750 h/mes de instancia |
| ¿Y Beamup? | Sin cuota de peticiones ni suspensión; 1,2 CPU/1 GB por app y caché de 2 h en el borde |
| ¿Pagan contenido o licencias? | **No** |
| ¿Hay sueldos? | **No** |
| ¿Prometemos disponibilidad? | **No** |
| ¿Es legal en todos los países? | **No se puede garantizar**; depende de la fuente y del país |
| ¿Qué pasa si se acaba el dinero? | Se sigue con planes gratuitos y menos funciones, y se avisa aquí |
