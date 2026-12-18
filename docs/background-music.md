# Música de fondo

La web reproduce una pista de fondo en todas las páginas (inicio, donaciones y configuración) mediante `public/js/background-music.js`, con un control flotante para pausar o silenciar.

## Añadir «Toska» de Molchat Doma

Coloca tu archivo de audio como `public/audio/toska.mp3` (también se acepta `toska.ogg`). El navegador usará esa pista en cuanto exista; mientras tanto suena una demo instrumental generada (`public/audio/background-demo.wav`) y el control lo indica con «Demo · sube toska.mp3». Con la pista real, el crédito muestra «Toska · Molchat Doma».

**Derechos:** las grabaciones comerciales tienen derechos de autor. Usa un archivo que tengas derecho a publicar (compra con licencia para web, permiso del artista o una pista con licencia libre). El repositorio no incluye la canción comercial.

## Comportamiento

- Volumen fijo al 30 %; el botón 🔊/🔇 silencia y lo recuerda entre páginas.
- El botón ▶/⏸ pausa la música y lo recuerda entre páginas (`localStorage`).
- El audio usa `preload="none"`: no se descarga ni reproduce automáticamente. La primera interacción (clic, toque o tecla) o el botón de reproducción carga la pista; si el navegador bloquea la reproducción, se reintenta con el siguiente gesto.
- El control permanece visible para permitir iniciar o reanudar la música, incluso con una pausa guardada. Si ninguna fuente de audio carga, se oculta.
- La música se pausa al ocultar la pestaña y se reanuda al volver.

## Demo generada

`scripts/generate-demo-audio.mjs` genera la demo: un loop instrumental de 8 s (4 compases a 120 BPM, bajo + pad + batería + arpegio) sin costuras. Para regenerarla:

```sh
node scripts/generate-demo-audio.mjs
```

## Despliegue

- El CSP permite `media-src 'self' https:` (en `server.js`).
- El servidor local sirve `.mp3`, `.ogg` y `.wav` con su tipo MIME.
