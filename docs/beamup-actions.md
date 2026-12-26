# Desplegar la web desde GitHub Actions

`.github/workflows/beamup-deploy.yml` publica la **web de búsqueda** en Beamup. No instala ni valida un addon de Stremio. La referencia técnica está en [deploy.md](deploy.md).

## Qué comprueba y qué publica

Antes de tocar credenciales o hacer push, el job:

1. instala el lockfile con `npm ci`;
2. importa `addon/web-http.js` y `server.js`;
3. ejecuta `node scripts/beamup-check.js --offline`;
4. ejecuta `npm test` y `node scripts/http-smoke.js`.

Después registra una clave SSH efímera, la autoriza en Beamup, empuja `HEAD:master` y comprueba la instancia mediante **`WEB_URL`**:

```bash
node scripts/beamup-live-version.js "$WEB_URL"
node scripts/beamup-check.js --strict "$WEB_URL"
```

La verificación exige `/health`, `/api/status`, `/` y autocompletado; también exige 404 en manifiesto, configurador, stream, catálogo y meta. La clave se revoca siempre. El resumen enlaza a `/`, no a `/configure`.

## Configuración una sola vez

1. Crea un token en GitHub:
   - **fine-grained**: *Resource owner* = tu usuario, acceso de sólo lectura a repositorios públicos y permiso de cuenta **Git SSH keys → Read and write**; o
   - **clásico**: únicamente scope **`admin:public_key`**.
2. Ve a **Settings → Secrets and variables → Actions → Secrets** y crea el secreto del repositorio **`BEAMUP_GH_TOKEN`**. No uses la pestaña Variables ni guardes el token en un archivo.
3. Abre **Actions → Desplegar en Beamup → Run workflow**.

Un fine-grained de una organización no puede administrar las claves SSH de tu cuenta personal; el *Resource owner* debe ser el usuario correspondiente.

## Por qué hay dos pasos de clave SSH

Registrar la clave pública en GitHub no basta. Beamup mantiene su propio `authorized_keys`; `scripts/beamup-sync-keys.js` ejecuta `sync-github-keys` con la clave de control publicada por `beamup-cli` para sincronizarla. Sin ese paso, el push puede fallar con `Permission denied (publickey)` aunque la clave ya exista en GitHub.

La clave privada efímera vive sólo en el runner. El token se pasa por `env`, nunca se interpola en un comando `run:`, y el workflow no se dispara en `pull_request`.

## Variables opcionales

| Variable | Uso |
| --- | --- |
| `BEAMUP_URL` | Fija la URL pública si no debe calcularse |
| `BEAMUP_GITHUB_USER` | Cuenta cuyo hash de espacio de nombres usa Beamup |
| `BEAMUP_PROJECT` | Sustituye `projectName` de `beamup.json` |
| `BEAMUP_PUBLIC_HOST` | Host de control de Beamup; defecto `a.baby-beamup.club` |
| `BEAMUP_AUTO_RETRY` | `0` desactiva el reintento automático |

Son variables del workflow, no credenciales de la aplicación. Upstash, TMDb, Torznab, `METRICS_TOKEN` y demás configuración del proceso se gestionan como secretos de Beamup/Dokku.

## Reintento automático

`.github/workflows/beamup-retry.yml` lee `/health` y compara su versión con `WEB_VERSION` del commit de `main`:

- 0: coincide; no hace nada;
- 10: está atrasada; puede relanzar el despliegue;
- 20: no conoce el estado; no despliega a ciegas.

Se activa al fallar un despliegue, mediante `workflow_run` y cada 30 minutos. Evita concurrencia duplicada y se detiene tras cuatro intentos fallidos o en curso en una hora. Para desactivarlo, define `BEAMUP_AUTO_RETRY=0` en las variables de Actions.

## Resolución de problemas

| Síntoma | Qué revisar |
| --- | --- |
| `Missing secret BEAMUP_GH_TOKEN` | El secreto existe, tiene ese nombre exacto y está en **Secrets**, no en Variables |
| `403` al registrar la clave | Falta `admin:public_key` o **Git SSH keys → Read and write** |
| `Resource not accessible` con fine-grained | Revisa *Resource owner*; un token de organización no gestiona las claves de tu usuario |
| `Permission denied (publickey)` | Falló la autorización/sincronización en Beamup; revisa `BEAMUP_GITHUB_USER` y la salida de `beamup-sync-keys.js` |
| `ERR_MODULE_NOT_FOUND` en el runner | Ejecuta `npm ci` antes de importar la web; instalar `beamup-cli` global no instala las dependencias del repo |
| Fallan pruebas o smoke | No se crea la clave ni se hace push; corrige el commit y relanza |
| `/health` sigue en otra versión | El push no conmutó el contenedor o el borde sirve una copia anterior; revisa logs y `startedAtMs` de `/api/status` |
| `/manifest.json` o `/configure` responden 200 | La instancia no está sirviendo esta versión web-only; el check estricto debe fallar |
| `ENOSPC` o fallo de registry/swarm tras el build | Infraestructura de Beamup; conserva la salida del push y usa el reintento cuando el host se recupere |
| Job cancelado entre registro y revocación | Borra la clave pública `beamup-ci …` en **Settings → SSH and GPG keys**; la privada sólo existió en el runner |

## Qué no demuestra este despliegue

Las pruebas y el smoke son herméticos: verifican nuestra lógica con fixtures, no la disponibilidad sostenida de proveedores externos. La comprobación en vivo verifica rutas y versión, no que cada fuente de torrents responda ni que exista audio real en todos los releases. El filtro strict se basa en idioma detectado y en las verificaciones internas disponibles; no convierte un `unknown` en español.
