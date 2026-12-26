# Despliegue de la web en Beamup/Dokku

Beamup ejecuta `server.js` con el buildpack de Node. El proceso sirve `public/` y monta exclusivamente `addon/web-http.js`; no monta `addon/legacy-http.js` ni publica un addon de Stremio. Las dependencias de producción se instalan desde `package-lock.json`.

## Contrato del proyecto

| Pieza | Valor |
| --- | --- |
| Node.js | `.nvmrc` fija 22; `package.json` declara `>=18.17.0` |
| Instalación | `npm ci --omit=dev --ignore-scripts --no-audit --no-fund` |
| Arranque | `Procfile`: `web: node server.js` |
| Escucha | `HOST=0.0.0.0` y `PORT` inyectado; defecto local 3000 |
| Healthcheck | `GET /health`, con `"ok":true`, definido en `app.json` |
| Versión | `addon/web-version.js` lee `package.json`; no usa `addon/config.js` |
| Identidad del despliegue | Dokku inyecta `GIT_REV`; `/health` y `/api/status` exponen `commit` corto y `revision` completa |
| Entrada pública | `server.js` → `addon/web-http.js` |

No debe existir un `Dockerfile` en la raíz: Dokku lo preferiría al buildpack de Node. `undici` se mantiene en 6.x por compatibilidad con Node 18; `addon/compat.js` proporciona el transporte con DNS validado y los polyfills necesarios.

## Comprobación antes de desplegar

```bash
npm ci --include=dev --ignore-scripts --no-audit --no-fund
npm test
node scripts/http-smoke.js
node scripts/beamup-check.js --offline
```

El preflight offline importa el grafo público, comprueba versiones sincronizadas, `Procfile`, `PORT`/`HOST`, healthcheck, ausencia de assets del configurador y que `server.js` no monte el router histórico. El smoke levanta HTTP real con upstreams simulados y verifica también los 404 de las rutas retiradas.

No se ejecuta `stremio-addon-linter`: esta aplicación no tiene manifiesto que validar. Los módulos internos de catálogo, configuración y proveedores siguen teniendo sus propias pruebas, pero no forman parte del contrato público.

## Despliegue con CLI

```bash
npm install -g beamup-cli
beamup config
node scripts/beamup-check.js --offline
beamup deploy
beamup logs
```

`beamup.json` fija `projectName: "magnetar"`. La URL calculada tiene la forma `https://<hash>-magnetar.baby-beamup.club`; el hash son los primeros 12 caracteres hexadecimales de SHA-256 de `usuario\n` en minúsculas. No copies el hash de otra cuenta.

Después del despliegue:

```bash
node scripts/beamup-live-version.js https://TU-HOST
node scripts/beamup-check.js --strict https://TU-HOST
```

Para exigir también la identidad del commit (como hace Actions):

```bash
EXPECTED_COMMIT="$(git rev-parse HEAD)" node scripts/beamup-live-version.js https://TU-HOST
EXPECTED_COMMIT="$(git rev-parse HEAD)" node scripts/beamup-check.js --strict https://TU-HOST
```

La comprobación estricta exige:

- `/health` y `/api/status` con HTTP 200 y la versión del paquete; si se indica `EXPECTED_COMMIT`, también un SHA coincidente;
- `/` con el formulario `ts-form` y el aviso de filtro estricto;
- `/api/torrent-search/titles?q=M` con `titles[]`;
- HTTP 404 en `/manifest.json`, `/configure`, `/stream/movie/tt0133093.json`, `/catalog/movie/cm_top.json` y `/meta/movie/tt0133093.json`.

Un 200 en cualquiera de esas rutas retiradas indica que se está sirviendo una versión anterior o una entrada HTTP incorrecta.

## Despliegue desde GitHub Actions

`.github/workflows/beamup-deploy.yml` usa un único secreto, **`BEAMUP_GH_TOKEN`**, guardado en **Settings → Secrets and variables → Actions → Secrets**. No lo escribas en el repositorio ni en una variable de la app.

Token válido:

- clásico con scope `admin:public_key`; o
- fine-grained, con *Resource owner* = tu usuario y permiso de cuenta **Git SSH keys → Read and write**.

El flujo es:

1. instalar dependencias, importar `web-http.js`/`server.js`, ejecutar preflight, pruebas y smoke;
2. crear una clave SSH efímera y registrarla con `scripts/beamup-deploy.js register`;
3. autorizarla en Beamup mediante `scripts/beamup-sync-keys.js` y `sync-github-keys`;
4. hacer `git push --force beamup HEAD:master`;
5. esperar hasta cinco minutos a que `/health` informe de `WEB_VERSION` y del `EXPECTED_COMMIT`;
6. ejecutar `node scripts/beamup-check.js --strict "$WEB_URL"` con el mismo SHA esperado;
7. revocar la clave en un paso `if: always()`.

El workflow pasa la URL como **`WEB_URL`**, no `ADDON_URL`, y publica en el resumen la portada `/`, no `/configure`.

Variables opcionales del workflow: `BEAMUP_URL`, `BEAMUP_GITHUB_USER`, `BEAMUP_PROJECT` y `BEAMUP_PUBLIC_HOST`. `BEAMUP_AUTO_RETRY=0` desactiva el reintento automático.

`.github/workflows/beamup-retry.yml` compara `/health` —y `/api/status` como respaldo— con la versión y el SHA de `main`, y relanza un despliegue que no coincide o no acredita el commit, con un máximo de cuatro intentos fallidos/en curso por hora. Si no puede leer el estado por red o una respuesta inválida, no despliega a ciegas. `scripts/beamup-live-version.js` devuelve 0 si coincide, 10 si no acredita la identidad esperada y 20 si desconoce el estado.

Guía de configuración y resolución de problemas: [beamup-actions.md](beamup-actions.md).

## Proxy, caché y cabeceras

- HTML se sirve con `Cache-Control: no-cache`; assets estáticos con `public, max-age=300`, ETag y compresión gzip negociada cuando corresponde.
- `/health` y `/api/status` usan `no-store` y `X-Accel-Expires: 0`.
- Las búsquedas limpias con resultados usan `s-maxage=900`; las vacías limpias `s-maxage=60`; las sugerencias `s-maxage=300`.
- Una búsqueda degradada, un error o una ruta retirada usan `no-store`. Las entradas strict de caché están separadas de las internas.
- Las respuestas JSON que pasan por `sendJsonPayload` conservan `Vary: Accept-Encoding` cuando hay variantes comprimidas.
- La plantilla de Beamup puede declarar un fallback de caché de dos horas, pero `Cache-Control`, `X-Accel-Expires`, `Set-Cookie` y `Vary` pueden modificar ese comportamiento. No se afirma aquí la configuración efectiva de nginx sin inspeccionarla en la instancia.

`server.js` fija `keepAliveTimeout=65 s` y `headersTimeout=66 s`. HSTS sólo se añade en producción cuando la petición ya llegó por HTTPS (socket cifrado o `X-Forwarded-Proto: https`).

## IP del cliente y variables

El limitador usa el socket y sólo confía en cabeceras de proxy según `TRUSTED_PROXY_CIDRS`, la detección automática de Beamup o `CLIENT_IP_HEADER`. IPv6 se agrupa por `/64`. Si todo el tráfico parece venir del proxy, revisa esas variables antes de culpar al limitador.

`PUBLIC_ORIGIN` puede fijar un origen HTTPS público cuando el proxy no expone un host utilizable. No es necesario para servir la portada ni para la versión.

Las variables de proveedores, TMDb, Redis, caché, presupuesto, métricas y auditoría se documentan en [operations.md](operations.md) y en `app.json`. Las credenciales son privadas del servidor: no se aceptan por query ni se devuelven al navegador. La configuración interna de HLS/debrid/ratings se conserva para consumidores internos, pero no crea rutas públicas.
