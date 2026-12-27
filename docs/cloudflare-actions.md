# Integración Git, Deploy Previews y verificación en Cloudflare Workers

La publicación de esta web la realiza **Cloudflare Workers**, no Netlify ni un push a Dokku. La configuración versionada está en [`../wrangler.toml`](../wrangler.toml) y el build detallado en [deploy.md](deploy.md).

## Flujo de producción y previews

1. Cloudflare detecta un push a `main`, ejecuta `npm run cf:build`, empaqueta `worker/index.js` y publica `dist/` como Workers Assets.
2. En un PR, Cloudflare crea un deploy preview con el SHA de la cabeza del PR.
3. `.github/workflows/cloudflare-verify.yml` se ejecuta en ambos casos. No publica: espera a que la URL corresponda al SHA esperado y comprueba el contenido.
4. Si la identidad o el contenido no coinciden, el workflow falla y señala la URL y el SHA. No relanza el build.

La URL de producción predeterminada es `https://www.torrent-pro.top`. La de una preview se construye como `https://deploy-preview-<PR>--<cuenta>.workers.dev`. Para otro proyecto, dominio propio o cuenta, define variables de Actions (no secretos):

| Variable | Uso |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Cuenta Cloudflare para construir URLs de preview; defecto `magnetar` |
| `CLOUDFLARE_WORKER_URL` | URL de producción o dominio personalizado; defecto `https://www.torrent-pro.top` |

También se puede abrir **Actions → Verificar despliegue en Cloudflare Workers → Run workflow** e indicar `url` y `commit`. Sin esos inputs se usa `github.sha` y la URL de producción.

## Qué comprueba el workflow

El job instala sólo dependencias de producción y ejecuta:

```bash
node scripts/live-version.js "$WEB_URL"
node scripts/deploy-check.js --strict "$WEB_URL"
```

`EXPECTED_COMMIT` es el SHA de `main` o el `head.sha` del PR. La primera sonda repite durante un máximo de 15 minutos mientras Cloudflare publica. Exige coincidencia en:

- `/health` y, si falta el SHA allí, `/api/status`;
- `/deploy-revision.json`, que viene del artefacto estático;
- la meta `magnetar-deploy-revision` de la portada;
- `og:url`, `og:image` y `twitter:image` con el origen exacto de esa preview/producción, sin referencias al antiguo host Beamup.

Después el validador estricto revisa versión, estado, HTML/CSP, páginas legales, DMCA, autocompletado y 404 de las rutas addon/antiguas. Así se detecta tanto un deploy que no conmutó como una portada vieja servida junto a un Worker nuevo. No se da por válido un simple HTTP 200 ni una versión `0.0.11` igual.

Códigos de la sonda: **0** = todo coincide; **10** = responde pero no acredita la identidad/contenido; **20** = estado desconocido por URL o red. El workflow espera ante 10/20 durante la ventana de deploy y finalmente falla; nunca convierte 20 en una orden de despliegue.

## Configuración de Cloudflare necesaria

En Cloudflare Workers & Pages comprueba:

- repositorio conectado a `noe359866-code/streamflix-web123`;
- rama de producción `main`;
- builder `worker` (configuración en `wrangler.toml`: entrada `worker/index.js`, assets `dist/`);
- deploys automáticos de producción y deploy previews activados.

No hace falta guardar `CLOUDFLARE_API_TOKEN` en Actions para el flujo Git. Si decides publicar manualmente con Wrangler, autentícate en tu propia cuenta con `npx --yes wrangler@4.177.0 login` y usa `npm run cf:deploy`; no compartas ese token ni lo escribas en el repositorio o en el chat.

## Migración desde Netlify y Beamup

`netlify.toml`, el adaptador `netlify/functions/server.js` (con `serverless-http`) y los workflows de despliegue/reintento de Beamup se han retirado para esta web: la entrada pública es `worker/index.js` (Cloudflare Workers) y `server.js` queda para desarrollo local. `Procfile`, `CHECKS`, `app.json` y `beamup.json` siguen fuera del contrato de publicación. No restaures `/manifest.json` para satisfacer al linter de Beamup: la aplicación debe seguir siendo web-only.

Los adaptadores internos y la sonda de FanPelis pueden seguir consultando addons alojados en Beamup como **fuentes de datos**. Eso es independiente del alojamiento de Torrent Pro y no reactiva rutas públicas addon en el Worker.

## Resolución de problemas

| Síntoma | Qué revisar |
| --- | --- |
| La preview no aparece | Que el PR esté conectado al proyecto y que Cloudflare haya detectado `wrangler.toml`; revisa el log de deploy |
| `live-version` devuelve 20 | URL incorrecta, red no disponible o respuesta que no se pudo leer; no reintentes deployments a ciegas |
| Devuelve 10 con la misma versión | Compara `revision` del Worker, metadata estático y meta HTML; alguno sirve un SHA anterior o no publica identidad |
| `/health` es correcto pero `/` es viejo | Revisa caché/CDN y el deploy publicado; la comprobación de la meta HTML está hecha para detectar exactamente esto |
| `/manifest.json` o `/configure` responden 200 | Se está sirviendo una entrada incorrecta o una versión anterior; el check estricto debe fallar |
| Fallan pruebas durante `npm run cf:build` | Cloudflare no publica ese artefacto; corrige el commit y vuelve a pushear |
| El Worker no encuentra la versión o el SHA | Ejecuta `npm run cf:build`; el build debe generar `worker/generated/deploy-meta.js` antes del bundling |
| Errores de módulos nativos o `undici` | El Worker no admite `node:net`/`node:tls`; `undici` se importa sólo en Node. La validación DNS de destinos se aplica en Node; en Cloudflare la plataforma bloquea IPs privadas |
| Producción sigue en un deploy anterior | Publica el deploy correcto desde Cloudflare y repite la verificación con su SHA; el workflow no hace rollback automático |

## Qué no demuestra este flujo

Las pruebas y el smoke son herméticos: verifican lógica con fixtures, no disponibilidad sostenida de proveedores externos. La verificación en vivo comprueba identidad, rutas y contenido, no que cada fuente de torrents responda ni que exista audio real en todos los releases. El filtro strict se basa en idioma detectado y en las verificaciones internas disponibles; no convierte un `unknown` en español. La publicación real sólo se considera verificada cuando el workflow de la revisión correspondiente termina verde y las URLs devuelven el contenido esperado.
