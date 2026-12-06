import { getArchiveStreams } from '../addon/archive.js';
try {
  const streams = await getArchiveStreams(fetch, 'movie', { name: 'Sintel', year: 2010 }, ['mp4']);
  console.log(`::notice title=Internet Archive::${streams.length} enlaces MP4 para Sintel; no se descargó ni reprodujo vídeo`);
  if (!streams.length) { console.error('No se encontraron enlaces MP4 verificables.'); process.exitCode = 1; }
} catch (error) {
  console.error(`::error title=Internet Archive::${error.cause?.code || error.name}: ${error.message}`);
  process.exitCode = 1;
}
