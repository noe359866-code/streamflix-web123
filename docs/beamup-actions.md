# Desplegar en Beamup desde GitHub Actions

Esta es la guía corta. El detalle técnico (buildpack de Dokku, caché de 2 h del
proxy, límites) está en [deploy.md](deploy.md).

## Qué hace el workflow

`.github/workflows/beamup-deploy.yml` despliega el addon en
`*.baby-beamup.club` sin terminal, sin claves SSH manuales y sin instalar
`beamup-cli`.

Beamup **no tiene API ni token propio**: autoriza por SSH y comprueba quién eres
leyendo `https://github.com/<tu-usuario>.keys`. Por eso el workflow:

1. Genera un par de claves ed25519 **solo para ese job**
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
   (`git push --force beamup HEAD:master` → `dokku@a.baby-beamup.club:<hash>/torrent-pro`).
4. Comprueba el addon desplegado con
   `node scripts/beamup-check.js --strict <URL>` (manifiesto, caché del borde y
   el mismo linter que usa Beamup; `--strict` hace fallar el run si el addon no
   responde tras el push).
5. **Borra la clave** de tu cuenta pase lo que pase (`if: always()`).

La clave privada nunca sale del runner efímero de GitHub. La **clave de control
de Beamup** (la que publica el paquete `beamup-cli`, no es un secreto) se usa
sólo para el comando `sync-github-keys`; el paso la lee del paquete instalado y
la borra al terminar.

## Configuración (una sola vez)

1. **Crea el token.** GitHub → Settings → Developer settings → Personal access
   tokens → **Tokens (classic)** → Generate new token → marca **solo**
   `admin:public_key`. Caducidad: la que quieras; cuando caduque, repite este
   paso y actualiza el secreto.
   - Alternativa *fine-grained*: permiso de cuenta **Git SSH keys →
     Read and write**. Si el token no sirve, el job falla con un `403`
     explicando justo esto.
2. **Guárdalo en el repo.** Settings → Secrets and variables → Actions → New
   repository secret → nombre **`BEAMUP_GH_TOKEN`** → valor: el token.
3. **Lánzalo.** Pestaña **Actions** → *Desplegar en Beamup* → **Run workflow**.

No hace falta nada más: ni `beamup-cli`, ni clave SSH, ni dominio.

## Resultado

En el resumen del job aparece:

- la **URL del addon**, `https://<hash>-torrent-pro.baby-beamup.club`
  (el `<hash>` es SHA-256 de `usuario\n`, 12 caracteres; lo calcula el script,
  no hace falta que lo copies de ningún sitio);
- el enlace **`/configure`** para instalarlo en Stremio.

El primer run crea la app y tarda unos minutos (buildpack + linter de Beamup).

## Cuándo se ejecuta

- **A mano** (`workflow_dispatch`), con un campo opcional para forzar la URL.
- **En cada push a `main`**, excepto si sólo cambian `**.md`, `docs/`, `test/`,
  `public/audio/` o `.github/`. El nginx de Beamup cachea 2 h, así que
  desplegar por un cambio de documentación no aporta nada y sólo reinicia la app.

## Variables opcionales

Settings → Secrets and variables → Actions → pestaña **Variables**:

| Variable | Por defecto | Para qué |
| --- | --- | --- |
| `BEAMUP_URL` | calculada | Fija la URL si tu cuenta usa otro nombre de proyecto |
| `BEAMUP_GITHUB_USER` | dueño del token | Cuenta cuyo espacio de nombres usa Beamup |
| `BEAMUP_PROJECT` | `beamup.json` | Cambiar el nombre del addon (equivale a crear otro) |
| `BEAMUP_PUBLIC_HOST` | `a.baby-beamup.club` | Si Beamup cambia de host |

Variables de la app (TMDb, Upstash, Ko-fi…) **no** se ponen aquí: van con
`beamup secrets NOMBRE valor` desde el CLI, porque Beamup las guarda en su
Dokku y no en GitHub.

## Si algo falla

| Síntoma | Causa y arreglo |
| --- | --- |
| `Missing secret BEAMUP_GH_TOKEN` | Falta el paso 2 de arriba. |
| `403` al registrar la clave | El token no tiene `admin:public_key` (o no tiene permiso de escritura en *Git SSH keys*). Crea otro. |
| `La clave SSH ya existe` | Una ejecución anterior se canceló antes de revocar. Bórrala en Settings → SSH and GPG keys (se llama `beamup-ci …`) y relanza. |
| `dokku@a.baby-beamup.club: Permission denied (publickey)` | La clave existe en GitHub pero **Beamup no la ha sincronizado**. Es lo que arregla el paso *Autorizar la clave en Beamup*: si falla, Beamup no pudo ejecutar `sync-github-keys` (host inaccesible o `BEAMUP_GITHUB_USER` mal). Reproducible en local con `beamup config` o `node scripts/beamup-sync-keys.js`. |
| `sync-github-keys` falla o da timeout | Comprueba `https://github.com/<usuario>.keys` (debe devolver al menos una clave) y que el host de Beamup responde. El workflow reintenta 3 veces. |
| `addon is not a valid Stremio addon` | El addon arrancó mal en Beamup: `beamup logs` o el log del run. El linter es el mismo que `node scripts/beamup-check.js`. |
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
