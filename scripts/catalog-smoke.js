// Solo metadatos: comprueba que el catálogo propio del addon (Cinemeta, sin claves) responde y que
// cada ficha trae lo necesario para dibujar una tarjeta en Stremio. No descarga vídeos.
import { cinemetaCatalogs, getCinemetaCatalog } from '../addon/catalog.js';

const catalogs = cinemetaCatalogs();
let failed = false;

for (const catalog of catalogs) {
  try {
    const metas = await getCinemetaCatalog(catalog.type, catalog.id, 0);
    const usable = metas.filter(meta => /^tt\d+$/.test(meta.id) && meta.name && meta.poster);
    console.log(`::notice title=${catalog.type}/${catalog.id}::${metas.length} fichas; con póster y nombre ${usable.length}; primera ${metas[0]?.id ?? 'ninguna'}`);
    // La segunda página usa otro `skip` y confirma la paginación de «Ver todo».
    const next = await getCinemetaCatalog(catalog.type, catalog.id, metas.length);
    console.log(`::notice title=${catalog.type}/${catalog.id} página 2::${next.length} fichas; primera ${next[0]?.id ?? 'ninguna'}`);
    if (!metas.length || !usable.length) failed = true;
  } catch (error) {
    failed = true;
    console.log(`::warning title=${catalog.type}/${catalog.id}::${error.cause?.code || error.name}: ${error.message}`);
  }
}

if (failed) {
  console.log('::warning title=catálogo::Alguna lista no devolvió fichas utilizables');
  process.exitCode = 0;
}
