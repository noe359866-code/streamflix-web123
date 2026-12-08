export function isAbortError(error) {
  return error?.name === 'AbortError' || error?.code === 'ABORT_ERR';
}

export function isTimeoutError(error) {
  return error?.name === 'TimeoutError' || error?.code === 'UPSTREAM_TIMEOUT' || /\bHTTP 504\b/.test(error?.message || '');
}

export function catalogErrorCopy(error) {
  if (isTimeoutError(error) || /\btardó demasiado\b/i.test(error?.message || '')) {
    return {
      title: 'La consulta tardó demasiado',
      message: 'El catálogo no respondió a tiempo. Vuelve a intentarlo.'
    };
  }
  if (/\bHTTP 429\b/.test(error?.message || '')) {
    return {
      title: 'Demasiadas consultas',
      message: 'Espera unos segundos y vuelve a intentarlo.'
    };
  }
  if (/\bHTTP 401\b|\bHTTP 403\b/.test(error?.message || '')) {
    return {
      title: 'Acceso rechazado',
      message: 'El servidor no pudo consultar el catálogo. Revisa la configuración e inténtalo de nuevo.'
    };
  }
  return {
    title: 'No se pudo cargar esta página',
    message: 'El catálogo no respondió correctamente. Revisa tu conexión y vuelve a intentarlo.'
  };
}
