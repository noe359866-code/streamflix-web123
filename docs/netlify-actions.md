# Integración Git, Deploy Previews y verificación en Netlify

La publicación de esta web la realiza **Netlify**, no un push a Dokku. El repositorio ya tiene un proyecto de Deploy Previews llamado **`torrent-pro`**; la configuración versionada está en [`../netlify.toml`](../netlify.toml) y el build detallado en [deploy.md](deploy.md).

## Flujo de producción y previews

1. Netlify detecta un push a `main`, ejecuta `npm run build`, empaqueta `netlify/functions/server.js` y publica `dist/`.
2. En un PR, Netlify crea una Deploy Preview con el SHA de la cabeza del PR.
3. `.github/workflows/netlify-verify.yml` se ejecuta en ambos casos. No publica: espera a que la URL corresponda al SHA esperado y comprueba el contenido.
4. Si la identidad o el contenido no coinciden, el workflow falla y señala la URL y el SHA. No relanza el build.

La URL de producción predeterminada es `https://torrent-pro.netlify.app`. La de una preview se construye como `https://deploy-preview-<PR>--torrent-pro.netlify.app`. Para otro proyecto o dominio, define variables de Actions (no secretos):

| Variable | Uso |
| --- | --- |
| `NETLIFY_PROJECT` | Nombre del proyecto para construir URLs de preview; defecto `torrent-pro` |
| `NETLIFY_URL` | URL de producción o dominio personalizado; defecto `https://torrent-pro.netlify.app` |

También se puede abrir **Actions → Verificar despliegue en Netlify → Run workflow** e indicar `url` y `commit`. Sin esos inputs se usa `github.sha` y la URL de producción.

## Qué comprueba el workflow

El job instala sólo dependencias de producción y ejecuta:

```bash
node scripts/live-version.js "$WEB_URL"
node scripts/deploy-check.js --strict "$WEB_URL"
```

`EXPECTED_COMMIT` es el SHA de `main` o el `head.sha` del PR. La primera sonda repite durante un máximo de 15 minutos mientras Netlify construye. Exige coincidencia en:

- `/health` y, si falta el SHA allí, `/api/status`;
- `/deploy-revision.json`, que viene del artefacto estático;
- la meta `magnetar-deploy-revision` de la portada;
- `og:url`, `og:image` y `twitter:image` con el origen exacto de esa preview/producción, sin referencias al antiguo host Beamup.

Después el validador estricto revisa versión, estado, HTML/CSP, páginas legales, DMCA, autocompletado y 404 de las rutas addon/antiguas. Así se detecta tanto un deploy que no conmutó como una portada vieja servida junto a una Function nueva. No se da por válido un simple HTTP 200 ni una versión `0.0.11` igual.

Códigos de la sonda: **0** = todo coincide; **10** = responde pero no acredita la identidad/contenido; **20** = estado desconocido por URL o red. El workflow espera ante 10/20 durante la ventana de build y finalmente falla; nunca convierte 20 en una orden de despliegue.

## Configuración de Netlify necesaria

En el proyecto de Netlify comprueba:

- repositorio conectado a `noe359866-code/streamflix-web123`;
- rama de producción `main`;
- build `npm run build`, publish `dist`, functions `netlify/functions` (estos valores también están en `netlify.toml`);
- deploys automáticos de producción y Deploy Previews activados;
- variables privadas con alcance **Functions** cuando la plataforma ofrezca scopes.

No hace falta guardar `NETLIFY_AUTH_TOKEN` ni `NETLIFY_SITE_ID` en Actions para el flujo Git. Si decides publicar manualmente con CLI, autentícate en tu propia cuenta con `npx --yes netlify-cli@27.33.0 login` y usa `npx --yes netlify-cli@27.33.0 deploy --build --prod`; no compartas ese token ni lo escribas en el repositorio o en el chat.

## Migración desde Beamup

Los workflows `beamup-deploy.yml` y `beamup-retry.yml`, las claves SSH efímeras y el reintento cada 30 minutos se han retirado para esta web. `Procfile`, `CHECKS`, `app.json` y `beamup.json` ya no son parte del contrato de publicación. No restaures `/manifest.json` para satisfacer al linter de Beamup: la aplicación debe seguir siendo web-only.

Los adaptadores internos y la sonda de FanPelis pueden seguir consultando addons alojados en Beamup como **fuentes de datos**. Eso es independiente del alojamiento de Magnetar y no reactiva rutas públicas addon en Netlify.

## Resolución de problemas

| Síntoma | Qué revisar |
| --- | --- |
| La preview no aparece | Que el PR esté conectado al proyecto `torrent-pro` y que Netlify haya detectado `netlify.toml`; revisa el log de build |
| `live-version` devuelve 20 | URL incorrecta, red no disponible o respuesta que no se pudo leer; no reintentes deployments a ciegas |
| Devuelve 10 con la misma versión | Compara `revision` de Function, metadata estático y meta HTML; alguno sirve un SHA anterior o no publica identidad |
| `/health` es correcto pero `/` es viejo | Revisa caché/CDN y el deploy publicado; la comprobación de la meta HTML está hecha para detectar exactamente esto |
| `/manifest.json` o `/configure` responden 200 | Se está sirviendo una entrada incorrecta o una versión anterior; el check estricto debe fallar |
| Fallan pruebas durante `npm run build` | Netlify no publica ese artefacto; corrige el commit y vuelve a pushear |
| La Function no encuentra la versión o el SHA | Ejecuta `npm run netlify:prepare`; en Netlify el build debe generar `netlify/functions/generated/deploy-meta.js` antes del bundling |
| Errores de módulos nativos o `undici` | Revisa el bundling esbuild y la lista `external_node_modules`; no desactives la validación DNS |
| Producción sigue en un deploy anterior | Publica el deploy correcto desde Netlify y repite la verificación con su SHA; el workflow no hace rollback automático |

## Qué no demuestra este flujo

Las pruebas y el smoke son herméticos: verifican lógica con fixtures, no disponibilidad sostenida de proveedores externos. La verificación en vivo comprueba identidad, rutas y contenido, no que cada fuente de torrents responda ni que exista audio real en todos los releases. El filtro strict se basa en idioma detectado y en las verificaciones internas disponibles; no convierte un `unknown` en español. La publicación real sólo se considera verificada cuando el workflow de la revisión correspondiente termina verde y las URLs devuelven el contenido esperado.
