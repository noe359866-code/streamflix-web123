# Música opcional

La portada `/` incluye `public/js/background-music.js` y `public/css/background-music.css`. Las páginas legales no cargan el reproductor. El control flotante permite activar, pausar y silenciar una pista servida desde el mismo origen.

## Reproducción explícitamente opcional

- Cada carga comienza **sin reproducir audio**. Hacer clic, tocar o pulsar una tecla en el buscador no inicia la música.
- Sólo el botón ▶ del control solicita reproducción. ⏸ la pausa; si el navegador rechaza `play()`, la interfaz vuelve al estado activable y la persona puede reintentarlo con el mismo control.
- El audio usa `preload="none"`: no se descarga hasta que se solicita. El volumen inicial es 30 %.
- La reproducción y la pausa **no se recuerdan entre cargas**. Sólo el estado de silencio se guarda en `localStorage`, bajo `torrent-pro-background-music`, con la forma `{ "muted": true }` o `{ "muted": false }`.
- El estado de silencio se lee al cargar, pero tampoco provoca reproducción. Borrar los datos del sitio elimina esa preferencia; bloquear `localStorage` no impide usar el buscador.
- Al ocultar la pestaña se pausa una pista que esté sonando; al volver sólo se reanuda si ya había sido activada en esa misma carga. Si ninguna fuente carga, el control se oculta.

## Fuentes y crédito

El navegador prueba en orden `/audio/toska.mp3`, `/audio/toska.ogg` y `/audio/background-demo.wav`. El repositorio incluye únicamente la demo instrumental generada; el crédito la identifica como **«Demo local»**. Si el operador añade una pista «Toska» con derechos para publicarla, el crédito muestra «Toska · Molchat Doma».

**Derechos:** las grabaciones comerciales tienen derechos de autor. Hay que contar con licencia web, permiso del artista o una licencia libre que permita ese uso. El repositorio no incluye la canción comercial.

## Demo generada

`scripts/generate-demo-audio.mjs` genera un loop instrumental de 8 s (4 compases a 120 BPM, bajo + pad + batería + arpegio) sin costuras. Para regenerarla:

```sh
node scripts/generate-demo-audio.mjs
```

## Despliegue y privacidad

- La CSP declara `media-src 'self'`; no permite audio de terceros.
- El servidor sirve `.mp3`, `.ogg` y `.wav` con su tipo MIME y admite rangos HTTP para el audio.
- No se envían preferencias ni identificadores del reproductor a Torrent Pro. La política pública está en `/cookies` y `/privacy`.
