# Música de fondo

La web reproduce una pista de fondo en todas las páginas (inicio, donaciones y configuración) mediante `public/js/background-music.js`, con un control flotante para pausar o silenciar.

## Añadir «Toska» de Molchat Doma

Coloca tu archivo de audio como `public/audio/toska.mp3` (también se acepta `toska.ogg`). El navegador usará esa pista en cuanto exista; mientras tanto suena una demo instrumental generada (`public/audio/background-demo.wav`) y el control lo indica con «Demo · sube toska.mp3». Con la pista real, el crédito muestra «Toska · Molchat Doma».

**Derechos:** las grabaciones comerciales tienen derechos de autor. Usa un archivo que tengas derecho a publicar (compra con licencia para web, permiso del artista o una pista con licencia libre). El repositorio no incluye la canción comercial.

## Comportamiento

- Volumen fijo al 30 %; el botón 🔊/🔇 silencia y lo recuerda entre páginas.
- El botón ▶/⏸ pausa la música y lo recuerda entre páginas (`localStorage`).
- Si el navegador bloquea la reproducción automática, la música arranca con el primer gesto (clic, toque o tecla), salvo que la hayas pausado antes.
- El control solo aparece si hay un archivo de audio disponible; si no, se oculta solo.
- La música se pausa al ocultar la pestaña y se reanuda al volver.

## Demo generada

`scripts/generate-demo-audio.mjs` genera la demo: un loop instrumental de 8 s (4 compases a 120 BPM, bajo + pad + batería + arpegio) sin costuras. Para regenerarla:

```sh
node scripts/generate-demo-audio.mjs
```

## Despliegue

- El CSP permite `media-src 'self' https:` (en `server.js` y `vercel.json`).
- El servidor local sirve `.mp3`, `.ogg` y `.wav` con su tipo MIME.
- Vercel cachea `/audio/*` durante 5 minutos.
