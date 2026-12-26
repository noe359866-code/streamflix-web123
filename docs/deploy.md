# Build y despliegue de la web en Netlify

La web se publica como **sitio estático + Netlify Function**. `public/` es la fuente de los estáticos; `dist/` es un artefacto generado y no se confirma en Git. La Function reutiliza `addon/web-http.js`, por lo que no se monta `addon/legacy-http.js` ni se publica un addon de Stremio.

## Contrato del proyecto

| Pieza | Valor |
| --- | --- |
| Node.js | `.nvmrc` fija 22; Netlify recibe `NODE_VERSION=22` en el build |
| Build | `npm run build` |
| Publicación | `dist/`, generado desde `public/` |
| Function | `netlify/functions/server.js`, adaptada con `serverless-http` |
| Bundler | esbuild; `serverless-http`, `undici` e `ipaddr.js` se conservan como módulos externos |
| Entrada pública | Function → `handleWebApiRequest`; estáticos → CDN |
| Salud | `GET /health`, con `"ok":true` y `Cache-Control: no-store` |
| Versión | `addon/web-version.js` lee `package.json`; el build inyecta la misma versión en la Function |
| Identidad | `COMMIT_REF` se captura durante el build y se incrusta como `NETLIFY_DEPLOY_REVISION` |
| Verificación | `scripts/live-version.js` + `scripts/deploy-check.js --strict` |

`COMMIT_REF` es una variable de build de Netlify, no una variable runtime garantizada para Functions. Por eso `scripts/netlify-build.js` genera `netlify/functions/generated/deploy-meta.js` (ignorada por Git) antes del bundling. El módulo inicializa SHA, versión y contexto antes de importar la aplicación. No hay que copiar secretos ni tokens en ese archivo: sólo contiene la versión pública, el SHA y el contexto.

## Qué hace el build

```bash
npm ci --include=dev --ignore-scripts --no-audit --no-fund
npm run build
```

El comando encadena:

1. `node scripts/netlify-build.js`: determina el SHA desde `COMMIT_REF` (o `NETLIFY_DEPLOY_REVISION`/`GITHUB_SHA` en CI, o Git en local), genera el módulo de identidad, copia `public/` a `dist/`, añade `<meta name="magnetar-deploy-revision" content="…">` a los HTML y crea `dist/deploy-revision.json`. También sustituye el origen predeterminado de `og:url`, `og:image` y `twitter:image` por `DEPLOY_PRIME_URL` (o el origen HTTPS del deploy), para que una preview no quede enlazada a Beamup ni al dominio de producción.
2. `npm test`: su `pretest` vuelve a generar sólo el módulo para que las pruebas que importan la Function tengan identidad. Ejecuta toda la suite sin fuentes externas reales.
3. `node scripts/http-smoke.js`: levanta HTTP real con upstreams simulados y comprueba filtro strict, atribución, `fileIdx`, DMCA y rutas retiradas.
4. `node scripts/deploy-check.js --offline`: valida configuración, contrato web-only y, si existe, la identidad de `dist/`.

Después Netlify empaqueta la Function. Si falta un SHA válido, el build falla deliberadamente: no se publica un artefacto que no pueda distinguirse de una versión anterior.

Para preparar y probar localmente sin publicar:

```bash
npm run netlify:prepare
node scripts/deploy-check.js --offline
npm run netlify:build       # npx netlify-cli@27.33.0 build --offline
npm run netlify:dev         # http://localhost:8888
```

Los comandos `netlify:*` fijan el CLI con `npx`, sin añadirlo a las dependencias de la aplicación. El CLI 27.33.0 exige Node 22.13 o superior sólo cuando se invoca; las pruebas de la aplicación conservan su compatibilidad con Node 18.17+. La primera ejecución puede necesitar acceso al registro npm. Además, `netlify dev` prepara su emulador Deno aunque este proyecto no tenga Edge Functions; si la red bloquea esa descarga, hay que permitirla o validar mediante el build y una Deploy Preview, no interpretar ese fallo del emulador como un error de la Function.

`dist/` y `netlify/functions/generated/` están en `.gitignore`. No edites esos archivos a mano. Si importas `netlify/functions/server.js` directamente fuera de `npm test`, ejecuta antes `node scripts/netlify-build.js --functions-only`.

## Routing y cabeceras

`netlify.toml` define:

- `/legal`, `/terms`, `/privacy`, `/cookies` y `/dmca` como reescrituras internas a sus HTML; la URL visible no cambia.
- `/health` y `/api/*` hacia `/.netlify/functions/server`.
- Un catch-all `/*` **no forzado** hacia la misma Function. Los archivos existentes de `dist/` tienen prioridad; las rutas desconocidas y las addon retiradas llegan a la Function y conservan sus 404.
- CSP, `nosniff`, `Referrer-Policy`, `Permissions-Policy` y protección de framing en los estáticos. La Function aplica además su política por petición y HSTS sólo en producción HTTPS.
- HTML con `no-cache`, assets con `public, max-age=300`, y `/health`, `/api/status` y `/deploy-revision.json` con `no-store`.

No existe una regla que publique `/manifest.json`, `/configure`, `/stream`, `/catalog` o `/meta`. El catch-all no debe cambiarse a `force = true`: hacerlo haría que la Function intentara servir estáticos y eludiría la CDN.

## Publicar con la integración Git

El proyecto Netlify de este repositorio es **`torrent-pro`**. En **Project configuration → Build & deploy**:

1. Repositorio: `noe359866-code/streamflix-web123`.
2. Production branch: `main`.
3. Build command: `npm run build` (ya está en `netlify.toml`).
4. Publish directory: `dist`.
5. Functions directory: `netlify/functions`.
6. Activar deploys automáticos de producción y Deploy Previews.

`build.ignore = "exit 1"` fuerza una identidad nueva para cada commit en vez de omitir cambios por rutas. No hace falta `NETLIFY_AUTH_TOKEN` ni `NETLIFY_SITE_ID` en GitHub cuando Netlify publica mediante su integración Git. Una publicación manual con CLI sí requiere autenticación y no es el flujo principal.

Las variables privadas de proveedores se configuran en **Netlify → Project configuration → Environment variables**, con alcance **Functions** cuando se pueda elegir. No se declaran en `netlify.toml`: la documentación de Netlify señala que esas declaraciones no llegan a las Functions. `NODE_ENV=production` se deriva del contexto generado; no hace falta duplicarla como secreto.

## Verificación después de publicar

```bash
EXPECTED_COMMIT="$(git rev-parse HEAD)" \
  node scripts/live-version.js https://torrent-pro.netlify.app

EXPECTED_COMMIT="$(git rev-parse HEAD)" \
  node scripts/deploy-check.js --strict https://torrent-pro.netlify.app
```

La primera comprobación exige:

- versión y SHA en `/health` (con `/api/status` como respaldo);
- el mismo SHA en `/deploy-revision.json`, servido estáticamente;
- el mismo SHA en la meta de `/`, además del formulario, el aviso strict y las URL Open Graph/Twitter del mismo origen; cualquier referencia a `baby-beamup.club` rechaza el deploy.

La segunda comprueba `/api/status`, portada y CSP, las cinco páginas legales, la declaración DMCA exacta, autocompletado, `/donation` y 404 JSON `no-store` en manifiesto, configurador, stream, catálogo, meta y APIs retiradas. Códigos de `live-version.js`: **0** coincide todo; **10** responde pero está atrasada/no acredita contenido; **20** no se pudo conocer el estado por URL o red. No se interpreta un error de red como autorización para desplegar a ciegas.

`.github/workflows/netlify-verify.yml` ejecuta esta comprobación en `main` y en Deploy Previews. Espera hasta 15 minutos porque el build de Netlify es asíncrono respecto a Actions; después falla con la URL y el SHA. **No hace `git push`, no llama a `gh workflow run` y no reintenta despliegues.**

## Rollback y límites operativos

Para rollback, selecciona un deploy anterior en Netlify y publícalo; después verifica su SHA explícito. Si `main` exige un SHA más reciente, el workflow debe seguir fallando hasta que se vuelva a publicar ese commit: es una detección intencional, no un fallo que deba silenciarse.

Las Functions tienen límites de ejecución, memoria y payload propios del plan. El presupuesto interno predeterminado es 24 s (`REQUEST_BUDGET_MS`), pero debe revisarse contra el límite síncrono efectivo de Netlify. La caché y los contadores en memoria son por instancia y no comparten estado entre lambdas; usa Upstash/Redis para límites distribuidos y no prometas totales globales sin agregar métricas. Los estáticos servidos por CDN no consumen el limitador de la Function. La disponibilidad de proveedores externos y la capacidad real del plan siguen requiriendo sondas en vivo.

Las variables de proveedores, TMDb, Redis, caché, presupuesto, métricas y auditoría se documentan en [operations.md](operations.md). Las credenciales son privadas del servidor: no se aceptan por query ni se devuelven al navegador.
