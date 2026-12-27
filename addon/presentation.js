// Plain-text stream formatters inspired by real open-source GitHub Stremio projects.
// Compatible clients control fonts, colors and wrapping; only verified metadata is displayed.
const clean = value => String(value ?? '').replace(/[\r\n\t\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const positive = value => value !== null && value !== '' && Number.isFinite(Number(value)) && Number(value) > 0;
const hasSeeders = value => value !== null && value !== undefined && value !== '' && Number.isInteger(Number(value)) && Number(value) >= 0;
const gib = value => `${(Number(value) / 1073741824).toFixed(2)} GiB`;
const gb = value => `${(Number(value) / 1073741824).toFixed(2)} GB`;
const resLabel = resolution => ['2160p', '1080p', '720p'].includes(resolution) ? (resolution === '2160p' ? '4K' : resolution) : '';
const resRaw = resolution => ['2160p', '1080p', '720p'].includes(resolution) ? resolution : '';
const uniqueAudio = audio => [...new Set((Array.isArray(audio) ? audio : []).map(clean))].filter(Boolean);
const stripFlag = label => label.replace(/^[\u{1F1E6}-\u{1F1FF}]{2}\s*/u, '').trim();
const flagOnly = label => label.match(/^[\u{1F1E6}-\u{1F1FF}]{2}/u)?.[0] || label;
const toSmallCaps = value => value.toLowerCase().replace(/[a-z]/g, ch => 'ᴀʙᴄᴅᴇғɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ'[ch.charCodeAt(0) - 97] || ch);

const SOURCE_TAGS = [
  [/\b(?:bluray|bd)?\s*remux\b/i, 'BluRay REMUX'],
  [/\b(?:uhd\s*)?blu-?ray\b|\bbdrip\b|\bbrrip\b/i, 'BluRay'],
  [/\bweb-?dl\b/i, 'WEB-DL'],
  [/\bwebrip\b/i, 'WEBRip'],
  [/\bhdtv\b/i, 'HDTV'],
  [/\bhdrip\b/i, 'HDRip'],
  [/\bdvdrip\b/i, 'DVDRip'],
  [/\bdvdscr\b/i, 'DVDScr'],
  [/\b(?:hdcam|camrip|cam)\b/i, 'CAM'],
  [/\b(?:hdts|telesync|tsrip|hd-?tc|telecine)\b/i, 'TS']
];
const CODEC_TAGS = [
  [/\b(?:hevc|x265|h\.?265)\b/i, 'HEVC'],
  [/\bav1\b/i, 'AV1'],
  [/\b(?:avc|x264|h\.?264)\b/i, 'AVC']
];

const MEDIA_SPEC_MATCHERS = [
  [/\b(?:bluray|bd)?\s*remux\b/i, 'REMUX'],
  [/\b(?:uhd\s*)?blu-?ray\b|\bbdrip\b|\bbrrip\b/i, 'BluRay'],
  [/\bweb-?dl\b/i, 'WEB-DL'],
  [/\bwebrip\b/i, 'WEBRip'],
  [/\bimax\b/i, 'IMAX'],
  [/\b(?:dovi|dolby[\s._-]*vision)\b|\bdv\b/i, 'Dolby Vision'],
  [/\bhdr10(?:\+(?!\w)|plus\b)/i, 'HDR10+'],
  [/\bhdr(?:10)?\b/i, 'HDR'],
  [/\bav1\b/i, 'AV1'],
  [/\b(?:hevc|x265|h\.?265)\b/i, 'HEVC'],
  [/\b(?:avc|x264|h\.?264)\b/i, 'AVC'],
  [/\b(?:10[\s._-]?bit|hi10p)\b/i, '10-bit'],
  [/\batmos\b/i, 'Atmos'],
  [/\btruehd\b/i, 'TrueHD'],
  [/\bdts[\s._-]?hd(?:[\s._-]?ma)?\b|\bdts[\s._-]?x\b/i, 'DTS-HD'],
  [/\bdts\b/i, 'DTS'],
  [/\b(?:ddp\b|dd\+(?!\w)|eac[\s._-]?3\b)/i, 'DD+'],
  [/\b(?:ac[\s._-]?3|dd[\s._-]?5[\s._-]?1)\b/i, 'AC3'],
  [/\bflac\b/i, 'FLAC'],
  [/\bopus\b/i, 'Opus'],
  [/\baac\b/i, 'AAC'],
  [/\b(?:hdcam|camrip|telesync|hdts|tsrip|hd-?tc|telecine)\b/i, 'CAM/TS']
];

/** Extrae solo especificaciones técnicas presentes de verdad en el nombre del release. */
export function extractMediaSpecs(rawName) {
  const title = clean(rawName);
  if (!title) return [];
  const specs = [];
  for (const [re, label] of MEDIA_SPEC_MATCHERS) {
    if (!re.test(title)) continue;
    if (label === 'BluRay' && specs.includes('REMUX')) continue;
    if (label === 'HDR' && specs.includes('HDR10+')) continue;
    if (label === 'DTS' && specs.includes('DTS-HD')) continue;
    specs.push(label);
  }
  return specs;
}

function extractFromRelease(rawName) {
  const title = clean(rawName);
  const qualityTag = SOURCE_TAGS.find(([re]) => re.test(title))?.[1] || '';
  const codecTag = CODEC_TAGS.find(([re]) => re.test(title))?.[1] || '';
  return { title, qualityTag, codecTag };
}

export const STREAM_STYLES = [
  'classic',
  'signature',
  'torrentio',
  'comet',
  'mediafusion',
  'stremthru',
  'jackettio',
  'knightcrawler',
  'torbox',
  'gdrive',
  'lightgdrive',
  'minimalgdrive',
  'prism',
  'tamtaro',
  'orion',
  'peerflix',
  'debridio'
];

const VALID_STREAM_STYLES = new Set(STREAM_STYLES);
export const isValidStreamStyle = value => VALID_STREAM_STYLES.has(value);

export const GITHUB_STREAM_DESIGNS = [
  { id: 'classic', label: 'Clásico · Original', repo: 'noe359866-code/streamflix-web123', group: 'own' },
  { id: 'signature', label: 'Signature · Diseño propio', repo: 'noe359866-code/streamflix-web123', group: 'own' },
  { id: 'torrentio', label: 'Torrentio · Scraper clásico', repo: 'TheBeastLT/torrentio-scraper', group: 'github' },
  { id: 'comet', label: 'Comet · Badges compactos', repo: 'g0ldyy/comet', group: 'github' },
  { id: 'mediafusion', label: 'MediaFusion · Tarjeta P2P', repo: 'mhdzumair/MediaFusion', group: 'github' },
  { id: 'stremthru', label: 'StremThru · Ficha estructurada', repo: 'MunifTanjim/stremthru', group: 'github' },
  { id: 'jackettio', label: 'Jackettio · Fila técnica', repo: 'arvida42/jackettio', group: 'github' },
  { id: 'knightcrawler', label: 'KnightCrawler · Limpio en bloques', repo: 'knightcrawler-stremio/knightcrawler', group: 'github' },
  { id: 'torbox', label: 'AIOStreams · TorBox', repo: 'Viren070/AIOStreams', group: 'github' },
  { id: 'gdrive', label: 'AIOStreams · GDrive Pro', repo: 'Viren070/AIOStreams', group: 'github' },
  { id: 'lightgdrive', label: 'AIOStreams · Light GDrive', repo: 'Viren070/AIOStreams', group: 'github' },
  { id: 'minimalgdrive', label: 'AIOStreams · Minimal GDrive', repo: 'Viren070/AIOStreams', group: 'github' },
  { id: 'prism', label: 'AIOStreams · Prism', repo: 'Viren070/AIOStreams', group: 'github' },
  { id: 'tamtaro', label: 'AIOStreams · Tamtaro Editorial', repo: 'Viren070/AIOStreams', group: 'github' },
  { id: 'orion', label: 'Orion · Espacial compacto', repo: 'gorlev/orion-stremio-addon', group: 'github' },
  { id: 'peerflix', label: 'Peerflix · Bandera en cabecera', repo: 'Sioro-Neoku/go-peerflix', group: 'github' },
  { id: 'debridio', label: 'Debridio · Barra de estado', repo: 'debridmediamanager/debrid-media-manager', group: 'github' }
];

export function signaturePresentation(item, { resolution, audio = [] } = {}) {
  const knownResolution = ['2160p', '1080p', '720p'].includes(resolution);
  const name = ['Magnetar', '✦ Signature', knownResolution ? resolution === '2160p' ? '4K' : resolution : ''].filter(Boolean).join(' · ');
  const badges = uniqueAudio(audio);
  const technical = [
    positive(item.size) ? `💾 ${gib(item.size)}` : '',
    positive(item.size) && positive(item.totalSize) && Number(item.totalSize) > Number(item.size) * 1.05 ? `📦 ${gib(item.totalSize)}` : '',
    hasSeeders(item.seeders) ? `🌱 ${Number(item.seeders)} seeders` : ''
  ].filter(Boolean).join('  ·  ');
  return {
    name,
    title: [
      clean(item.name) || 'Magnetar',
      badges.length ? `🔊 ${badges.join(' · ')}` : '',
      technical,
      clean(item.source) ? `↳ ${clean(item.source)} · P2P` : '↳ P2P'
    ].filter(Boolean).join('\n')
  };
}

export function formatStreamPresentation(item, { style = 'classic', resolution, audio = [] } = {}) {
  const mode = isValidStreamStyle(style) ? style : 'classic';
  if (mode === 'signature') return signaturePresentation(item, { resolution, audio });

  const badges = uniqueAudio(audio);
  const flags = badges.map(flagOnly);
  const plainLangs = badges.map(stripFlag).filter(Boolean);
  const { title: releaseTitle, qualityTag, codecTag } = extractFromRelease(item.name);
  const fallbackTitle = releaseTitle || 'Magnetar';
  const shortRes = resLabel(resolution);
  const fullRes = resRaw(resolution);
  const sizeGb = positive(item.size) ? gb(item.size) : '';
  const sizeGib = positive(item.size) ? gib(item.size) : '';
  const hasPack = positive(item.size) && positive(item.totalSize) && Number(item.totalSize) > Number(item.size) * 1.05;
  const packGb = hasPack ? gb(item.totalSize) : '';
  const packGib = hasPack ? gib(item.totalSize) : '';
  const seeds = hasSeeders(item.seeders) ? Number(item.seeders) : null;
  const src = clean(item.source);

  switch (mode) {
    case 'torrentio': {
      // TheBeastLT/torrentio-scraper: two-line name ("Addon\n4K") + release + 👤 💾 ⚙️ + flags
      const secondNameLine = shortRes || qualityTag;
      const stats = [
        seeds !== null ? `👤 ${seeds}` : '',
        sizeGb ? `💾 ${sizeGb}${packGb ? ` / 💾 ${packGb}` : ''}` : '',
        src ? `⚙️ ${src}` : ''
      ].filter(Boolean).join(' ');
      return {
        name: ['Magnetar', secondNameLine].filter(Boolean).join('\n'),
        title: [fallbackTitle, stats, badges.join(' / ')].filter(Boolean).join('\n')
      };
    }

    case 'comet': {
      // g0ldyy/comet: "[TORRENT🧲] Addon 1080p" + release + 💿 specs + 💾 👤 🔎 + flags
      const specs = [qualityTag, codecTag].filter(Boolean).join(' | ');
      const stats = [
        sizeGb ? `💾 ${sizeGb}${packGb ? ` (📦 ${packGb})` : ''}` : '',
        seeds !== null ? `👤 ${seeds}` : '',
        src ? `🔎 ${src}` : ''
      ].filter(Boolean).join(' ');
      return {
        name: ['[P2P🧲] Magnetar', fullRes || shortRes].filter(Boolean).join(' '),
        title: [fallbackTitle, specs ? `💿 ${specs}` : '', stats, badges.join(' · ')].filter(Boolean).join('\n')
      };
    }

    case 'mediafusion': {
      // mhdzumair/MediaFusion: "Addon 🧲 P2P 2160p" + 📺 🎞️ + 📦 👥 + 🌐 + 🔗
      const specs = [qualityTag ? `📺 ${qualityTag}` : '', codecTag ? `🎞️ ${codecTag}` : ''].filter(Boolean).join(' ');
      const stats = [
        sizeGb ? `📦 ${sizeGb}${packGb ? ` / ${packGb}` : ''}` : '',
        seeds !== null ? `👥 ${seeds}` : ''
      ].filter(Boolean).join('  ');
      return {
        name: ['Magnetar', '🧲 P2P', fullRes ? fullRes.toUpperCase() : ''].filter(Boolean).join(' '),
        title: [
          specs,
          fallbackTitle,
          stats,
          plainLangs.length ? `🌐 ${plainLangs.join(' + ')}` : '',
          src ? `🔗 ${src}` : ''
        ].filter(Boolean).join('\n')
      };
    }

    case 'stremthru': {
      // MunifTanjim/stremthru: 3-line name ("[P2P]\nAddon\n4K") + 💿 🎞️ + 💾 📦 👤 + 🌐 + 🔍 + 📄
      const specs = [qualityTag ? `💿 ${qualityTag}` : '', codecTag ? `🎞️ ${codecTag}` : ''].filter(Boolean).join(' ');
      const stats = [
        sizeGb ? (packGb ? `💾 ${sizeGb} 📦 ${packGb}` : `📦 ${sizeGb}`) : '',
        seeds !== null ? `👤 ${seeds}` : ''
      ].filter(Boolean).join(' ');
      return {
        name: ['[P2P]', 'Magnetar', shortRes].filter(Boolean).join('\n'),
        title: [
          specs,
          stats,
          badges.length ? `🌐 ${badges.join(' ')}` : '',
          src ? `🔍 ${src}` : '',
          `📄 ${fallbackTitle}`
        ].filter(Boolean).join('\n')
      };
    }

    case 'jackettio': {
      // arvida42/jackettio: "[P2P] Addon 1080p" + release + compact 💾 👥 ⚙️ flags
      const stats = [
        sizeGb ? `💾${sizeGb}${packGb ? `/${packGb}` : ''}` : '',
        seeds !== null ? `👥${seeds}` : '',
        src ? `⚙️${src}` : '',
        ...badges
      ].filter(Boolean).join(' ');
      return {
        name: ['[P2P] Magnetar', fullRes || shortRes].filter(Boolean).join(' '),
        title: [fallbackTitle, stats].filter(Boolean).join('\n')
      };
    }

    case 'knightcrawler': {
      // knightcrawler-stremio/knightcrawler: lowercase brand + resolution line, clean stacked lines
      const tech = [
        sizeGb ? `💾 ${sizeGb}${packGb ? ` (pack ${packGb})` : ''}` : '',
        seeds !== null ? `👤 ${seeds}` : '',
        src ? `🧭 ${src}` : ''
      ].filter(Boolean).join(' · ');
      return {
        name: ['torrent-pro', shortRes || qualityTag].filter(Boolean).join('\n'),
        title: [fallbackTitle, tech, badges.join(' / ')].filter(Boolean).join('\n')
      };
    }

    case 'torbox': {
      // Viren070/AIOStreams (TorBox preset): explicit labeled key-value rows
      const sizePart = [
        sizeGib ? `Size: ${sizeGib}${packGib ? ` / ${packGib}` : ''}` : '',
        seeds !== null ? `Seeders: ${seeds}` : '',
        src ? `Source: ${src}` : ''
      ].filter(Boolean).join(' | ');
      return {
        name: `[P2P] Magnetar${fullRes ? ` (${fullRes})` : ''}`,
        title: [
          qualityTag || shortRes ? `Quality: ${[qualityTag, shortRes, codecTag].filter(Boolean).join(' · ')}` : '',
          `Name: ${fallbackTitle}`,
          sizePart,
          plainLangs.length ? `Languages: ${plainLangs.join(', ')}` : ''
        ].filter(Boolean).join('\n')
      };
    }

    case 'gdrive': {
      // Viren070/AIOStreams (GDrive preset): "[P2P] Addon 4K" + 🎥 🎞️ + 📦 👥 🔍 + 🌎 + 📁
      const specs = [qualityTag ? `🎥 ${qualityTag}` : '', codecTag ? `🎞️ ${codecTag}` : ''].filter(Boolean).join(' ');
      const stats = [
        sizeGb ? `📦 ${sizeGb}${packGb ? ` / ${packGb}` : ''}` : '',
        seeds !== null ? `👥 ${seeds}` : '',
        src ? `🔍 ${src}` : ''
      ].filter(Boolean).join(' ');
      return {
        name: ['[P2P] Magnetar', fullRes || shortRes].filter(Boolean).join(' '),
        title: [
          specs,
          stats,
          badges.length ? `🌎 ${badges.join(' | ')}` : '',
          `📁 ${fallbackTitle}`
        ].filter(Boolean).join('\n')
      };
    }

    case 'lightgdrive': {
      // Viren070/AIOStreams (LightGDrive preset): bullet-separated clean metadata
      const specs = [qualityTag ? `🎥 ${qualityTag}` : '', codecTag ? `🎞️ ${codecTag}` : ''].filter(Boolean).join(' • ');
      const stats = [
        sizeGb ? `📦 ${sizeGb}${packGb ? ` / ${packGb}` : ''}` : '',
        seeds !== null ? `🌱 ${seeds}` : '',
        src ? `🔍 ${src}` : ''
      ].filter(Boolean).join(' • ');
      return {
        name: ['[P2P] Magnetar', shortRes].filter(Boolean).join(' '),
        title: [
          `📁 ${fallbackTitle}`,
          specs,
          stats,
          badges.length ? `🌐 ${badges.join(' / ')}` : ''
        ].filter(Boolean).join('\n')
      };
    }

    case 'minimalgdrive': {
      // Viren070/AIOStreams (MinimalisticGDrive): resolution icon badge + ultra-minimal lines
      const resIcon = resolution === '2160p' ? '✨ 4K' : resolution === '1080p' ? '🧿 1080p' : resolution === '720p' ? '💿 720p' : '🎞️ P2P';
      const stats = [
        sizeGb ? `📦 ${sizeGb}${packGb ? ` / ${packGb}` : ''}` : '',
        seeds !== null ? `🌱 ${seeds}` : '',
        src || ''
      ].filter(Boolean).join(' • ');
      return {
        name: [resIcon, qualityTag ? qualityTag.toUpperCase() : 'MAGNETAR'].filter(Boolean).join('\n'),
        title: [
          fallbackTitle,
          stats,
          badges.length ? `🌎 ${badges.join(' • ')}` : ''
        ].filter(Boolean).join('\n')
      };
    }

    case 'prism': {
      // Viren070/AIOStreams (Prism preset): expressive resolution header + status footer
      const header = resolution === '2160p' ? '🔥 4K UHD' : resolution === '1080p' ? '🚀 FHD 1080p' : resolution === '720p' ? '💿 HD 720p' : '🎞️ P2P';
      const specs = [
        qualityTag ? `🎥 ${qualityTag}` : '',
        codecTag ? `🎞️ ${codecTag}` : '',
        badges.length ? `🗣️ ${badges.join(' / ')}` : ''
      ].filter(Boolean).join(' ');
      const stats = [
        sizeGb ? `📦 ${sizeGb}${packGb ? ` / ${packGb}` : ''}` : '',
        seeds !== null ? `🌱 ${seeds}` : '',
        src ? `📡 ${src}` : ''
      ].filter(Boolean).join(' ');
      return {
        name: header,
        title: [
          `🎬 ${fallbackTitle}`,
          specs,
          stats,
          '⚠️ P2P · 🔍 Magnetar'
        ].filter(Boolean).join('\n')
      };
    }

    case 'tamtaro': {
      // Viren070/AIOStreams (Tamtaro preset): editorial unicode glyphs (✎, ▣, ◈, ⇄, ⛉, smallcaps)
      const headRes = resolution === '2160p' ? '4K' : resolution ? resolution.toUpperCase() : 'P2P';
      const nameLines = [`${headRes} ⁽ᵖ²ᵖ⁾`, qualityTag ? `〈${qualityTag}〉` : ''].filter(Boolean).join('\n');
      const stats = [
        sizeGb ? `${hasPack ? '❖' : '◈'} ${sizeGb}${packGb ? ` / ${packGb}` : ''}` : '',
        seeds !== null ? `⇄ ${seeds}` : ''
      ].filter(Boolean).join(' · ');
      const smallLangs = plainLangs.map(toSmallCaps).join(' · ');
      return {
        name: nameLines,
        title: [
          `✎ ${fallbackTitle}`,
          codecTag ? `▣ ${codecTag}` : '',
          stats,
          ['⛉ Magnetar', src].filter(Boolean).join(' · '),
          smallLangs ? `✓ ${smallLangs}` : ''
        ].filter(Boolean).join('\n')
      };
    }

    case 'orion': {
      // gorlev/orion-stremio-addon: "🪐 Magnetar 📺 4K" + release + 💾 👤 🎥 + 👂 ☁️
      const stats = [
        sizeGb ? `💾 ${sizeGb}${packGb ? ` (${packGb})` : ''}` : '',
        seeds !== null ? `👤 ${seeds}` : '',
        codecTag ? `🎥 ${codecTag.toLowerCase()}` : ''
      ].filter(Boolean).join(' ');
      const footer = [
        badges.length ? `👂 ${badges.join(' · ')}` : '',
        src ? `☁️ ${src}` : ''
      ].filter(Boolean).join(' ');
      return {
        name: ['🪐 Magnetar', shortRes ? `📺 ${shortRes}` : ''].filter(Boolean).join(' '),
        title: [fallbackTitle, stats, footer].filter(Boolean).join('\n')
      };
    }

    case 'peerflix': {
      // Sioro-Neoku/go-peerflix & Peerflix Stremio: flag in stream name + 👤 💾 🌐
      const leadFlag = flags[0] && flags[0] !== badges[0] ? flags[0] : '🧲';
      const stats = [
        seeds !== null ? `👤 ${seeds}` : '',
        sizeGb ? `💾 ${sizeGb}${packGb ? ` (pack ${packGb})` : ''}` : '',
        src ? `🌐 ${src}` : ''
      ].filter(Boolean).join(' ');
      return {
        name: ['Magnetar', leadFlag, shortRes].filter(Boolean).join(' '),
        title: [
          fallbackTitle,
          badges.length > 1 ? `🔊 ${badges.join(' · ')}` : '',
          stats
        ].filter(Boolean).join('\n')
      };
    }

    case 'debridio': {
      // Debridio / DMM community style: "[P2P ⚡]\nMagnetar 1080p" + ⚡ 📺 💾 👤 ⚙️ + 🌐 flags
      const stats = [
        '⚡ P2P',
        shortRes ? `📺 ${shortRes}` : '',
        sizeGb ? `💾 ${sizeGb}${packGb ? ` / ${packGb}` : ''}` : '',
        seeds !== null ? `👤 ${seeds}` : '',
        src ? `⚙️ ${src}` : ''
      ].filter(Boolean).join(' ');
      return {
        name: `[P2P ⚡]\n${['Magnetar', fullRes || shortRes].filter(Boolean).join(' ')}`,
        title: [
          fallbackTitle,
          stats,
          badges.length ? `🌐 ${badges.join(' | ')}` : ''
        ].filter(Boolean).join('\n')
      };
    }

    default: {
      const sizeLabel = sizeGb ? `💾 ${sizeGb}${packGb ? ` (pack ${packGb})` : ''}` : '';
      const metaLine = [
        badges.length ? `🔊 ${badges.join(' · ')}` : '',
        src ? `⚡ ${src}` : '',
        seeds !== null ? `👤 ${seeds}` : '',
        sizeLabel
      ].filter(Boolean).join('  |  ');
      return {
        name: 'Magnetar',
        title: [clean(item.name), metaLine].filter(Boolean).join('\n')
      };
    }
  }
}
