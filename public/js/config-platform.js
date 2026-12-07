(() => {
  const names = { aiostreams: 'AIOStreams', nuvio: 'Nuvio', skystream: 'SkyStream', wuplay: 'WuPlay', stremio: 'Stremio' };
  const gate = document.querySelector('#platform-gate');
  const content = document.querySelector('#configuration-content');
  const next = document.querySelector('#platform-continue');
  const install = document.querySelector('#install');
  const heading = document.querySelector('#install-title');
  const instructions = document.querySelector('#platform-instructions');
  const intro = heading.nextElementSibling;
  const jump = document.querySelector('.topbar .top-link');
  const copy = document.querySelector('#copy');
  let platform = '';
  const languageIndex = () => ['es','en','pt','fr'].indexOf(window.configI18n.locale);
  const message = translations => translations[languageIndex()] || translations[0];
  function render() {
    const name = names[platform];
    if (!name) return;
    document.querySelector('#current-platform').textContent = name;
    heading.textContent = message([`Instalar en ${name}`,`Install in ${name}`,`Instalar no ${name}`,`Installer dans ${name}`]);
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
      instructions.textContent = message(['Pulsa «Añadir a Stremio» o copia el enlace HTTPS del manifiesto.', 'Click “Add to Stremio” or copy the HTTPS manifest link.', 'Clique em “Adicionar ao Stremio” ou copie o link HTTPS do manifesto.', 'Cliquez sur « Ajouter à Stremio » ou copiez le lien HTTPS du manifeste.']);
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
    render();
    if (focus) {
      const title = content.querySelector('h1');
      title.tabIndex = -1;
      title.focus();
    }
  }
  document.querySelectorAll('[name="platform"]').forEach(input => {
    input.addEventListener('change', () => { platform = input.value; next.disabled = false; });
  });
  next.addEventListener('click', () => {
    if (!names[platform]) return;
    try { localStorage.setItem('torrent-pro-platform', platform); } catch { /* Optional. */ }
    showSettings();
  });
  document.querySelector('#change-platform').addEventListener('click', () => {
    gate.hidden = false;
    content.hidden = true;
    jump.hidden = true;
    document.querySelector(`[name="platform"][value="${platform}"]`)?.focus();
  });
  jump.hidden = true;
  try {
    const saved = localStorage.getItem('torrent-pro-platform');
    if (Object.hasOwn(names, saved)) {
      platform = saved;
      document.querySelector(`[name="platform"][value="${platform}"]`).checked = true;
      next.disabled = false;
      showSettings(false);
    }
  } catch { /* New visitors choose a platform first. */ }
  window.addEventListener('config-locale-change', render);
})();
