# Integración Git, Deploy Previews y verificación en Cloudflare Workers

La publicación de esta web la realiza **Cloudflare Workers**, no Netlify ni un push a Dokku. La configuración versionada está en [`../wrangler.toml`](../wrangler.toml) y el build detallado en [deploy.md](deploy.md).

## Flujo de producción y previews

1. Cloudflare detecta un push a `main` y ejecuta, en este orden, el Build command del dashboard (vacío recomendado; es un ajuste del dashboard, no el `[build]` de `wrangler.toml`) y el Deploy command `npx wrangler deploy` con el Wrangler fijado en `devDependencies`. Ese deploy dispara el paso `[build]` de `wrangler.toml` (`npm run cf:build`), que genera `dist/` y `worker/generated/`, empaqueta `worker/index.js` y publica `dist/` como Workers Assets.
2. En un PR, Cloudflare puede crear una preview (Worker Previews, comando `npx wrangler preview`; requiere Wrangler ≥4.135, la versión fijada lo cumple) y publica su URL real en un comentario del PR. Esa URL no sigue un patrón derivable de forma fiable.
3. `.github/workflows/cloudflare-verify.yml` no publica: en PRs comprueba que el artefacto se construye y que `wrangler deploy --dry-run` pasa (sin esperar ninguna URL inventada); en `main` espera a que producción corresponda al SHA esperado y comprueba el contenido en vivo.
4. Si la identidad o el contenido no coinciden, el workflow de `main` falla y señala la URL y el SHA. No relanza el build.

La URL de producción predeterminada es `https://www.torrent-pro.top`. Para otro proyecto o dominio propio, define la variable de Actions (no secreta) `CLOUDFLARE_WORKER_URL` (URL de producción o dominio personalizado; defecto `https://www.torrent-pro.top`). No hay variable de cuenta para previews: el job de PR ya no construye URLs de preview (el antiguo esquema `deploy-preview-<PR>--<cuenta>.workers.dev` corresponde a Pages, no a Workers).

También se puede abrir **Actions → Verificar despliegue en Cloudflare Workers → Run workflow** e indicar `url` y `commit`. Sin esos inputs se usa `github.sha` y la URL de producción.

## Qué comprueba el workflow

El job de `main` instala sólo dependencias de producción y ejecuta:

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
- Build command vacío (o `npm run cf:build`) y Deploy command `npx wrangler deploy`;
- `keep_vars = true` en `wrangler.toml`, para que los deploys desde Git no eliminen Variables de texto creadas en el dashboard. Las credenciales de TMDb y de otros proveedores deben guardarse como **Secretos** y publicarse con **Deploy** después de crearlos o editarlos;
- deploys automáticos de producción y, si se quieren previews, Worker Previews configurado (los Workers conectados a Builds antes de Worker Previews deben completar el cambio único en el banner del dashboard; el nombre de preview por defecto es la rama).

No hace falta guardar `CLOUDFLARE_API_TOKEN` en Actions para el flujo Git. Si decides publicar manualmente con Wrangler, instala las dependencias (`npm ci`), autentícate en tu propia cuenta con `npx wrangler login` (usa la versión fijada en `devDependencies`) y usa `npm run cf:deploy`; no compartas ese token ni lo escribas en el repositorio o en el chat.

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
