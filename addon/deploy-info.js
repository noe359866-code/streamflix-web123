const DEPLOY_REVISION_RE = /^[a-f0-9]{7,40}$/i;

/** Normaliza un SHA corto o completo sin aceptar valores arbitrarios del entorno. */
export function normalizeDeployRevision(value) {
  const revision = String(value || '').trim().toLowerCase();
  return DEPLOY_REVISION_RE.test(revision) ? revision : '';
}

/**
 * Lee la identidad del despliegue sin aceptar texto arbitrario del entorno.
 * Dokku usa GIT_REV; Netlify incrusta NETLIFY_DEPLOY_REVISION durante el build
 * porque COMMIT_REF no está garantizado dentro de una Function. Cloudflare
 * incrusta CF_DEPLOY_REVISION por el mismo motivo. COMMIT_REF se conserva
 * como respaldo para runtimes que sí lo exponen.
 */
export function readDeployRevision(env = process.env) {
  for (const name of [
    'GIT_REV',
    'NETLIFY_DEPLOY_REVISION',
    'CF_DEPLOY_REVISION',
    'COMMIT_REF',
    'SOURCE_COMMIT',
    'GIT_COMMIT_SHA',
    'COMMIT_SHA',
    'HEROKU_SLUG_COMMIT',
    'SOURCE_VERSION'
  ]) {
    const revision = normalizeDeployRevision(env?.[name]);
    if (revision) return revision;
  }
  return '';
}

/** Mantiene `commit` corto por compatibilidad y añade `revision` completa. */
export function deployRevisionFields(env = process.env) {
  const revision = readDeployRevision(env);
  return {
    commit: revision ? revision.slice(0, 7) : null,
    revision: revision || null
  };
}

export function sameDeployRevision(live, expected) {
  const liveRevision = normalizeDeployRevision(live);
  const expectedRevision = normalizeDeployRevision(expected);
  if (!liveRevision || !expectedRevision) return false;
  if (liveRevision === expectedRevision) return true;
  // Una instancia antigua puede publicar sólo los siete caracteres.
  return liveRevision.length < expectedRevision.length
    ? expectedRevision.startsWith(liveRevision)
    : liveRevision.startsWith(expectedRevision);
}
