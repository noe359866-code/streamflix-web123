(() => {
  const names = { aiostreams: 'AIOStreams', nuvio: 'Nuvio', skystream: 'SkyStream', wuplay: 'WuPlay', stremio: 'Stremio' };
  const platformOrder = ['stremio', 'aiostreams', 'nuvio', 'skystream', 'wuplay'];
  const gate = document.querySelector('#platform-gate');
  const content = document.querySelector('#configuration-content');
  const next = document.querySelector('#platform-continue');
  const install = document.querySelector('#install');
  const heading = document.querySelector('#install-title');
  const instructions = document.querySelector('#platform-instructions');
  const intro = heading.nextElementSibling;
  const jump = document.querySelector('.topbar .top-link');
  const copy = document.querySelector('#copy');
  const previewContainer = document.querySelector('#signature-preview');
  const previewStage = document.querySelector('#platform-stream-stage');
  const previewBadge = document.querySelector('#preview-platform-badge');
  const nextLabel = document.querySelector('#platform-continue-label');
  const styleRepoEl = document.querySelector('#stream-style-repo');
  const styleDescEl = document.querySelector('#stream-style-description');
  let platform = '';
  let previewMode = 'selected';

  const languageIndex = () => {
    const idx = ['es', 'en', 'pt', 'fr'].indexOf(window.configI18n?.locale);
    return idx >= 0 ? idx : 0;
  };
  const message = translations => translations[languageIndex()] || translations[0];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  // Etiqueta del botón de continuar: siempre gestionada por JS (fuera del traductor automático).
  function refreshContinueLabel() {
    if (!nextLabel) return;
    const name = names[platform];
    nextLabel.textContent = name
      ? message([`Continuar con ${name}`, `Continue with ${name}`, `Continuar com ${name}`, `Continuer avec ${name}`])
      : message(['Continuar', 'Continue', 'Continuar', 'Continuer']);
  }

  const audioBadgeMap = {
    latino: '🇲🇽 Latino', castellano: '🇪🇸 Castellano', espanol: '🇪🇸 Español', ingles: '🇬🇧 Inglés',
    frances: '🇫🇷 Francés', portugues: '🇵🇹 Portugués', 'portugues-br': '🇧🇷 Portugués BR',
    aleman: '🇩🇪 Alemán', italiano: '🇮🇹 Italiano', japones: '🇯🇵 Japonés', coreano: '🇰🇷 Coreano',
    ruso: '🇷🇺 Ruso', chino: '🇨🇳 Chino', turco: '🇹🇷 Turco', arabe: '🇸🇦 Árabe', polaco: '🇵🇱 Polaco',
    hungaro: '🇭🇺 Húngaro', tailandes: '🇹🇭 Tailandés', holandes: '🇳🇱 Holandés', sueco: '🇸🇪 Sueco',
    danes: '🇩🇰 Danés', noruego: '🇳🇴 Noruego', finlandes: '🇫🇮 Finlandés', griego: '🇬🇷 Griego',
    hebreo: '🇮🇱 Hebreo', ucraniano: '🇺🇦 Ucraniano', rumano: '🇷🇴 Rumano', checo: '🇨🇿 Checo',
    tamil: '🇮🇳 Tamil', hindi: '🇮🇳 Hindi'
  };

  const styleCatalog = {
    classic: {
      repo: 'noe359866-code/streamflix-web123',
      desc: [
        'Formato clásico en dos líneas con audio, fuente, seeders y peso separados por barras.',
        'Classic two-line format separating audio, source, seeders and file size with pipes.',
        'Formato clássico em duas linhas com áudio, fonte, seeders e tamanho separados por barras.',
        'Format classique sur deux lignes séparant audio, source, seeders et taille.'
      ]
    },
    signature: {
      repo: 'noe359866-code/streamflix-web123',
      desc: [
        'Signature propio de Magnetar: cabecera con resolución, audio aparte y datos técnicos en GiB.',
        'Magnetar Signature: resolution header, dedicated audio line and technical stats in GiB.',
        'Signature próprio do Magnetar: cabeçalho com resolução, linha de áudio e dados em GiB.',
        'Signature Magnetar : en-tête avec résolution, ligne audio dédiée et données en GiB.'
      ]
    },
    torrentio: {
      repo: 'TheBeastLT/torrentio-scraper',
      desc: [
        'Inspirado en Torrentio: nombre en dos líneas con resolución y fila clásica 👤 💾 ⚙️ con banderas.',
        'Inspired by Torrentio: two-line name with resolution and classic 👤 💾 ⚙️ stats row.',
        'Inspirado no Torrentio: nome em duas linhas com resolução e linha clássica 👤 💾 ⚙️.',
        'Inspiré de Torrentio : nom sur deux lignes avec résolution et ligne 👤 💾 ⚙️.'
      ]
    },
    comet: {
      repo: 'g0ldyy/comet',
      desc: [
        'Inspirado en Comet: etiqueta [P2P🧲] en cabecera, línea de vídeo 💿 y metadatos compactos.',
        'Inspired by Comet: [P2P🧲] header badge, 💿 video specs line and compact metadata.',
        'Inspirado no Comet: selo [P2P🧲] no cabeçalho, linha de vídeo 💿 e metadados compactos.',
        'Inspiré de Comet : badge [P2P🧲] en tête, ligne vidéo 💿 et métadonnées compactes.'
      ]
    },
    mediafusion: {
      repo: 'mhdzumair/MediaFusion',
      desc: [
        'Inspirado en MediaFusion: cabecera con 🧲 P2P y bloques claros con 📺, 📦, 👥, 🌐 y 🔗.',
        'Inspired by MediaFusion: 🧲 P2P header and structured 📺, 📦, 👥, 🌐, 🔗 rows.',
        'Inspirado no MediaFusion: cabeçalho 🧲 P2P e blocos claros com 📺, 📦, 👥, 🌐 e 🔗.',
        'Inspiré de MediaFusion : en-tête 🧲 P2P et lignes structurées 📺, 📦, 👥, 🌐, 🔗.'
      ]
    },
    stremthru: {
      repo: 'MunifTanjim/stremthru',
      desc: [
        'Inspirado en StremThru: nombre apilado en 3 líneas y ficha técnica con 💿, 📦, 🌐, 🔍 y 📄.',
        'Inspired by StremThru: 3-line stacked name and structured 💿, 📦, 🌐, 🔍, 📄 spec sheet.',
        'Inspirado no StremThru: nome empilhado em 3 linhas e ficha técnica com 💿, 📦, 🌐, 🔍 e 📄.',
        'Inspiré de StremThru : nom empilé sur 3 lignes et fiche technique 💿, 📦, 🌐, 🔍, 📄.'
      ]
    },
    jackettio: {
      repo: 'arvida42/jackettio',
      desc: [
        'Inspirado en Jackettio: ultra directo en dos líneas con 💾, 👥, ⚙️ y banderas juntas.',
        'Inspired by Jackettio: ultra-direct two-line layout with compact 💾, 👥, ⚙️ and flags.',
        'Inspirado no Jackettio: layout direto em duas linhas com 💾, 👥, ⚙️ e bandeiras.',
        'Inspiré de Jackettio : deux lignes directes avec 💾, 👥, ⚙️ et drapeaux groupés.'
      ]
    },
    knightcrawler: {
      repo: 'knightcrawler-stremio/knightcrawler',
      desc: [
        'Inspirado en KnightCrawler: marca minimalista en minúsculas y bloques limpios por línea.',
        'Inspired by KnightCrawler: lowercase minimalist brand and clean stacked metadata.',
        'Inspirado no KnightCrawler: marca minimalista em minúsculas e blocos limpos por linha.',
        'Inspiré de KnightCrawler : marque minimaliste en minuscules et lignes épurées.'
      ]
    },
    torbox: {
      repo: 'Viren070/AIOStreams',
      desc: [
        'Preset TorBox de AIOStreams: campos explícitos Quality, Name, Size, Seeders y Languages.',
        'AIOStreams TorBox preset: explicit labeled Quality, Name, Size, Seeders and Languages rows.',
        'Preset TorBox do AIOStreams: campos explícitos Quality, Name, Size, Seeders e Languages.',
        'Préréglage TorBox d’AIOStreams : champs explicites Quality, Name, Size, Seeders et Languages.'
      ]
    },
    gdrive: {
      repo: 'Viren070/AIOStreams',
      desc: [
        'Preset GDrive Pro de AIOStreams: ficha completa con 🎥, 🎞️, 📦, 👥, 🔍, 🌎 y archivo 📁.',
        'AIOStreams GDrive Pro preset: complete card with 🎥, 🎞️, 📦, 👥, 🔍, 🌎 and 📁 filename.',
        'Preset GDrive Pro do AIOStreams: ficha completa com 🎥, 🎞️, 📦, 👥, 🔍, 🌎 e 📁.',
        'Préréglage GDrive Pro d’AIOStreams : fiche complète 🎥, 🎞️, 📦, 👥, 🔍, 🌎 et 📁.'
      ]
    },
    lightgdrive: {
      repo: 'Viren070/AIOStreams',
      desc: [
        'Preset Light GDrive de AIOStreams: lectura ligera separada por puntos medios (•).',
        'AIOStreams Light GDrive preset: airy bullet-separated (•) technical rows.',
        'Preset Light GDrive do AIOStreams: leitura leve separada por pontos médios (•).',
        'Préréglage Light GDrive d’AIOStreams : lecture légère séparée par des puces (•).'
      ]
    },
    minimalgdrive: {
      repo: 'Viren070/AIOStreams',
      desc: [
        'Preset Minimalistic GDrive de AIOStreams: icono de resolución grande y solo lo esencial.',
        'AIOStreams Minimalistic GDrive preset: prominent resolution badge and essentials only.',
        'Preset Minimalistic GDrive do AIOStreams: ícone de resolução em destaque e só o essencial.',
        'Préréglage Minimalistic GDrive d’AIOStreams : badge de résolution et essentiel uniquement.'
      ]
    },
    prism: {
      repo: 'Viren070/AIOStreams',
      desc: [
        'Preset Prism de AIOStreams: cabecera expresiva (🔥 4K UHD / 🚀 FHD) y pie de estado P2P.',
        'AIOStreams Prism preset: expressive resolution header (🔥 4K UHD / 🚀 FHD) and P2P footer.',
        'Preset Prism do AIOStreams: cabeçalho expressivo (🔥 4K UHD / 🚀 FHD) e rodapé P2P.',
        'Préréglage Prism d’AIOStreams : en-tête expressif (🔥 4K UHD / 🚀 FHD) et pied P2P.'
      ]
    },
    tamtaro: {
      repo: 'Viren070/AIOStreams',
      desc: [
        'Preset Tamtaro de AIOStreams: tipografía editorial con glifos Unicode (✎, ▣, ◈, ⇄, ⛉) y versalitas.',
        'AIOStreams Tamtaro preset: editorial Unicode glyphs (✎, ▣, ◈, ⇄, ⛉) and small-caps audio.',
        'Preset Tamtaro do AIOStreams: tipografia editorial com glifos Unicode (✎, ▣, ◈, ⇄, ⛉).',
        'Préréglage Tamtaro d’AIOStreams : glyphes éditoriaux Unicode (✎, ▣, ◈, ⇄, ⛉) et petites capitales.'
      ]
    },
    orion: {
      repo: 'gorlev/orion-stremio-addon',
      desc: [
        'Inspirado en Orion Stremio Addon: cabecera espacial 🪐 📺 y resumen técnico con 💾, 👤, 🎥, 👂 y ☁️.',
        'Inspired by Orion Stremio Addon: 🪐 📺 header with compact 💾, 👤, 🎥, 👂 and ☁️ details.',
        'Inspirado no Orion Stremio Addon: cabeçalho 🪐 📺 e resumo técnico com 💾, 👤, 🎥, 👂 e ☁️.',
        'Inspiré d’Orion Stremio Addon : en-tête 🪐 📺 et résumé technique 💾, 👤, 🎥, 👂, ☁️.'
      ]
    },
    peerflix: {
      repo: 'Sioro-Neoku/go-peerflix',
      desc: [
        'Inspirado en Peerflix: bandera del idioma principal junto a la resolución en el título.',
        'Inspired by Peerflix: primary audio flag right next to the resolution in the stream header.',
        'Inspirado no Peerflix: bandeira do idioma principal ao lado da resolução no cabeçalho.',
        'Inspiré de Peerflix : drapeau audio principal à côté de la résolution en en-tête.'
      ]
    },
    debridio: {
      repo: 'debridmediamanager/debrid-media-manager',
      desc: [
        'Inspirado en Debridio / DMM: etiqueta [P2P ⚡] superior y barra de estado con 📺, 💾, 👤 y ⚙️.',
        'Inspired by Debridio / DMM: top [P2P ⚡] status tag and single-line 📺, 💾, 👤, ⚙️ bar.',
        'Inspirado no Debridio / DMM: selo [P2P ⚡] no topo e barra de status com 📺, 💾, 👤 e ⚙️.',
        'Inspiré de Debridio / DMM : badge [P2P ⚡] en haut et barre d’état 📺, 💾, 👤, ⚙️.'
      ]
    }
  };

  const toSmallCaps = value => value.toLowerCase().replace(/[a-z]/g, ch => 'ᴀʙᴄᴅᴇғɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ'[ch.charCodeAt(0) - 97] || ch);
  const stripFlag = label => label.replace(/^[\u{1F1E6}-\u{1F1FF}]{2}\s*/u, '').trim();
  const flagOnly = label => label.match(/^[\u{1F1E6}-\u{1F1FF}]{2}/u)?.[0] || label;

  function buildSampleStream(style, config) {
    const chosenQualities = Array.isArray(config?.qualities) && config.qualities.length ? config.qualities : ['1080p'];
    const resolution = chosenQualities.includes('2160p') && config?.sort === 'quality'
      ? '2160p'
      : chosenQualities.includes('1080p')
        ? '1080p'
        : chosenQualities[0];
    const shortRes = resolution === '2160p' ? '4K' : ['1080p', '720p'].includes(resolution) ? resolution : '';
    const fullRes = ['2160p', '1080p', '720p'].includes(resolution) ? resolution : '';
    const qualityTag = resolution === '2160p' ? 'BluRay REMUX' : 'BluRay';
    const codecTag = resolution === '2160p' ? 'HEVC' : 'AVC';
    const chosenLangs = (Array.isArray(config?.languages) ? config.languages : ['latino']).filter(l => audioBadgeMap[l]);
    const badges = (chosenLangs.length ? chosenLangs.slice(0, 2) : ['latino']).map(l => audioBadgeMap[l]);
    const flags = badges.map(flagOnly);
    const plainLangs = badges.map(stripFlag);
    const releaseTitle = `Sintel (2010) ${fullRes || '1080p'} ${qualityTag} ${codecTag === 'HEVC' ? 'x265' : 'x264'}`;
    const sizeGb = resolution === '2160p' ? '6.80 GB' : resolution === '720p' ? '1.15 GB' : '2.40 GB';
    const sizeGib = resolution === '2160p' ? '6.33 GiB' : resolution === '720p' ? '1.07 GiB' : '2.40 GiB';
    const seeds = 125;
    const src = 'Demo';

    switch (style) {
      case 'signature':
        return {
          name: ['Magnetar', '✦ Signature', shortRes].filter(Boolean).join(' · '),
          title: [releaseTitle, `🔊 ${badges.join(' · ')}`, `💾 ${sizeGib}  ·  🌱 ${seeds} seeders`, `↳ ${src} · P2P`].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      case 'torrentio':
        return {
          name: ['Magnetar', shortRes || qualityTag].filter(Boolean).join('\n'),
          title: [releaseTitle, `👤 ${seeds} 💾 ${sizeGb} ⚙️ ${src}`, badges.join(' / ')].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      case 'comet':
        return {
          name: ['[P2P🧲] Magnetar', fullRes || shortRes].filter(Boolean).join(' '),
          title: [releaseTitle, `💿 ${qualityTag} | ${codecTag}`, `💾 ${sizeGb} 👤 ${seeds} 🔎 ${src}`, badges.join(' · ')].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      case 'mediafusion':
        return {
          name: ['Magnetar', '🧲 P2P', fullRes ? fullRes.toUpperCase() : ''].filter(Boolean).join(' '),
          title: [`📺 ${qualityTag} 🎞️ ${codecTag}`, releaseTitle, `📦 ${sizeGb}  👥 ${seeds}`, `🌐 ${plainLangs.join(' + ')}`, `🔗 ${src}`].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      case 'stremthru':
        return {
          name: ['[P2P]', 'Magnetar', shortRes].filter(Boolean).join('\n'),
          title: [`💿 ${qualityTag} 🎞️ ${codecTag}`, `📦 ${sizeGb} 👤 ${seeds}`, `🌐 ${badges.join(' ')}`, `🔍 ${src}`, `📄 ${releaseTitle}`].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      case 'jackettio':
        return {
          name: ['[P2P] Magnetar', fullRes || shortRes].filter(Boolean).join(' '),
          title: [releaseTitle, `💾${sizeGb} 👥${seeds} ⚙️${src} ${badges.join(' ')}`].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      case 'knightcrawler':
        return {
          name: ['magnetar', shortRes || qualityTag].filter(Boolean).join('\n'),
          title: [releaseTitle, `💾 ${sizeGb} · 👤 ${seeds} · 🧭 ${src}`, badges.join(' / ')].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      case 'torbox':
        return {
          name: `[P2P] Magnetar${fullRes ? ` (${fullRes})` : ''}`,
          title: [
            `Quality: ${[qualityTag, shortRes, codecTag].filter(Boolean).join(' · ')}`,
            `Name: ${releaseTitle}`,
            `Size: ${sizeGib} | Seeders: ${seeds} | Source: ${src}`,
            `Languages: ${plainLangs.join(', ')}`
          ].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      case 'gdrive':
        return {
          name: ['[P2P] Magnetar', fullRes || shortRes].filter(Boolean).join(' '),
          title: [`🎥 ${qualityTag} 🎞️ ${codecTag}`, `📦 ${sizeGb} 👥 ${seeds} 🔍 ${src}`, `🌎 ${badges.join(' | ')}`, `📁 ${releaseTitle}`].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      case 'lightgdrive':
        return {
          name: ['[P2P] Magnetar', shortRes].filter(Boolean).join(' '),
          title: [`📁 ${releaseTitle}`, `🎥 ${qualityTag} • 🎞️ ${codecTag}`, `📦 ${sizeGb} • 🌱 ${seeds} • 🔍 ${src}`, `🌐 ${badges.join(' / ')}`].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      case 'minimalgdrive': {
        const resIcon = resolution === '2160p' ? '✨ 4K' : resolution === '1080p' ? '🧿 1080p' : resolution === '720p' ? '💿 720p' : '🎞️ P2P';
        return {
          name: `${resIcon}\n${qualityTag.toUpperCase()}`,
          title: [releaseTitle, `📦 ${sizeGb} • 🌱 ${seeds} • ${src}`, `🌎 ${badges.join(' • ')}`].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      }
      case 'prism': {
        const header = resolution === '2160p' ? '🔥 4K UHD' : resolution === '1080p' ? '🚀 FHD 1080p' : resolution === '720p' ? '💿 HD 720p' : '🎞️ P2P';
        return {
          name: header,
          title: [`🎬 ${releaseTitle}`, `🎥 ${qualityTag} 🎞️ ${codecTag} 🗣️ ${badges.join(' / ')}`, `📦 ${sizeGb} 🌱 ${seeds} 📡 ${src}`, '⚠️ P2P · 🔍 Magnetar'].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      }
      case 'tamtaro': {
        const headRes = resolution === '2160p' ? '4K' : resolution ? resolution.toUpperCase() : 'P2P';
        return {
          name: `${headRes} ⁽ᵖ²ᵖ⁾\n〈${qualityTag}〉`,
          title: [`✎ ${releaseTitle}`, `▣ ${codecTag}`, `◈ ${sizeGb} · ⇄ ${seeds}`, `⛉ Magnetar · ${src}`, `✓ ${plainLangs.map(toSmallCaps).join(' · ')}`].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      }
      case 'orion':
        return {
          name: ['🪐 Magnetar', shortRes ? `📺 ${shortRes}` : ''].filter(Boolean).join(' '),
          title: [releaseTitle, `💾 ${sizeGb} 👤 ${seeds} 🎥 ${codecTag.toLowerCase()}`, `👂 ${badges.join(' · ')} ☁️ ${src}`].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      case 'peerflix':
        return {
          name: ['Magnetar', flags[0] || '🧲', shortRes].filter(Boolean).join(' '),
          title: [releaseTitle, ...(badges.length > 1 ? [`🔊 ${badges.join(' · ')}`] : []), `👤 ${seeds} 💾 ${sizeGb} 🌐 ${src}`].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      case 'debridio':
        return {
          name: `[P2P ⚡]\n${['Magnetar', fullRes || shortRes].filter(Boolean).join(' ')}`,
          title: [releaseTitle, ['⚡ P2P', shortRes ? `📺 ${shortRes}` : '', `💾 ${sizeGb}`, `👤 ${seeds}`, `⚙️ ${src}`].filter(Boolean).join(' '), `🌐 ${badges.join(' | ')}`].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
      default:
        return {
          name: 'Magnetar',
          title: [`Sintel (2010) ${fullRes || '1080p'}`, `🔊 ${badges.join(' · ')}  |  ⚡ ${src}  |  👤 ${seeds}  |  💾 ${sizeGb}`].join('\n'),
          resolution: shortRes || 'P2P', sizeGb
        };
    }
  }

  function renderClientCard(targetPlatform, sample) {
    const safeName = esc(sample.name);
    const safeTitle = esc(sample.title);
    const singleLineName = esc(sample.name.replace(/\s*\n\s*/g, ' · '));
    const singleLineSub = esc(
      (sample.name !== 'Magnetar' ? `${sample.name.replace(/\s*\n\s*/g, ' · ')} · ` : '')
      + sample.title.replace(/\s*\n\s*/g, ' · ')
    );

    if (targetPlatform === 'stremio') {
      // Stremio Web / Desktop (Stremio/stremio-web Stream.tsx): left column name + pre-line description, right round play button.
      return `
        <article class="client-mock client-mock--stremio" data-client="stremio">
          <header class="client-mock__chrome">
            <span class="client-mock__dot"></span>
            <strong>Stremio</strong>
            <span class="client-mock__hint">${esc(message([' Selector de streams · P2P directo', ' Stream selector · Direct P2P', ' Seletor de streams · P2P direto', ' Sélecteur de flux · P2P direct']))}</span>
          </header>
          <div class="stremio-row">
            <div class="stremio-row__info">
              <div class="stremio-row__heading">
                <div class="stremio-row__name">${safeName}</div>
                <span class="stremio-row__flag">P2P</span>
              </div>
              <div class="stremio-row__desc">${safeTitle}</div>
            </div>
            <div class="stremio-row__play" aria-hidden="true">▶</div>
          </div>
        </article>`;
    }

    if (targetPlatform === 'aiostreams') {
      // AIOStreams (Viren070/AIOStreams version-list.tsx): rounded dark card, left play circle, pre-line name & description, ⋮ menu.
      return `
        <article class="client-mock client-mock--aiostreams" data-client="aiostreams">
          <header class="client-mock__chrome">
            <span class="client-mock__dot"></span>
            <strong>AIOStreams</strong>
            <span class="client-mock__hint">${esc(message([' Lista de versiones · Sin formatter externo', ' Versions picker · Raw addon output', ' Lista de versões · Saída direta do addon', ' Liste des versions · Sortie brute de l’addon']))}</span>
          </header>
          <div class="aio-card">
            <div class="aio-card__play" aria-hidden="true">▶</div>
            <div class="aio-card__body">
              <div class="aio-card__name">${safeName}</div>
              <div class="aio-card__desc">${safeTitle}</div>
            </div>
            <div class="aio-card__menu" aria-hidden="true">⋮</div>
          </div>
        </article>`;
    }

    if (targetPlatform === 'nuvio') {
      // Nuvio (NuvioMedia/NuvioMobile StreamCard.kt): Material 3 rounded 12dp card, 1-line bold label, multi-line subtitle, right addon icon + Magnetar caption.
      return `
        <article class="client-mock client-mock--nuvio" data-client="nuvio">
          <header class="client-mock__chrome">
            <span class="client-mock__dot"></span>
            <strong>Nuvio</strong>
            <span class="client-mock__hint">${esc(message([' Tarjeta Material 3 · Icono del addon a la derecha', ' Material 3 StreamCard · Right addon logo', ' Cartão Material 3 · Ícone do addon à direita', ' Carte Material 3 · Logo de l’addon à droite']))}</span>
          </header>
          <div class="nuvio-card">
            <div class="nuvio-card__main">
              <div class="nuvio-card__chips">
                <span class="nuvio-chip nuvio-chip--primary">${esc(sample.resolution)}</span>
                <span class="nuvio-chip">${esc(sample.sizeGb)}</span>
              </div>
              <div class="nuvio-card__label">${singleLineName}</div>
              <div class="nuvio-card__sub">${safeTitle}</div>
            </div>
            <div class="nuvio-card__addon">
              <img src="/images/magnetar-icon.png" alt="" width="28" height="28">
              <span>Magnetar</span>
            </div>
          </div>
        </article>`;
    }

    if (targetPlatform === 'skystream') {
      // SkyStream (akashdh11/skystream addon_sources_sheet.dart): Frosted glass sheet, TOP PICK, pills (4K, STREMIO, TORRENT, size, seeders), headline, 2-line collapsed subtitle, bottom-right Play pill.
      return `
        <article class="client-mock client-mock--skystream" data-client="skystream">
          <header class="client-mock__chrome">
            <span class="client-mock__dot"></span>
            <strong>SkyStream</strong>
            <span class="client-mock__hint">${esc(message([' Stremio Sources · Compacta saltos en 2 líneas', ' Stremio Sources · Collapses newlines to 2 lines', ' Stremio Sources · Compacta quebras em 2 linhas', ' Stremio Sources · Compacte sur 2 lignes']))}</span>
          </header>
          <div class="sky-sheet">
            <div class="sky-top-pick">TOP PICK</div>
            <div class="sky-row">
              <div class="sky-row__tags">
                <span class="sky-tag sky-tag--res">${esc(sample.resolution)}</span>
                <span class="sky-tag sky-tag--stremio">STREMIO</span>
                <span class="sky-tag sky-tag--torrent">TORRENT</span>
                <span class="sky-stat">${esc(sample.sizeGb)}</span>
                <span class="sky-stat">👥 125</span>
              </div>
              <div class="sky-row__headline">Magnetar</div>
              <div class="sky-row__sub">${singleLineSub}</div>
              <div class="sky-row__actions">
                <span class="sky-play-btn" aria-hidden="true">▶ Play</span>
              </div>
            </div>
          </div>
        </article>`;
    }

    // WuPlay (wuplayapp/wuplay-releases): Android TV focus card, D-pad highlighted border, crisp TV typography.
    return `
      <article class="client-mock client-mock--wuplay" data-client="wuplay">
        <header class="client-mock__chrome">
          <span class="client-mock__dot"></span>
          <strong>WuPlay · Android TV</strong>
          <span class="client-mock__hint">${esc(message([' Selector en TV · Foco de control remoto', ' Android TV picker · D-pad focus card', ' Seletor Android TV · Foco do controle', ' Sélecteur Android TV · Focus télécommande']))}</span>
        </header>
        <div class="wuplay-card">
          <div class="wuplay-card__badge">${esc(sample.resolution)}</div>
          <div class="wuplay-card__content">
            <div class="wuplay-card__name">${safeName}</div>
            <div class="wuplay-card__desc">${safeTitle}</div>
          </div>
          <div class="wuplay-card__cta" aria-hidden="true">▶</div>
        </div>
      </article>`;
  }

  function activeUserPlatform() {
    return names[platform] ? platform : 'stremio';
  }

  function renderStreamPreview(styleValue, config) {
    const style = styleCatalog[styleValue] ? styleValue : 'classic';
    const currentFormConfig = config || {
      qualities: [...document.querySelectorAll('[name="qualities"]:checked')].map(el => el.value),
      languages: [...document.querySelectorAll('[name="languages"]:checked')].map(el => el.value),
      sort: document.querySelector('#sort')?.value || 'seeders'
    };
    const sample = buildSampleStream(style, currentFormConfig);
    const meta = styleCatalog[style];
    if (styleRepoEl) styleRepoEl.textContent = `github.com/${meta.repo}`;
    if (styleDescEl) styleDescEl.textContent = message(meta.desc);

    const nameOut = document.querySelector('#stream-preview-name');
    const descOut = document.querySelector('#stream-preview-description');
    if (nameOut) nameOut.textContent = sample.name;
    if (descOut) descOut.textContent = sample.title;

    const userPlatform = activeUserPlatform();
    const targetTabLabel = document.querySelector('[data-preview-target="selected"]');
    if (targetTabLabel) {
      targetTabLabel.textContent = names[platform]
        ? message([`Tu app (${names[platform]})`, `Your app (${names[platform]})`, `Seu app (${names[platform]})`, `Votre app (${names[platform]})`])
        : message(['Tu app (Stremio)', 'Your app (Stremio)', 'Seu app (Stremio)', 'Votre app (Stremio)']);
    }

    for (const btn of document.querySelectorAll('[data-preview-target]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.previewTarget === previewMode));
    }

    if (!previewStage) return;
    if (previewMode === 'all') {
      previewContainer.dataset.previewPlatform = 'all';
      if (previewBadge) {
        previewBadge.textContent = message([
          'COMPARATIVA · LAS 5 PLATAFORMAS',
          'COMPARISON · ALL 5 PLATFORMS',
          'COMPARATIVO · AS 5 PLATAFORMAS',
          'COMPARATIF · LES 5 PLATEFORMES'
        ]);
      }
      const ordered = [userPlatform, ...platformOrder.filter(p => p !== userPlatform)];
      previewStage.innerHTML = ordered.map(p => renderClientCard(p, sample)).join('');
    } else {
      const target = previewMode === 'selected' ? userPlatform : (names[previewMode] ? previewMode : userPlatform);
      previewContainer.dataset.previewPlatform = target;
      if (previewBadge) {
        previewBadge.textContent = message([
          `VISTA REAL EN ${names[target].toUpperCase()}`,
          `LIVE VIEW IN ${names[target].toUpperCase()}`,
          `VISÃO REAL NO ${names[target].toUpperCase()}`,
          `APERÇU RÉEL DANS ${names[target].toUpperCase()}`
        ]);
      }
      previewStage.innerHTML = renderClientCard(target, sample);
    }
  }

  window.renderPlatformStreamPreview = renderStreamPreview;

  document.querySelectorAll('[data-preview-target]').forEach(btn => {
    btn.addEventListener('click', () => {
      previewMode = btn.dataset.previewTarget || 'selected';
      renderStreamPreview(document.querySelector('#stream-style')?.value || 'classic');
    });
  });

  function informationNeedsPriority() {
    const studio = window.magnetarPosterStudio?.getConfig();
    if (!studio?.managed || studio.displayMode !== 'both') return false;
    const offline = document.querySelector('#ratings-offline')?.checked === true;
    const legacyIncludeMeta = document.querySelector('#ratings-include-meta')?.checked === true;
    return !offline && (studio.infoEnabled === true || legacyIncludeMeta);
  }

  function render() {
    renderStreamPreview(document.querySelector('#stream-style')?.value || 'classic');
    const name = names[platform];
    if (!name) return;
    document.querySelector('#current-platform').textContent = name;
    heading.textContent = message([`Instalar en ${name}`, `Install in ${name}`, `Instalar no ${name}`, `Installer dans ${name}`]);
    intro.textContent = message([
      'Tus preferencias están incluidas en el enlace. Si las cambias, actualiza el addon en tu aplicación.',
      'Your preferences are included in the link. If you change them, update the addon in your app.',
      'Suas preferências estão incluídas no link. Se alterá-las, atualize o addon no aplicativo.',
      'Vos préférences sont incluses dans le lien. Après modification, mettez à jour l’extension dans votre application.'
    ]);
    // Only Stremio has a verified application URL scheme. Other clients receive HTTPS for manual import.
    install.hidden = platform !== 'stremio';
    if (platform === 'stremio') {
      install.textContent = window.configI18n.t('Añadir a Stremio');
      instructions.textContent = message([
        'Pulsa «Añadir a Stremio» y confirma la instalación para aplicar los cambios. Si quedan dos copias, elimina la anterior en Mis addons. También puedes copiar el enlace HTTPS.',
        'Click “Add to Stremio” and confirm installation to apply your changes. If two copies remain, remove the older one in My Addons. You can also copy the HTTPS link.',
        'Clique em “Adicionar ao Stremio” e confirme a instalação para aplicar as alterações. Se houver duas cópias, remova a anterior em Meus addons. Você também pode copiar o link HTTPS.',
        'Cliquez sur « Ajouter à Stremio » et confirmez l’installation pour appliquer les modifications. Si deux copies restent, supprimez l’ancienne dans Mes extensions. Vous pouvez aussi copier le lien HTTPS.'
      ]) + (informationNeedsPriority() ? ` ${message([
        'Para ver las puntuaciones de la ficha, coloca Magnetar por encima de Cinemeta en Mis addons y reinicia Stremio; el orden y los chips dependen del cliente.',
        'To see ratings on the details page, place Magnetar above Cinemeta in My Addons and restart Stremio; ordering and chips depend on the client.',
        'Para ver as pontuações na ficha, coloque o Magnetar acima do Cinemeta em Meus addons e reinicie o Stremio; a ordem e os chips dependem do cliente.',
        'Pour voir les notes sur la fiche, placez Magnetar au-dessus de Cinemeta dans Mes extensions et redémarrez Stremio ; l’ordre et les badges dépendent du client.'
      ])}` : '');
    } else if (platform === 'aiostreams') {
      instructions.textContent = message([
        'En AIOStreams, añade un addon personalizado usando el enlace HTTPS del manifiesto. Los packs gráficos y el formatter se configuran aparte; este enlace no los instala.',
        'In AIOStreams, add a custom addon using the HTTPS manifest link. Badge packs and the formatter are configured separately; this link does not install them.',
        'No AIOStreams, adicione um addon personalizado com o link HTTPS do manifesto. Os packs de badges e o formatter são configurados separadamente; este link não os instala.',
        'Dans AIOStreams, ajoutez une extension personnalisée avec le lien HTTPS du manifeste. Les badges et le formatter se configurent séparément ; ce lien ne les installe pas.'
      ]);
    } else {
      instructions.textContent = message([
        `Copia el enlace HTTPS del manifiesto. Si tu versión de ${name} permite importar addons compatibles con Stremio, pégalo en esa sección. Compatibilidad no verificada; los badges de Nuvio no se incluyen en este enlace.`,
        `Copy the HTTPS manifest link. If your ${name} version supports importing Stremio-compatible addons, paste it there. Compatibility is unverified; Nuvio badges are not included in this link.`,
        `Copie o link HTTPS do manifesto. Se sua versão do ${name} permitir importar addons compatíveis com Stremio, cole-o nessa seção. Compatibilidade não verificada; os badges do Nuvio não estão incluídos neste link.`,
        `Copiez le lien HTTPS du manifeste. Si votre version de ${name} permet d’importer des extensions compatibles Stremio, collez-le dans cette section. Compatibilité non vérifiée ; les badges Nuvio ne sont pas inclus.`
      ]);
    }
    copy.textContent = window.configI18n.t('Copiar enlace');
  }

  function showSettings(focus = true) {
    gate.hidden = true;
    content.hidden = false;
    jump.hidden = false;
    previewMode = 'selected';
    render();
    if (focus) {
      const title = content.querySelector('h1');
      title.tabIndex = -1;
      title.focus();
    }
  }

  document.querySelectorAll('[name="platform"]').forEach(input => {
    input.addEventListener('change', () => {
      platform = input.value;
      next.disabled = false;
      previewMode = 'selected';
      renderStreamPreview(document.querySelector('#stream-style')?.value || 'classic');
      refreshContinueLabel();
    });
  });

  next.addEventListener('click', () => {
    if (!names[platform]) return;
    try { localStorage.setItem('magnetar-platform', platform); } catch { /* Optional. */ }
    showSettings();
  });

  document.querySelector('#change-platform').addEventListener('click', () => {
    gate.hidden = false;
    content.hidden = true;
    jump.hidden = true;
    document.querySelector(`[name="platform"][value="${platform}"]`)?.focus();
    refreshContinueLabel();
  });

  jump.hidden = true;
  let saved = '';
  try { saved = localStorage.getItem('magnetar-platform'); } catch { /* almacenamiento opcional */ }
  // Una URL configurada se abre habitualmente desde «Configurar» en Stremio.
  // Conservamos una plataforma guardada y siempre se puede cambiar manualmente.
  const initialPlatform = Object.hasOwn(names, saved) ? saved : (window.torrentProRestoredConfiguration ? 'stremio' : '');
  if (initialPlatform) {
    platform = initialPlatform;
    document.querySelector(`[name="platform"][value="${platform}"]`).checked = true;
    next.disabled = false;
    showSettings(false);
  } else {
    renderStreamPreview(document.querySelector('#stream-style')?.value || 'classic');
  }
  window.addEventListener('config-locale-change', render);
  window.addEventListener('config-locale-change', refreshContinueLabel);
  document.querySelector('#config')?.addEventListener('change', render);
  document.querySelector('#config')?.addEventListener('input', render);
})();
