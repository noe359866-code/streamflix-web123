export const STREMIO_MANIFEST_MAX_BYTES = 8192;

export function manifestByteLength(value) {
  return Buffer.byteLength(JSON.stringify(value));
}

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const resourceName = resource => typeof resource === 'string' ? resource : resource?.name;

function compactCatalog(catalog) {
  if (!catalog || typeof catalog !== 'object' || !Array.isArray(catalog.extra)) {
    return { catalog: catalog && typeof catalog === 'object' ? { ...catalog } : catalog, compactedOptions: 0 };
  }
  let compactedOptions = 0;
  const extra = catalog.extra.map(item => {
    // Required extras keep their choices: removing them could make Stremio
    // stop requesting the catalog or send a filter the provider cannot use.
    if (!item || typeof item !== 'object' || item.isRequired === true) return item;
    const hasOptions = hasOwn(item, 'options');
    const hasOptionsLimit = hasOwn(item, 'optionsLimit');
    if (!hasOptions && !hasOptionsLimit) return item;
    const compacted = { ...item };
    delete compacted.options;
    delete compacted.optionsLimit;
    compactedOptions += Number(hasOptions) + Number(hasOptionsLimit);
    return compacted;
  });
  return { catalog: { ...catalog, extra }, compactedOptions };
}

/**
 * Stremio's addonCollection API rejects manifests larger than 8 KiB. Nuvio and
 * TMDb can return enough catalogs/options to cross that limit even though the
 * JSON and the ordinary addon linter are valid.
 *
 * The returned value never mutates the input or the cached provider catalogs.
 * Optional preset options are removed first (required extras keep their
 * options), then catalogs are omitted from the end until the document fits.
 * `changed` tells the HTTP layer to avoid caching a degraded manifest.
 */
export function fitManifestToStremio(input, maxBytes = STREMIO_MANIFEST_MAX_BYTES) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new TypeError('maxBytes debe ser un entero positivo');
  const originalBytes = manifestByteLength(input);
  if (originalBytes <= maxBytes) {
    return { manifest: input, bytes: originalBytes, originalBytes, changed: false, fits: true, omittedCatalogs: 0, compactedOptions: 0 };
  }

  const hasCatalogArray = Array.isArray(input.catalogs);
  const compacted = hasCatalogArray ? input.catalogs.map(compactCatalog) : [];
  let compactedOptions = 0;
  const candidate = {
    ...input,
    ...(hasCatalogArray ? {
      catalogs: compacted.map(entry => {
        compactedOptions += entry.compactedOptions;
        return entry.catalog;
      })
    } : {})
  };

  let omittedCatalogs = 0;
  if (hasCatalogArray) {
    while (manifestByteLength(candidate) > maxBytes && candidate.catalogs.length > 0) {
      candidate.catalogs.pop();
      omittedCatalogs += 1;
    }
  }

  if (Array.isArray(candidate.catalogs) && candidate.catalogs.length === 0 && Array.isArray(candidate.resources)) {
    candidate.resources = candidate.resources.filter(resource => resourceName(resource) !== 'catalog');
  }

  // Logo and background are optional. They are only removed as a last resort
  // for an unusually long public origin; normal manifests keep them intact.
  for (const key of ['logo', 'background']) {
    if (manifestByteLength(candidate) <= maxBytes) break;
    if (hasOwn(candidate, key)) delete candidate[key];
  }

  const bytes = manifestByteLength(candidate);
  return { manifest: candidate, bytes, originalBytes, changed: true, fits: bytes <= maxBytes, omittedCatalogs, compactedOptions };
}
