// Signature is plain text: compatible clients control fonts, colors and wrapping.
const clean = value => String(value ?? '').replace(/[\r\n\t\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const positive = value => value !== null && value !== '' && Number.isFinite(Number(value)) && Number(value) > 0;
const gib = value => `${(Number(value) / 1073741824).toFixed(2)} GiB`;

export function signaturePresentation(item, { resolution, audio = [] } = {}) {
  const knownResolution = ['2160p', '1080p', '720p'].includes(resolution);
  const name = ['Torrent Pro', '✦ Signature', knownResolution ? resolution === '2160p' ? '4K' : resolution : ''].filter(Boolean).join(' · ');
  const technical = [
    positive(item.size) ? `💾 ${gib(item.size)}` : '',
    positive(item.size) && positive(item.totalSize) && Number(item.totalSize) > Number(item.size) * 1.05 ? `📦 ${gib(item.totalSize)}` : '',
    item.seeders !== null && item.seeders !== undefined && item.seeders !== '' && Number.isInteger(Number(item.seeders)) && Number(item.seeders) >= 0 ? `🌱 ${Number(item.seeders)} seeders` : ''
  ].filter(Boolean).join('  ·  ');
  return {
    name,
    title: [
      clean(item.name) || 'Torrent Pro',
      audio.length ? `🔊 ${[...new Set(audio.map(clean))].filter(Boolean).join(' · ')}` : '',
      technical,
      clean(item.source) ? `↳ ${clean(item.source)} · P2P` : '↳ P2P'
    ].filter(Boolean).join('\n')
  };
}
