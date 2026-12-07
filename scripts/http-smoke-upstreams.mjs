// Fixture exclusivo de la prueba HTTP: no depende de la red ni de credenciales.
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.hostname === 'v3-cinemeta.strem.io' && /\/catalog\/(movie|series)\//.test(url.pathname)) {
    const skip = Number(url.pathname.match(/skip=(\d+)/)?.[1] ?? 0);
    const type = url.pathname.includes('/catalog/series/') ? 'series' : 'movie';
    return Response.json({ metas: Array.from({ length: 100 }, (_, index) => ({
      id: `tt${String(1000000 + skip + index)}`,
      type,
      name: `Título ${skip + index}`
    })) });
  }
  return realFetch(input, options);
};
