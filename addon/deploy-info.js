const DEPLOY_REVISION_RE = /^[a-f0-9]{7,40}$/i;

/** Normaliza un SHA corto o completo sin aceptar valores arbitrarios del entorno. */
export function normalizeDeployRevision(value) {
  const revision = String(value || '').trim().toLowerCase();
  return DEPLOY_REVISION_RE.test(revision) ? revision : '';
}

/**
 * Dokku inyecta GIT_REV con el SHA que está desplegando. Las demás variables
 * se conservan para Heroku, CI y despliegues manuales; GIT_REV tiene prioridad
 * porque es la identidad que Dokku asigna a este despliegue.
 */
export function readDeployRevision(env = process.env) {
  for (const name of [
    'GIT_REV',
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
