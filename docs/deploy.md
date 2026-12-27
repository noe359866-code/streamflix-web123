# Build y despliegue de la web en Cloudflare Workers

La web se publica como **Cloudflare Worker + Workers Assets**. `public/` es la fuente de los estáticos; `dist/` es un artefacto generado y no se confirma en Git. El Worker reutiliza `addon/web-http.js`, por lo que no se monta `addon/legacy-http.js` ni se publica un addon de Stremio.

## Contrato del proyecto

| Pieza | Valor |
| --- | --- |
| Node.js | `.nvmrc` fija 22 para el build; el runtime del Worker no es Node |
| Build | `npm run build` (build general) / `npm run cf:build` (artefacto del Worker) |
| Publicación | `dist/`, generado desde `public/`; `wrangler.toml` lo declara como assets |
| Entrada | `worker/index.js` (Cloudflare Workers Fetch API), con `worker/node-shim.js` como adaptador a `req`/`res` del motor |
| Runtime | Workers Fetch API: sin `node:net`/`node:tls`/`node:fs`; `undici` se importa sólo en Node |
| Salud | `GET /health`, con `"ok":true` y `Cache-Control: no-store` |
| Versión | `addon/web-version.js`; el build inyecta la misma versión en el Worker |
| Identidad | `COMMIT_REF` se captura durante el build y se incrusta como `CF_DEPLOY_REVISION` |
| Verificación | `scripts/live-version.js` + `scripts/deploy-check.js --strict` |

`COMMIT_REF` es una variable de build, no una variable runtime garantizada dentro de un Worker. Por eso `scripts/cloudflare-build.js` genera `worker/generated/deploy-meta.js` (ignorado por Git) antes del bundling. El módulo inicializa SHA, versión y `NODE_ENV=production` antes de importar la aplicación. No hay que copiar secretos ni tokens en ese archivo: sólo contiene la versión pública y el SHA.

## Qué hace el build

```bash
npm ci --include=dev --ignore-scripts --no-audit --no-fund
npm run cf:build
```

`npm run cf:build` (`scripts/cloudflare-build.js`) encadena:

1. Determina el SHA desde `COMMIT_REF` (o `GITHUB_SHA`/`GIT_REV` en CI, o Git en local) y lo valida.
2. Genera `worker/generated/deploy-meta.js` con el SHA y la versión del `package.json`.
3. Copia `public/` a `dist/`, añade `<meta name="magnetar-deploy-revision" content="…">` a los HTML y crea `dist/deploy-revision.json`. También sustituye el origen predeterminado de `og:url`, `og:image` y `twitter:image` por `PUBLIC_ORIGIN` (o `MAGNETAR_WEB_ORIGIN`), para que una preview no quede enlazada a Beamup ni al dominio de producción.
4. `npm run build` ejecuta además `npm test`, el smoke HTTP y `deploy-check.js --offline` antes de cualquier publicación.

Si falta un SHA válido, el build falla deliberadamente: no se publica un artefacto que no pueda distinguirse de una versión anterior.

Para preparar y probar localmente sin publicar:

```bash
npm run cf:build
node scripts/deploy-check.js --offline
npm run cf:dev         # wrangler dev en http://localhost:8787 (workers.dev simulado)
```

Los comandos `cf:*` fijan Wrangler con `npx`, sin añadirlo a las dependencias de la aplicación. Las pruebas de la aplicación conservan su compatibilidad con Node 18.17+. La primera ejecución puede necesitar acceso al registro npm.

`dist/` y `worker/generated/` están en `.gitignore`. No edites esos archivos a mano.

## Routing y cabeceras

`wrangler.toml` declara la entrada `worker/index.js` y Workers Assets (`dist/`, binding `ASSETS`). El Worker aplica el routing equivalente al que tenía `netlify.toml`:

- `/legal`, `/terms`, `/privacy`, `/cookies` y `/dmca` se reescriben internamente a sus HTML; la URL visible no cambia.
- `/health` y `/api/*` van al Worker; las rutas addon retiradas responden 404 JSON `no-store`.
- El resto de rutas se sirve desde `dist/`; las rutas desconocidas devuelven un 404 real, nunca la portada con estado 200.
- CSP, `nosniff`, `Referrer-Policy`, `Permissions-Policy` y protección de framing en todas las respuestas, dinámicas y estáticas. HSTS sólo en producción HTTPS.
- HTML con `no-cache`, assets con `public, max-age=300`, y `/health`, `/api/status` y `/deploy-revision.json` con `no-store`.

No existe una regla que publique `/manifest.json`, `/configure`, `/stream`, `/catalog` o `/meta`.

## Publicar con la integración Git

En **Workers & Pages** del proyecto de Cloudflare:

1. Repositorio: `noe359866-code/streamflix-web123`.
2. Production branch: `main`.
3. Build command: `npm run cf:build` (ya está en `wrangler.toml`); el bundler de Wrangler empaqueta `worker/index.js`.
4. El artefacto de assets es `dist/` (directorio declarado en `wrangler.toml`).
5. Activar deploys automáticos de producción y deploy previews.

No hace falta `CLOUDFLARE_API_TOKEN` en GitHub cuando Cloudflare publica mediante su integración Git. Una publicación manual con Wrangler sí requiere autenticación y no es el flujo principal.

Las variables privadas de proveedores se configuran como variables o secretos del Worker (Bindings/Variables en Cloudflare dashboard), no en `wrangler.toml`. `NODE_ENV=production` se deriva del módulo generado; no hace falta duplicarla como secreto.

## Verificación después de publicar

```bash
EXPECTED_COMMIT="$(git rev-parse HEAD)" \
  node scripts/live-version.js https://magnetar.workers.dev

EXPECTED_COMMIT="$(git rev-parse HEAD)" \
  node scripts/deploy-check.js --strict https://magnetar.workers.dev
```

La primera comprobación exige:

- versión y SHA en `/health` (con `/api/status` como respaldo);
- el mismo SHA en `/deploy-revision.json`, servido estáticamente;
- el mismo SHA en la meta de `/`, además del formulario, el aviso strict y las URL Open Graph/Twitter del mismo origen; cualquier referencia a `baby-beamup.club` rechaza el deploy.

La segunda comprueba `/api/status`, portada y CSP, las cinco páginas legales, la declaración DMCA exacta, autocompletado, `/donation` y 404 JSON `no-store` en manifiesto, configurador, stream, catálogo, meta y APIs retiradas. Códigos de `live-version.js`: **0** coincide todo; **10** responde pero está atrasada/no acredita contenido; **20** no se pudo conocer el estado por URL o red. No se interpreta un error de red como autorización para desplegar a ciegas.

`.github/workflows/cloudflare-verify.yml` ejecuta esta comprobación en `main` y en deploy previews. Espera hasta 15 minutos porque el deploy de Cloudflare es asíncrono respecto a Actions; después falla con la URL y el SHA. **No hace `git push`, no llama a `gh workflow run` y no reintenta despliegues.**

## Rollback y límites operativos

Para rollback, selecciona un deploy anterior en Cloudflare y publícalo; después verifica su SHA explícito. Si `main` exige un SHA más reciente, el workflow debe seguir fallando hasta que se vuelva a publicar ese commit: es una detección intencional, no un fallo que deba silenciarse.

Los Workers tienen límites de ejecución, memoria y payload propios del plan. El presupuesto interno predeterminado es 24 s (`REQUEST_BUDGET_MS`), pero debe revisarse contra el límite síncrono efectivo de Cloudflare. La caché y los contadores en memoria son por instancia y no comparten estado entre ensayos; usa Upstash/Redis para límites distribuidos y no prometas totales globales sin agregar métricas. Los estáticos servidos por la red Cloudflare no consumen el limitador del Worker. La disponibilidad de proveedores externos y la capacidad real del plan siguen requiriendo sondas en vivo.

Las variables de proveedores, TMDb, Redis, caché, presupuesto, métricas y auditoría se documentan en [operations.md](operations.md). Las credenciales son privadas del servidor: no se aceptan por query ni se devuelven al navegador.
