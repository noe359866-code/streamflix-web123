    const form = document.querySelector('#config');
    const status = document.querySelector('#status');
    const display = document.querySelector('#url');
    const install = document.querySelector('#install');
    const copy = document.querySelector('#copy');
    let loadError = '';
    const regionSelect = document.querySelector('#region');
    const regionCodes = `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(/\s+/);
    try {
      const regionNames = new Intl.DisplayNames([window.configI18n.locale], { type: 'region' });
      regionSelect.innerHTML = [...regionCodes].sort((a, b) => regionNames.of(a).localeCompare(regionNames.of(b), 'es')).map(code => `<option value="${code}">${regionNames.of(code)} (${code})</option>`).join('');
      regionSelect.value = 'NI';
    } catch { /* queda Nicaragua como opción segura en navegadores sin Intl.DisplayNames */ }
    const languagePresets = {
      all: ['latino', 'castellano', 'espanol', 'ingles', 'frances', 'portugues', 'portugues-br', 'aleman', 'italiano', 'japones', 'coreano', 'ruso', 'chino',
        'turco', 'arabe', 'polaco', 'hungaro', 'tailandes', 'holandes', 'sueco', 'danes', 'noruego',
        'finlandes', 'griego', 'hebreo', 'ucraniano', 'rumano', 'checo', 'tamil', 'hindi', 'unknown'],
      tamil: ['tamil'],
      hindi: ['hindi'],
      spanish: ['latino', 'castellano', 'espanol'],
      latino: ['latino'],
      castellano: ['castellano'],
      espanol: ['espanol'],
      ingles: ['ingles'],
      frances: ['frances'],
      portugues: ['portugues'],
      'portugues-br': ['portugues-br'],
      aleman: ['aleman'],
      italiano: ['italiano'],
      japones: ['japones'],
      coreano: ['coreano'],
      ruso: ['ruso'],
      chino: ['chino'],
      turco: ['turco'],
      arabe: ['arabe'],
      polaco: ['polaco'],
      hungaro: ['hungaro'],
      tailandes: ['tailandes'],
      holandes: ['holandes'],
      sueco: ['sueco'],
      danes: ['danes'],
      noruego: ['noruego'],
      finlandes: ['finlandes'],
      griego: ['griego'],
      hebreo: ['hebreo'],
      ucraniano: ['ucraniano'],
      rumano: ['rumano'],
      checo: ['checo'],
      unknown: ['unknown']
    };
    const validStreamStyles = [
      'classic', 'signature', 'torrentio', 'comet', 'mediafusion', 'stremthru', 'jackettio',
      'knightcrawler', 'torbox', 'gdrive', 'lightgdrive', 'minimalgdrive', 'prism', 'tamtaro',
      'orion', 'peerflix', 'debridio'
    ];
    const debridServices = [
      { id: 'realdebrid', name: 'Real-Debrid', credential: 'apiKey', probe: false },
      { id: 'alldebrid', name: 'AllDebrid', credential: 'apiKey', probe: false },
      { id: 'premiumize', name: 'Premiumize', credential: 'apiKey', probe: true },
      { id: 'torbox', name: 'TorBox', credential: 'apiKey', probe: true },
      { id: 'debridlink', name: 'Debrid-Link', credential: 'apiKey', probe: false },
      { id: 'offcloud', name: 'OffCloud', credential: 'apiKey', probe: true },
      { id: 'easydebrid', name: 'EasyDebrid', credential: 'apiKey', probe: true },
      { id: 'debrider', name: 'Debrider', credential: 'apiKey', probe: true },
      { id: 'torrin', name: 'Torrin', credential: 'apiKey', probe: true },
      { id: 'putio', name: 'Put.io', credential: 'oauthToken', probe: false, experimental: true },
      { id: 'seedr', name: 'Seedr', credential: 'emailPassword', probe: false, experimental: true },
      { id: 'pikpak', name: 'PikPak', credential: 'usernamePassword', probe: false, experimental: true }
    ];
    const debridCredentialLabels = {
      apiKey: 'Clave API', oauthToken: 'Token OAuth',
      emailPassword: 'Correo: contraseña', usernamePassword: 'Usuario: contraseña'
    };
    const t = text => window.configI18n?.t ? window.configI18n.t(text) : text;

    // Base64URL sobre UTF-8: para ASCII produce exactamente los mismos bytes que
    // btoa(JSON.stringify(config)), y con claves con acentos o «€» no lanza
    // InvalidCharacterError ni genera Latin-1 que el servidor leería corrupto.
    const bytesToBinary = bytes => {
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return binary;
    };
    function encodeConfigToken(config) {
      const json = JSON.stringify(config);
      const base64 = typeof TextEncoder === 'function'
        ? btoa(bytesToBinary(new TextEncoder().encode(json)))
        : btoa(unescape(encodeURIComponent(json)));
      return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    function decodeConfigToken(raw) {
      const token = String(raw).replace(/-/g, '+').replace(/_/g, '/');
      const binary = atob(token + '='.repeat((4 - token.length % 4) % 4));
      const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
      const json = typeof TextDecoder === 'function'
        ? new TextDecoder('utf-8').decode(bytes)
        : decodeURIComponent(escape(binary));
      return JSON.parse(json);
    }
    // Misma regla que isValidDebridCredential en addon/debrid.js: mejor avisar aquí
    // que generar un enlace cuyo manifiesto el servidor rechazará con 400.
    function validDebridCredential(service, raw) {
      const value = raw.trim();
      if (!value || value.length > 512 || /[\s\u0000-\u001f\u007f]/.test(value)) return false;
      if (service.credential === 'emailPassword' || service.credential === 'usernamePassword') {
        const separator = value.indexOf(':');
        return separator > 0 && separator < value.length - 1;
      }
      return true;
    }
    const debridContainer = document.querySelector('#debrid-services');
    for (const service of debridServices) {
      const box = document.createElement('div');
      box.className = 'debrid-service';
      const choice = document.createElement('label');
      choice.className = 'choice';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.name = 'debrid-enabled';
      checkbox.value = service.id;
      const copy = document.createElement('span');
      copy.className = 'choice-copy';
      const title = document.createElement('strong');
      title.textContent = service.name;
      const hint = document.createElement('small');
      hint.textContent = `${service.probe ? 'Comprueba la caché antes de resolver' : 'Sin sonda de caché: solo enlaces inmediatos'}${service.experimental ? ' · experimental' : ''}`;
      copy.append(title, hint);
      choice.append(checkbox, copy);
      const keyLabel = document.createElement('label');
      keyLabel.className = 'debrid-key-label';
      const keyText = document.createTextNode(t(debridCredentialLabels[service.credential]));
      keyLabel.append(keyText);
      const keyInput = document.createElement('input');
      keyInput.type = 'password';
      keyInput.name = 'debrid-key';
      keyInput.dataset.service = service.id;
      keyInput.autocomplete = 'off';
      keyInput.spellcheck = false;
      keyInput.maxLength = 600; // permite pegar y ver el aviso si supera el máximo de 512
      keyInput.setAttribute('aria-label', `${service.name} — ${t(debridCredentialLabels[service.credential])}`);
      keyLabel.append(keyInput);
      box.append(choice, keyLabel);
      box.dataset.credential = service.credential;
      service.ui = { box, hint, keyText, keyInput, checkbox };
      debridContainer.append(box);
    }
    function translateDebridCards() {
      for (const service of debridServices) {
        if (!service.ui) continue;
        const { hint, keyText, keyInput, checkbox } = service.ui;
        hint.textContent = t(`${service.probe ? 'Comprueba la caché antes de resolver' : 'Sin sonda de caché: solo enlaces inmediatos'}${service.experimental ? ' · experimental' : ''}`);
        keyText.textContent = t(debridCredentialLabels[service.credential]);
        keyInput.setAttribute('aria-label', `${service.name} — ${t(debridCredentialLabels[service.credential])}`);
        keyInput.setAttribute('data-original-aria-label', `${service.name} — ${debridCredentialLabels[service.credential]}`);
        checkbox.closest('.debrid-service')?.toggleAttribute('data-credential-invalid', checkbox.checked && keyInput.value.trim() !== '' && !validDebridCredential(service, keyInput.value));
      }
    }
    function selectedDebrid() {
      const entries = [];
      for (const service of debridServices) {
        const enabled = form.querySelector(`[name="debrid-enabled"][value="${service.id}"]`)?.checked;
        const apiKey = form.querySelector(`[name="debrid-key"][data-service="${service.id}"]`)?.value.trim() || '';
        if (enabled && apiKey) entries.push({ service: service.id, apiKey, name: service.name });
      }
      return entries;
    }
    const parts = location.pathname.split('/').filter(Boolean);
    if (parts.length === 2 && parts[1] === 'configure') {
      try {
        const config = decodeConfigToken(parts[0]);
        if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Configuración inválida');
        if (validStreamStyles.includes(config.streamStyle)) document.querySelector('#stream-style').value = config.streamStyle;
        if (regionCodes.includes(config.region)) regionSelect.value = config.region;
        const savedLanguages = config.languages;
        const restoredLanguages = config.languageVersion === undefined && Array.isArray(savedLanguages) && savedLanguages.includes('portugues') && !savedLanguages.includes('portugues-br')
          ? [...savedLanguages, 'portugues-br'] : savedLanguages;
        for (const name of ['qualities', 'languages']) {
          const values = name === 'languages' ? restoredLanguages : config[name];
          if (Array.isArray(values)) form.querySelectorAll(`[name="${name}"]`).forEach(el => el.checked = values.includes(el.value));
        }
        if (Array.isArray(config.debrid)) {
          for (const entry of config.debrid) {
            if (!entry || typeof entry !== 'object') continue;
            const keyInput = form.querySelector(`[name="debrid-key"][data-service="${entry.s}"]`);
            const enabled = form.querySelector(`[name="debrid-enabled"][value="${entry.s}"]`);
            if (keyInput && enabled && typeof entry.k === 'string') { keyInput.value = entry.k; enabled.checked = true; }
          }
        }
        if (['seeders', 'quality'].includes(config.sort)) document.querySelector('#sort').value = config.sort;
        if (Number.isInteger(config.limit) && config.limit >= 1 && config.limit <= 100) {
          const limit = document.querySelector('#limit');
          if (![...limit.options].some(option => Number(option.value) === config.limit)) limit.add(new Option(String(config.limit), String(config.limit)));
          limit.value = String(config.limit);
        }
        window.torrentProRestoredConfiguration = true;
        // Con claves debrid restauradas, el token sale de la barra de direcciones:
        // la página conserva los valores en los campos y el enlace generado, pero la
        // clave deja de quedar en historial, capturas y referrers. Recargar la página
        // ya no restaurará esta configuración.
        if (Array.isArray(config.debrid) && config.debrid.some(entry => entry && typeof entry.k === 'string' && entry.k.trim())) {
          try { history.replaceState(null, '', '/configure'); } catch { /* sin History API usable */ }
        }
      } catch {
        loadError = 'No se pudo leer la configuración anterior; se muestran los valores predeterminados.';
      }
    }
    function selected(name) {
      return [...form.querySelectorAll(`[name="${name}"]:checked`)].map(el => el.value);
    }
    function updatePresetState(languages) {
      const selectedLanguages = new Set(languages);
      const presetName = Object.keys(languagePresets).find(name => {
        const preset = languagePresets[name];
        return preset.length === selectedLanguages.size && preset.every(value => selectedLanguages.has(value));
      });
      document.querySelector('#language-preset').value = presetName || 'custom';
    }
    function update() {
      const config = {
        region: regionSelect.value,
        qualities: selected('qualities'),
        languages: selected('languages'),
        languageVersion: 2,
        sort: document.querySelector('#sort').value,
        limit: Number(document.querySelector('#limit').value)
      };
      const style = document.querySelector('#stream-style').value;
      if (style !== 'classic' && validStreamStyles.includes(style)) config.streamStyle = style;
      const debrid = selectedDebrid();
      const debridWithinLimit = debrid.length <= 3;
      const debridFormatValid = debrid.every(entry => validDebridCredential(debridServices.find(s => s.id === entry.service), entry.apiKey));
      const debridValid = debridWithinLimit && debridFormatValid;
      translateDebridCards();
      if (debrid.length) config.debrid = debrid.map(entry => ({ s: entry.service, k: entry.apiKey }));
      for (const card of document.querySelectorAll('[data-style-pick]')) {
        card.setAttribute('aria-pressed', String(card.dataset.stylePick === style));
      }
      if (typeof window.renderPlatformStreamPreview === 'function') window.renderPlatformStreamPreview(style, config);
      else {
        document.querySelector('#stream-preview-name').textContent = style === 'signature' ? 'Torrent Pro · ✦ Signature · 1080p' : 'Torrent Pro';
        document.querySelector('#stream-preview-description').textContent = style === 'signature'
          ? 'Sintel (2010) 1080p\n🔊 🇲🇽 Latino\n💾 2.40 GiB  ·  🌱 125 seeders\n↳ Demo · P2P'
          : 'Sintel (2010) 1080p\n🔊 🇲🇽 Latino  |  ⚡ Demo  |  👤 125  |  💾 2.40 GB';
      }
      const valid = config.qualities.length && config.languages.length && debridValid;
      status.textContent = !debridWithinLimit
        ? t('Elige como máximo 3 servicios debrid.')
        : !debridFormatValid
          ? t('Revisa la credencial debrid: máximo 512 caracteres, sin espacios; en Seedr y PikPak usa usuario:contraseña.')
          : t(valid ? loadError : 'Elige al menos una calidad y un idioma.');
      copy.disabled = !valid;
      install.setAttribute('aria-disabled', String(!valid));
      updatePresetState(config.languages);
      for (const button of document.querySelectorAll('[data-audio-preset]')) {
        const preset = languagePresets[button.dataset.audioPreset];
        button.setAttribute('aria-pressed', String(preset.length === config.languages.length && preset.every(value => config.languages.includes(value))));
      }
      document.querySelector('#summary-region').textContent = regionSelect.selectedOptions[0]?.textContent || config.region;
      document.querySelector('#summary-quality').textContent = config.qualities.map(q => q === 'other' ? window.configI18n.t('Otra') : q === '2160p' ? '4K' : q).join(' · ') || window.configI18n.t('Sin seleccionar');
      document.querySelector('#summary-language').textContent = config.languages.length ? window.configI18n.t('{n} idiomas seleccionados').replace('{n}', config.languages.length) : window.configI18n.t('Sin seleccionar');
      document.querySelector('#summary-results').textContent = `${config.limit} ${window.configI18n.t('máx.')} · ${window.configI18n.t(config.sort === 'seeders' ? 'Más seeders' : 'Mayor calidad')}`;
      document.querySelector('#summary-debrid').textContent = debrid.length ? debrid.map(entry => entry.name).join(' · ') : window.configI18n.t('Ninguno');
      document.querySelector('#language-count').textContent = window.configI18n.t('{n} seleccionados').replace('{n}', config.languages.length);

      if (!valid) {
        display.textContent = '';
        install.removeAttribute('href');
        return;
      }
      const token = encodeConfigToken(config);
      const url = new URL(`/${token}/manifest.json`, location.origin).href;
      display.textContent = url;
      install.href = url.replace(/^https?:/, 'stremio:');
    }
    form.addEventListener('change', () => { loadError = ''; update(); });
    debridContainer.addEventListener('input', () => { loadError = ''; update(); });
    form.addEventListener('submit', event => event.preventDefault());
    document.querySelector('#language-preset').addEventListener('change', event => {
      const preset = languagePresets[event.currentTarget.value];
      if (!preset) return;
      for (const input of form.querySelectorAll('[name="languages"]')) input.checked = preset.includes(input.value);
      loadError = '';
      update();
    });
    function selectGeneratedLink() {
      try {
        const selection = window.getSelection?.();
        if (!selection || typeof document.createRange !== 'function' || !display.textContent) return;
        const range = document.createRange();
        range.selectNodeContents(display);
        selection.removeAllRanges();
        selection.addRange(range);
      } catch { /* selección opcional */ }
    }
    function legacyCopy(text) {
      if (typeof document.execCommand !== 'function' || !document.body) return false;
      const field = document.createElement('textarea');
      field.value = text;
      field.setAttribute('readonly', '');
      field.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
      document.body.append(field);
      field.select();
      field.setSelectionRange(0, field.value.length);
      try { return document.execCommand('copy') === true; }
      catch { return false; }
      finally { field.remove(); }
    }
    copy.addEventListener('click', async () => {
      const value = display.textContent;
      if (!value || copy.disabled) return;
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard API no disponible');
        await navigator.clipboard.writeText(value);
        status.textContent = t('Enlace copiado.');
        return;
      } catch { /* contexto no seguro o permiso denegado: probar respaldo local */ }
      if (legacyCopy(value)) {
        status.textContent = t('Enlace copiado.');
        return;
      }
      selectGeneratedLink();
      status.textContent = t('No se pudo copiar; selecciona el enlace y cópialo manualmente.');
    });
    for (const button of document.querySelectorAll('[data-audio-preset]')) button.addEventListener('click', () => {
      const preset = document.querySelector('#language-preset');
      preset.value = button.dataset.audioPreset;
      preset.dispatchEvent(new Event('change', { bubbles: true }));
    });
    for (const card of document.querySelectorAll('[data-style-pick]')) card.addEventListener('click', () => {
      const select = document.querySelector('#stream-style');
      select.value = card.dataset.stylePick;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const languageSearch = document.querySelector('#language-search');
    languageSearch.addEventListener('input', () => {
      const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      const query = normalize(languageSearch.value);
      if (query) document.querySelector('#manual-languages').open = true;
      let visible = 0;
      for (const choice of document.querySelectorAll('.language-grid .choice')) {
        choice.hidden = !normalize(choice.textContent).includes(query);
        if (!choice.hidden) visible++;
      }
      document.querySelector('#language-empty').hidden = visible > 0;
    });
    window.addEventListener('config-locale-change', () => {
      const savedRegion = regionSelect.value;
      try {
        const names = new Intl.DisplayNames([window.configI18n.locale], { type: 'region' });
        regionSelect.replaceChildren(...[...regionCodes].sort((a,b) => names.of(a).localeCompare(names.of(b), window.configI18n.locale)).map(code => new Option(`${names.of(code)} (${code})`, code)));
        regionSelect.value = savedRegion;
      } catch { /* Keep existing region options when Intl is unavailable. */ }
      translateDebridCards();
      update();
      languageSearch.dispatchEvent(new Event('input'));
    });
    // Al volver con Atrás/Adelante desde bfcache los campos conservan su estado,
    // pero puede haber cambiado el idioma o quedar un aviso/URL desincronizado.
    window.addEventListener('pageshow', event => { if (event.persisted) update(); });
    translateDebridCards();
    update();
