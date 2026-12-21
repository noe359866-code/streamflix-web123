# Desplegar en Beamup desde GitHub Actions

Esta es la guía corta. El detalle técnico (buildpack de Dokku, caché con
fallback de 2 h del proxy y límites) está en [deploy.md](deploy.md).

## Qué hace el workflow

`.github/workflows/beamup-deploy.yml` despliega el addon en
`*.baby-beamup.club` sin terminal, sin claves SSH manuales y sin instalar
`beamup-cli`.

Beamup **no tiene API ni token propio**: autoriza por SSH y comprueba quién eres
leyendo `https://github.com/<tu-usuario>.keys`. Por eso el workflow:

1. Valida en local (`node scripts/beamup-check.js --offline`), pasa `npm test`
   y `http-smoke.js`, limpia claves `beamup-ci` huérfanas de más de 24 h y
   genera un par de claves ed25519 **solo para ese job**
   (`scripts/beamup-deploy.js register`).
2. Registra la clave pública en tu cuenta de GitHub (`POST /user/keys`).
2b. **Pide a Beamup que la autorice** (`scripts/beamup-sync-keys.js`). Este paso
   es el que suele faltar: Beamup no consulta GitHub en cada conexión, sólo
   acepta las claves que ya están en su `authorized_keys`, y las escribe cuando
   alguien ejecuta `ssh dokku@<host> sync-github-keys <usuario>` con la **clave
   de control** que publica `beamup-cli`. Sin él, el push devuelve
   `dokku@a.baby-beamup.club: Permission denied (publickey)` aunque la clave
   exista en GitHub.
3. Empuja el commit al remoto de Beamup
   (`git push --force beamup HEAD:master` → `dokku@a.baby-beamup.club:<hash>/magnetar`).
4. Comprueba que la instancia **sirve este commit**: espera hasta 5 minutos a
   que `/health` (sin caché) informe de la versión del repositorio
   (`node scripts/beamup-live-version.js`) y después ejecuta
   `node scripts/beamup-check.js --strict <URL>` (manifiesto, caché del borde,
   versión y el mismo linter que usa Beamup; `--strict` hace fallar el run si el
   addon no responde tras el push o sigue en una versión anterior).
5. **Borra la clave** de tu cuenta pase lo que pase (`if: always()`).

La clave privada nunca sale del runner efímero de GitHub. La **clave de control
de Beamup** (la que publica el paquete `beamup-cli`, no es un secreto) se usa
sólo para el comando `sync-github-keys`; el paso la lee del paquete instalado y
la borra al terminar.

## Configuración (una sola vez)

1. **Crea el token.** Dos caminos, el resultado es el mismo:

   - **Fine-grained** (el que has generado en
     [settings/personal-access-tokens](https://github.com/settings/personal-access-tokens)):
     *Resource owner* = tu usuario, *Repository access* = **Public repositories
     (read-only)** — dentro de *Account permissions* busca **Git SSH keys** y
     ponlo en **Read and write**. Lo demás se queda en *No access*.
   - **Clásico** (más simple de configurar): GitHub → Settings → Developer
     settings → Personal access tokens → **Tokens (classic)** → Generate new
     token → marca **solo** `admin:public_key` (incluye `read:public_key`).

   Caducidad: la que quieras; cuando caduque, repite este paso y actualiza el
   secreto. El propio script avisa con un `403` si el permiso no es el correcto.
2. **Guárdalo en el repo, no en tu cuenta.**
   `https://github.com/noe359866-code/streamflix-web123/settings/secrets/actions`
   → **New repository secret** → nombre exacto **`BEAMUP_GH_TOKEN`** → valor: el
   token (se pega una sola vez; GitHub no lo vuelve a mostrar). Ese es el único
   sitio: no hace falta guardarlo en un `.env`, ni en un archivo del repo.
3. **Lánzalo.** Pestaña **Actions** → *Desplegar en Beamup* → **Run workflow**.

No hace falta nada más: ni `beamup-cli`, ni clave SSH, ni dominio.

## Resultado

En el resumen del job aparece:

- la **URL del addon**, `https://<hash>-magnetar.baby-beamup.club`
  (el `<hash>` es SHA-256 de `usuario\n`, 12 caracteres; lo calcula el script,
  no hace falta que lo copies de ningún sitio);
- el enlace **`/configure`** para instalarlo en Stremio.

El primer run crea la app y tarda unos minutos (buildpack + linter de Beamup).

## Cuándo se ejecuta

- **A mano** (`workflow_dispatch`), con un campo opcional para forzar la URL.
- **En cada push a `main`**, excepto si sólo cambian `**.md`, `docs/`, `test/`,
  `public/audio/` o `.github/`. Desplegar por un cambio de documentación no
  aporta nada al addon y sólo reinicia la app; el caché del borde depende de
  las cabeceras de cada respuesta.

## Variables opcionales

Settings → Secrets and variables → Actions → pestaña **Variables**:

| Variable | Por defecto | Para qué |
| --- | --- | --- |
| `BEAMUP_URL` | calculada | Fija la URL si tu cuenta usa otro nombre de proyecto |
| `BEAMUP_GITHUB_USER` | dueño del token | Cuenta cuyo espacio de nombres usa Beamup |
| `BEAMUP_PROJECT` | `beamup.json` | Cambiar el nombre del addon (equivale a crear otro) |
| `BEAMUP_PUBLIC_HOST` | `a.baby-beamup.club` | Si Beamup cambia de host |

Variables de la app (Upstash, Ko-fi…) **no** se ponen aquí: van con
`beamup secrets NOMBRE valor` desde el CLI, porque Beamup las guarda en su
Dokku y no en GitHub. Los catálogos de Nuvio no requieren credenciales.

## Reintento automático

`.github/workflows/beamup-retry.yml` lee `/health` del addon desplegado y, si
la versión no es la de `main`, relanza `beamup-deploy.yml`. Se dispara:

- **cuando el despliegue falla**, por dos vías a la vez: `beamup-deploy.yml`
  ejecuta `gh workflow run beamup-retry.yml --ref main` en un paso con
  `if: failure()` (determinista) y GitHub entrega además el evento
  `workflow_run`. La `concurrency` deja correr sólo uno —el otro figura como
  `cancelled`—, así que hay redundancia sin duplicar trabajo. Las dos están
  verificadas el 19-12-2026: `50445785603` y `50446444279` corrieron por
  `workflow_run`;
- **cada 30 minutos** (`schedule`), como red de seguridad: GitHub retrasa los
  `schedule` con carga e incluso puede saltarse la primera pasada de un
  workflow recién añadido (comprobado el 19-12-2026: 0 ejecuciones en 30 min);
- **a mano**, con **Run workflow**.

No lanza nada si:

- la instancia responde con la versión de `main` (nada pendiente);
- no se pudo leer `/health` (host caído): con un estado desconocido no se
  empuja a ciegas y se espera a la siguiente pasada;
- ya hay un despliegue en curso o en cola (dos pushes simultáneos se pisan en
  Dokku);
- ya hubo **4 despliegues fallidos o en curso en la última hora** (el original
  incluido; los correctos no cuentan): sin ese tope, un Beamup caído encadenaría
  builds de ~4 minutos sin fin.

Para desactivarlo: **Settings → Secrets and variables → Actions → Variables**
→ `BEAMUP_AUTO_RETRY` = `0`.

> Ojo con el interruptor: con la variable **sin definir**, la condición
> `vars.BEAMUP_AUTO_RETRY != '0'` es **falsa** —GitHub convierte el valor vacío
> a `0` y `'0'` a `0`, así que compara `0 != 0`— y el job sale `skipped` sin
> llegar a correr. Por eso el workflow usa `(vars.BEAMUP_AUTO_RETRY || '1') != '0'`,
> que deja el reintento activado por defecto. Pasó de verdad: los runs
> `50445364048` y `50445372994` quedaron en `skipped` con 0 pasos antes del
> arreglo.

## Cuánto tarda

Un despliegue normal tarda **unos 3 minutos**, y casi todo se va en el build de
Beamup dentro del `git push`: comprobar dependencias, pruebas y smoke HTTP suma
unos 30 s, y el push (buildpack Herokuish + linter + registro) entre 2 y 4 min.
Antes de eso, la sincronización de la clave SSH añade 10-30 s.

Si el push supera los 5 minutos, lo habitual es que Beamup haya construido y
haya fallado al final. En ese caso el workflow **no repite el intento**: cada
reintento cuesta otro build completo y acaba igual. Corta, explica el motivo en
la anotación del run y deja la salida del push como artefacto descargable
(`beamup-push-<run_id>.log`, 7 días).

## Si algo falla

| Síntoma | Causa y arreglo |
| --- | --- |
| `ERR_MODULE_NOT_FOUND: Cannot find package 'undici'` en `/home/runner/work/.../addon/compat.js` | Faltan dependencias en el runner de Actions, no necesariamente en Beamup. El workflow debe ejecutar `actions/setup-node` y `npm ci` antes de importar el addon; `npm install -g beamup-cli` no las instala. Usa el workflow corregido con **Run workflow** sobre el commit actualizado; **Re-run jobs** de un run antiguo conserva el workflow antiguo. En local, ejecuta `npm ci --ignore-scripts` antes de comprobar el addon. |
| `Missing secret BEAMUP_GH_TOKEN` | Falta el paso 2 de arriba. |
| `403` al registrar la clave | El token no tiene `admin:public_key` (clásico) o no es *fine-grained* con **Git SSH keys → Read and write**. Crea otro. |
| `404` o `Resource not accessible` con token fine-grained | Suele ser el *Resource owner*: un token de organización no puede tocar las claves SSH de tu cuenta; el dueño debe ser **tu usuario**. |
| El token se generó pero el job dice `Missing secret` | Se guardó como *Variable* o con otro nombre. El nombre es exacto: `BEAMUP_GH_TOKEN`, y va en **Secrets**, no en **Variables**. |
| `La clave SSH ya existe` | Una ejecución anterior se canceló antes de revocar. Bórrala en Settings → SSH and GPG keys (se llama `beamup-ci …`) y relanza. |
| `dokku@a.baby-beamup.club: Permission denied (publickey)` | La clave existe en GitHub pero **Beamup no la ha sincronizado**. Es lo que arregla el paso *Autorizar la clave en Beamup*: si falla, Beamup no pudo ejecutar `sync-github-keys` (host inaccesible o `BEAMUP_GITHUB_USER` mal). Reproducible en local con `beamup config` o `node scripts/beamup-sync-keys.js`. |
| `sync-github-keys` falla o da timeout | Comprueba `https://github.com/<usuario>.keys` (debe devolver al menos una clave) y que el host de Beamup responde. El workflow reintenta 3 veces. |
| El preflight informa que `/manifest.json` llega con `no-store` | Si no aparece `X-Magnetar-Manifest-Compacted: 1`, el manifiesto se generó pero falló la descarga/validación de Nuvio (`https://catalog.nuvio.tv/manifest.json`) o tiene otra política no cacheable; comprueba que Nuvio responda con catálogos `movie`/`series`. La cabecera de compactación identifica el `no-store` intencionado por el límite de 8192 bytes y sí es válida. Con `no-store` y `X-Accel-Expires: 0`, nginx no guarda la nueva respuesta; una entrada anterior puede seguir sirviéndose hasta su TTL. |
| Falla `Ejecutar pruebas y smoke HTTP antes de desplegar` | Es intencionado: el push a `main` corre un job independiente de `test.yml`. Antes de crear la clave SSH o empujar a Beamup se exigen `npm test` y `node scripts/http-smoke.js` en verde; corrige el fallo y vuelve a empujar o lanza **Run workflow** sobre el commit ya corregido. |
| `addon is not a valid Stremio addon` | El addon arrancó mal en Beamup: `beamup logs` o el log del run. El linter es el mismo que `node scripts/beamup-check.js`. |
| `ENOSPC: no space left on device` en `beamup-sync-swarm`, o `pre-receive hook declined` **después** de `beamup-lint: … is a valid Stremio addon` | El build y el linter pasaron; falló el paso final del servidor de Beamup (registry o sincronización del swarm). Es infraestructura de la instancia, no el repositorio: la versión anterior sigue en línea. El run corta sin repetir el build (cada intento son otros ~4 min para el mismo resultado), guarda la salida del push en el resumen y como artefacto, y el reintento automático de cada 30 min lo vuelve a probar hasta que el host se recupere (véase Stremio/stremio-beamup#132). |
| El push falla a los ~70 s en todos los intentos y nada del código cambió | Mismo caso anterior. Compruébalo con `node scripts/beamup-live-version.js https://<hash>-magnetar.baby-beamup.club`: si dice `behind=sí`, el despliegue nunca entró (el `startedAt` de `/api/status` es anterior al push) y el reintento automático se encargará cuando Beamup responda. |
| `app name is invalid` | El nombre (`hash-proyecto`) debe ser sólo minúsculas, dígitos y guiones. Revisa `BEAMUP_PROJECT` y `beamup.json`. |
| Job cancelado a mitad | Puede quedar una clave pública `beamup-ci …` inerte: bórrala. La privada vivió sólo en ese runner. |

## Seguridad

- El token se pasa **sólo** por `env:` del job; nunca se interpola en un `run:`
  (eso lo escribiría en los logs). Hay una prueba que lo verifica
  (`test/beamup-workflow.test.js`).
- Con ese scope el token **no puede** leer ni escribir el código: sólo gestionar
  claves SSH públicas de la cuenta. Aun así, si se filtra, revócalo.
- El workflow no se dispara en `pull_request`: un PR de un fork nunca recibe el
  secreto.
- Cada despliegue deja cero credenciales: la clave se crea y se borra en el
  mismo job.
- La clave de control de Beamup sólo permite `sync-github-keys` (está restringida
  a ese comando en el `authorized_keys` del servidor) y además necesita que la
  cuenta tenga claves públicas en GitHub: no sirve para entrar como otra persona.

### El directorio rechaza `manifest.logo` con «invalid url»

Un proxy de Beamup puede enviar el nombre corto del contenedor
`<hash>-<proyecto>` en `Host` o `X-Forwarded-Host`. No es un dominio público:
`https://<hash>-<proyecto>/images/magnetar-icon.png` no sirve para publicar
el addon en un directorio externo. El servidor prefiere ahora el host completo
si está disponible y, cuando sólo recibe el nombre interno con el formato
específico de Beamup (12 dígitos hexadecimales y proyecto), reconstruye
`<hash>-<proyecto>.baby-beamup.club`. No añade ese sufijo a contenedores arbitrarios.

Después de desplegar, comprueba el campo `logo` en **el mismo enlace** que
rechazaba el directorio. Beamup puede conservar el manifiesto anterior según el
TTL de su caché de borde (2 h como fallback de la plantilla, si las cabeceras
no imponen otro valor); fusionar el código no actualiza por sí solo una
respuesta cacheada. La comprobación `beamup-check.js` rechaza ahora también
URLs HTTPS que sólo contienen un nombre corto, algo que el linter de Stremio
incluido como dependencia no verifica.
