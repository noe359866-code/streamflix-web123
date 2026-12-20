/* UI locale is independent from the release audio filters. No external translation service. */
(() => {
  const rows = [
    ['Fuentes directas adicionales','Additional direct sources','Fontes diretas adicionais','Sources directes supplémentaires'],
    ['Se incluyen automáticamente en los modos combinados o directos cuando están configuradas. «Inglés» es una etiqueta; el audio no está verificado.','Included automatically in combined or direct modes when configured. “English” is a label; audio is not verified.','Incluídas automaticamente nos modos combinado ou direto quando configuradas. “Inglês” é uma etiqueta; o áudio não foi verificado.','Incluses automatiquement en modes combiné ou direct lorsqu’elles sont configurées. « Anglais » est une étiquette ; la langue audio n’est pas vérifiée.'],
    ['Configurada · reproducción sin comprobar','Configured · playback unverified','Configurada · reprodução não verificada','Configurée · lecture non vérifiée'],
    ['No configurada en el servidor','Not configured on the server','Não configurada no servidor','Non configurée sur le serveur'],
    ['Configurada para TMDb · falta TMDb para buscar con IMDb','Configured for TMDb · TMDb credentials needed for IMDb','Configurada para TMDb · faltam credenciais TMDb para IMDb','Configurée pour TMDb · identifiants TMDb requis pour IMDb'],
    ['No se pudo consultar la configuración','Could not check configuration','Não foi possível verificar a configuração','Impossible de vérifier la configuration'],
    ['Plataforma','Platform','Plataforma','Plateforme'],
    ['Ajustes','Settings','Ajustes','Réglages'],
    ['Instalación','Installation','Instalação','Installation'],
    ['Apoyar','Support','Apoiar','Soutenir'],
    ['Elige tu','Choose your','Escolha sua','Choisissez votre'],
    ['plataforma','platform','plataforma','plateforme'],
    ['Selecciona la aplicación donde vas a usar Magnetar.','Select the app where you’ll use Magnetar.','Selecione o aplicativo onde vai usar o Magnetar.','Sélectionnez l’application où vous utiliserez Magnetar.'],
    ['Continuar','Continue','Continuar','Continuer'],
    ['Puedes cambiar de plataforma más adelante.','You can change platforms later.','Você pode mudar de plataforma depois.','Vous pouvez changer de plateforme plus tard.'],
    ['Privacidad y uso','Privacy and use','Privacidade e uso','Confidentialité et utilisation'],
    ['Privacidad: al reproducir torrents P2P, otros participantes y rastreadores pueden ver tu dirección IP. Los servicios externos reciben tu conexión y pueden registrar actividad. Usa solo contenido que tengas derecho a reproducir.','When using P2P, peers and trackers may see your IP. External services may log activity. Only play content you have rights to.','No P2P, outros participantes e rastreadores podem ver seu IP. Serviços externos podem registrar atividades. Reproduza apenas conteúdo autorizado.','En P2P, les pairs et les trackers peuvent voir votre IP. Les services externes peuvent enregistrer votre activité. Ne lisez que des contenus autorisés.'],
    ['Un mensaje de la comunidad', 'A message from the community', 'Uma mensagem da comunidade', 'Un message de la communauté'],
    ['Apoya el proyecto en Ko-fi', 'Support the project on Ko-fi', 'Apoie o projeto no Ko-fi', 'Soutenez le projet sur Ko-fi'],
    ['Magnetar es gratuito, sin anuncios ni cuentas obligatorias. Si te resulta útil, puedes apoyarnos de forma totalmente opcional desde la web.', 'Magnetar is free, with no ads or mandatory accounts. If you find it useful, you can optionally support us here on the web.', 'Magnetar é gratuito, sem anúncios nem contas obrigatórias. Se for útil para você, pode nos apoiar de forma totalmente opcional aqui na web.', 'Magnetar est gratuit, sans publicité ni compte obligatoire. S’il vous est utile, vous pouvez nous soutenir de façon entièrement facultative sur le web.'],
    ['Invítame un café', 'Buy me a coffee', 'Me pague um café', 'Offrez-moi un café'],
    ['Secciones de configuración','Configuration sections','Seções de configuração','Sections de configuration'],
    ['Preferencias','Preferences','Preferências','Préférences'],
    ['Estilo','Style','Estilo','Style'],
    ['Instalar','Install','Instalar','Installer'],
    ['Selección rápida de audio','Quick audio selection','Seleção rápida de áudio','Sélection audio rapide'],
    ['Español latino','Latin American Spanish','Espanhol latino-americano','Espagnol latino-américain'],
    ['Inglés','English','Inglês','Anglais'],
    ['Elegir idiomas individualmente','Choose individual languages','Escolher idiomas individualmente','Choisir les langues individuellement'],
    ['Tu enlace se actualiza automáticamente','Your link updates automatically','Seu link é atualizado automaticamente','Votre lien se met à jour automatiquement'],
    ['Revisar e instalar','Review and install','Revisar e instalar','Vérifier et installer'],
    ['El sello de Magnetar','The Magnetar signature','A assinatura do Magnetar','La signature Magnetar'],
    ['Elige cómo se presentan los resultados, incluidos 15 diseños inspirados en proyectos reales de GitHub. Es independiente del tema de esta página.','Choose how results appear, including 15 designs inspired by real GitHub projects. Independent from this page theme.','Escolha como os resultados aparecem, incluindo 15 designs inspirados em projetos reais do GitHub. Independente do tema desta página.','Choisissez la présentation des résultats, dont 15 designs inspirés de projets GitHub réels, indépendante du thème de cette page.'],
    ['Proyectos de GitHub (15 diseños)','GitHub projects (15 designs)','Projetos do GitHub (15 designs)','Projets GitHub (15 designs)'],
    ['Diseños de proyectos de GitHub','GitHub project designs','Designs de projetos do GitHub','Designs de projets GitHub'],
    ['Clásico','Classic','Clássico','Classique'],
    ['Torrentio · Scraper clásico','Torrentio · Classic scraper','Torrentio · Scraper clássico','Torrentio · Scraper classique'],
    ['Comet · Badges compactos','Comet · Compact badges','Comet · Badges compactos','Comet · Badges compacts'],
    ['MediaFusion · Tarjeta P2P','MediaFusion · P2P card','MediaFusion · Cartão P2P','MediaFusion · Carte P2P'],
    ['StremThru · Ficha estructurada','StremThru · Structured spec','StremThru · Ficha estruturada','StremThru · Fiche structurée'],
    ['Jackettio · Fila técnica','Jackettio · Technical row','Jackettio · Linha técnica','Jackettio · Ligne technique'],
    ['KnightCrawler · Limpio en bloques','KnightCrawler · Clean stacked','KnightCrawler · Limpo em blocos','KnightCrawler · Blocs épurés'],
    ['Orion · Espacial compacto','Orion · Compact space','Orion · Espacial compacto','Orion · Spatial compact'],
    ['Peerflix · Bandera en cabecera','Peerflix · Header flag','Peerflix · Bandeira no topo','Peerflix · Drapeau en tête'],
    ['Debridio · Barra de estado','Debridio · Status bar','Debridio · Barra de status','Debridio · Barre d’état'],
    ['Solo muestra metadatos reales del release; no inventa puntuaciones, caché ni etiquetas ausentes. Se aplica a torrents P2P; los vídeos directos mantienen su formato.','Shows only verified release metadata; never invents scores, cache status or missing tags. Applies to P2P torrents; direct videos keep their format.','Exibe apenas metadados reais do release; não inventa pontuações, cache ou etiquetas ausentes. Aplica-se a torrents P2P; vídeos diretos mantêm seu formato.','Affiche uniquement les métadonnées réelles ; n’invente ni scores ni cache. S’applique aux torrents P2P ; les vidéos directes gardent leur format.'],
    ['Vista previa real por plataforma','True platform preview','Prévia real por plataforma','Aperçu réel par plateforme'],
    ['Simular cómo se ve en cada plataforma','Simulate how it looks on each platform','Simular como aparece em cada plataforma','Simuler le rendu sur chaque plateforme'],
    ['ASÍ SE VE DE VERDAD','TRUE CLIENT RENDERING','COMO APARECE DE VERDADE','RENDU RÉEL DU CLIENT'],
    ['Todas (5)','All (5)','Todas (5)','Toutes (5)'],
    ['Formato de resultados','Result format','Formato dos resultados','Format des résultats'],
    ['Clásico · Original','Classic · Original','Clássico · Original','Classique · Original'],
    ['Signature · Diseño propio','Signature · Our own design','Signature · Design próprio','Signature · Notre création'],
    ['Personaliza el diseño','Customize appearance','Personalize o visual','Personnaliser l’apparence'],
    ['Diseño de la página','Page design','Design da página','Style de la page'],
    ['Negro y rojo · Cinematográfico','Black and red · Cinematic','Preto e vermelho · Cinematográfico','Noir et rouge · Cinéma'],
    ['Azul profundo · Cristal','Deep blue · Glass','Azul profundo · Vidro','Bleu profond · Verre'],
    ['Verde natural · Suave','Natural green · Soft','Verde natural · Suave','Vert naturel · Doux'],
    ['Claro · Estilo editorial','Light · Editorial','Claro · Editorial','Clair · Éditorial'],
    ['Monoespaciado · Compacto','Monospace · Compact','Monoespaçado · Compacto','Chasse fixe · Compact'],
    ['Solo cambia esta página. No modifica el aspecto del addon en otras aplicaciones.','Only changes this page. It does not change the addon appearance in other apps.','Altera apenas esta página. Não muda a aparência do addon em outros aplicativos.','Modifie uniquement cette page, pas l’apparence de l’extension dans les autres applications.'],
    ['España, ES-ES','Spain, ES-ES','Espanha, ES-ES','Espagne, ES-ES'],
    ['Configurar Magnetar','Configure Magnetar','Configurar Magnetar','Configurer Magnetar'],
    ['Ir a instalar','Go to installation','Ir para instalação','Aller à l’installation'],
    ['Plataforma de destino','Target platform','Plataforma de destino','Plateforme cible'],
    ['Recomendado','Recommended','Recomendado','Recommandé'],
    ['Addon personalizado','Custom addon','Addon personalizado','Extension personnalisée'],
    ['Enlace del manifiesto','Manifest link','Link do manifesto','Lien du manifeste'],
    ['Importación manual','Manual import','Importação manual','Importation manuelle'],
    ['Instalación directa','Direct installation','Instalação direta','Installation directe'],
    ['Cambiar plataforma','Change platform','Alterar plataforma','Changer de plateforme'],
    ['Tu región','Your region','Sua região','Votre région'],
    ['País o región','Country or region','País ou região','Pays ou région'],
    ['Calidad','Quality','Qualidade','Qualité'],
    ['Se detecta a partir de las etiquetas del nombre del torrent.','Detected from tags in the torrent name.','Detectada pelas etiquetas no nome do torrent.','Détectée à partir des étiquettes du nom du torrent.'],
    ['Calidades aceptadas','Accepted qualities','Qualidades aceitas','Qualités acceptées'],
    ['Otra / desconocida','Other / unknown','Outra / desconhecida','Autre / inconnue'],
    ['Sin etiqueta de resolución','No resolution tag','Sem etiqueta de resolução','Sans indication de résolution'],
    ['Orden y cantidad','Order and limit','Ordem e quantidade','Ordre et quantité'],
    ['Ordenar por','Sort by','Ordenar por','Trier par'],
    ['Más seeders primero','Most seeders first','Mais seeders primeiro','Plus de seeders en premier'],
    ['Mayor calidad primero','Highest quality first','Maior qualidade primeiro','Meilleure qualité en premier'],
    ['Máximo de resultados','Maximum results','Máximo de resultados','Nombre maximal de résultats'],
    ['Tu configuración · En directo','Your setup · Live','Sua configuração · Ao vivo','Votre configuration · En direct'],
    ['Todo en su sitio.','Everything in place.','Tudo no seu lugar.','Tout est en place.'],
    ['El enlace se actualiza al cambiar tus preferencias.','The link updates as you change your preferences.','O link é atualizado quando você altera suas preferências.','Le lien se met à jour avec vos préférences.'],
    ['Región','Region','Região','Région'],['Calidades','Qualities','Qualidades','Qualités'],['Resultados','Results','Resultados','Résultats'],
    ['Tipo de resultados','Result types','Tipos de resultados','Types de résultats'],
    ['Torrents + HLS de FanPelis','Torrents + FanPelis HLS','Torrents + HLS do FanPelis','Torrents + HLS de FanPelis'],
    ['Solo torrents','Torrents only','Somente torrents','Torrents uniquement'],
    ['Solo enlaces directos','Direct links only','Somente links diretos','Liens directs uniquement'],
    ['Elige torrents, enlaces directos o ambos. Las fuentes directas opcionales requieren configuración del servidor.','Choose torrents, direct links, or both. Optional direct sources require server configuration.','Escolha torrents, links diretos ou ambos. Fontes diretas opcionais exigem configuração no servidor.','Choisissez les torrents, les liens directs ou les deux. Les sources directes facultatives nécessitent une configuration du serveur.'],
    ['Torrents, enlaces directos configurados y vídeos abiertos disponibles.','Torrents, configured direct links, and available open videos.','Torrents, links diretos configurados e vídeos abertos disponíveis.','Torrents, liens directs configurés et vidéos ouvertes disponibles.'],
    ['Omite HLS de FanPelis y otros enlaces de vídeo directo.','Excludes FanPelis HLS and other direct video links.','Exclui HLS do FanPelis e outros links diretos de vídeo.','Exclut le HLS de FanPelis et les autres liens vidéo directs.'],
    ['FanPelis y fuentes directas opcionales configuradas; sin torrents ni archivos abiertos.','FanPelis and configured optional direct sources; no torrents or open archives.','FanPelis e fontes diretas opcionais configuradas; sem torrents ou arquivos abertos.','FanPelis et sources directes facultatives configurées ; sans torrents ni archives ouvertes.'],
    ['Si el modo incluye torrents, sus fuentes se consultan automáticamente en conjunto; no eliges proveedores individuales.','When the selected mode includes torrents, all torrent sources are searched automatically; you do not choose individual providers.','Se o modo selecionado incluir torrents, todas as fontes serão consultadas automaticamente; você não escolhe provedores individuais.','Si le mode sélectionné inclut des torrents, toutes les sources sont interrogées automatiquement ; vous ne choisissez pas les fournisseurs individuellement.'],
    ['Todas las fuentes activas se consultan automáticamente. Tú solo eliges qué resultados recibir.','All active sources are searched automatically. You only choose which results to receive.','Todas as fontes ativas são consultadas automaticamente. Você só escolhe quais resultados receber.','Toutes les sources actives sont interrogées automatiquement. Choisissez simplement les résultats à recevoir.'],
    ['Idioma del audio','Audio language','Idioma do áudio','Langue audio'],
    ['Selecciona solo los idiomas que quieres ver. Un resultado con varios idiomas coincide si incluye al menos uno seleccionado.','Choose the languages you want. A multilingual result matches if it includes at least one selected language.','Escolha os idiomas desejados. Um resultado com vários idiomas corresponde se incluir pelo menos um selecionado.','Choisissez vos langues. Un résultat multilingue correspond s’il contient au moins une langue sélectionnée.'],
    ['Filtro rápido','Quick filter','Filtro rápido','Filtre rapide'],
    ['Todos los idiomas','All languages','Todos os idiomas','Toutes les langues'],
    ['Español · todos','Spanish · all variants','Espanhol · todas as variantes','Espagnol · toutes variantes'],
    ['Selección manual','Custom selection','Seleção manual','Sélection manuelle'],
    ['También puedes marcar varios idiomas abajo.','You can also select multiple languages below.','Você também pode selecionar vários idiomas abaixo.','Vous pouvez aussi sélectionner plusieurs langues ci-dessous.'],
    ['No hay idiomas que coincidan. Prueba con otro nombre.','No matching languages. Try another name.','Nenhum idioma encontrado. Tente outro nome.','Aucune langue correspondante. Essayez un autre nom.'],
    ['Idiomas de audio permitidos','Allowed audio languages','Idiomas de áudio permitidos','Langues audio autorisées'],
    ['Sin etiqueta','Untagged','Sem etiqueta','Sans indication'],
    ['El release no indica audio','Release does not specify audio','O release não indica áudio','La publication ne précise pas la langue audio'],
    ['Sin región indicada','No region specified','Sem região indicada','Sans région précisée'],
    ['El filtro usa etiquetas del release, no analiza el archivo. Las menciones de subtítulos no cuentan como idioma de audio. Los MP4 de Internet Archive no se filtran por idioma.','The filter uses release tags, not file analysis. Subtitle mentions do not count as audio languages. Internet Archive MP4s are not filtered by language.','O filtro usa etiquetas do release, não analisa o arquivo. Menções a legendas não contam como idioma de áudio. Os MP4 do Internet Archive não são filtrados por idioma.','Le filtre utilise les étiquettes sans analyser le fichier. Les sous-titres ne comptent pas comme langue audio. Les MP4 d’Internet Archive ne sont pas filtrés par langue.'],
    ['Instalar en Stremio','Install in Stremio','Instalar no Stremio','Installer dans Stremio'],
    ['Genera el enlace y ábrelo en Stremio. Si cambias estos ajustes más tarde, vuelve a instalar el addon.','Generate the link and open it in Stremio. Reinstall the addon if you change these settings later.','Gere o link e abra no Stremio. Reinstale o addon se alterar os ajustes depois.','Générez le lien et ouvrez-le dans Stremio. Réinstallez l’extension après toute modification.'],
    ['El tipo de resultados, los ajustes de idioma, calidad, orden y límite —y tu clave debrid si la añades— se codifican en el enlace. Trata ese enlace como una contraseña: quien lo tenga podrá usar tu cuenta debrid.','Result type, language, quality, sorting and limit settings —and your debrid key if you add one— are encoded in the link. Treat that link like a password: anyone who has it can use your debrid account.','O tipo de resultados, idioma, qualidade, ordem e limite —e sua chave debrid, se adicioná-la— são codificados no link. Trate esse link como uma senha: quem o tiver poderá usar sua conta debrid.','Le type de résultats, les réglages de langue, qualité, ordre et limite —et votre clé debrid si vous en ajoutez une— sont encodés dans le lien. Traitez ce lien comme un mot de passe : quiconque le détient peut utiliser votre compte debrid.'],
    ['Tu servicio debrid (opcional)','Your debrid service (optional)','Seu serviço debrid (opcional)','Votre service debrid (optionnel)'],
    ['Con servicios compatibles, Intelligent Debrid Search (IDS) comprueba hasta 100 torrents elegibles y prioriza los que tu servicio confirma en caché, respetando los filtros de idioma y calidad. Máximo 3 servicios.','With compatible services, Intelligent Debrid Search (IDS) checks up to 100 eligible torrents and prioritizes those your service confirms are cached, while respecting language and quality filters. Maximum 3 services.','Com serviços compatíveis, o Intelligent Debrid Search (IDS) verifica até 100 torrents elegíveis e prioriza os que o serviço confirma em cache, respeitando os filtros de idioma e qualidade. Máximo de 3 serviços.','Avec les services compatibles, Intelligent Debrid Search (IDS) vérifie jusqu’à 100 torrents éligibles et donne la priorité à ceux que votre service confirme en cache, tout en respectant les filtres de langue et de qualité. 3 services maximum.'],
    ['Los servicios con sonda buscan en una ventana de hasta 100 candidatos. Sin sonda, solo se intentan hasta 3 torrents del límite normal; cada intento puede añadir su magnet a tu nube y solo se usa si queda listo al instante. Tu clave solo viaja dentro de tu enlace de instalación: trátalo como una contraseña y no lo compartas.','Services with a cache probe search a window of up to 100 candidates. Without a probe, only up to 3 torrents within your normal limit are tried; each attempt may add its magnet to your cloud and is used only if ready immediately. Your key only travels inside your install link: treat it like a password and do not share it.','Os serviços com verificação de cache pesquisam uma janela de até 100 candidatos. Sem essa verificação, são tentados até 3 torrents dentro do limite normal; cada tentativa pode adicionar seu magnet à nuvem e só é usada se ficar pronta imediatamente. Sua chave viaja apenas no link de instalação: trate-o como uma senha e não o compartilhe.','Les services avec une sonde de cache recherchent parmi jusqu’à 100 candidats. Sans sonde, seuls 3 torrents au maximum dans la limite habituelle sont essayés ; chaque tentative peut ajouter son magnet à votre cloud et n’est utilisée que si elle est prête immédiatement. Votre clé ne voyage que dans votre lien d’installation : traitez-le comme un mot de passe et ne le partagez pas.'],
    ['Comprueba la caché antes de resolver','Checks cache before resolving','Verifica o cache antes de resolver','Vérifie le cache avant de résoudre'],
    ['Sin sonda de caché: solo enlaces inmediatos','No cache probe: instant links only','Sem sonda de cache: apenas links imediatos','Pas de sonde de cache : liens immédiats uniquement'],
    ['experimental','experimental','experimental','expérimental'],
    ['Sin sonda de caché: solo enlaces inmediatos · experimental','No cache probe: instant links only · experimental','Sem sonda de cache: apenas links imediatos · experimental','Pas de sonde de cache : liens immédiats uniquement · expérimental'],
    ['Clave API','API key','Chave de API','Clé API'],
    ['Token OAuth','OAuth token','Token OAuth','Token OAuth'],
    ['Correo: contraseña','Email: password','E-mail: senha','E-mail : mot de passe'],
    ['Usuario: contraseña','Username: password','Usuário: senha','Nom d’utilisateur : mot de passe'],
    ['Ninguno','None','Nenhum','Aucun'],
    ['Elige como máximo 3 servicios debrid.','Choose at most 3 debrid services.','Escolha no máximo 3 serviços debrid.','Choisissez au maximum 3 services debrid.'],
    ['Revisa la credencial debrid: máximo 512 caracteres, sin espacios; en Seedr y PikPak usa usuario:contraseña.','Check the debrid credential: up to 512 characters, no spaces; for Seedr and PikPak use username:password.','Revise a credencial debrid: no máximo 512 caracteres, sem espaços; no Seedr e PikPak use usuário:senha.','Vérifiez l’identifiant debrid : 512 caractères maximum, sans espaces ; pour Seedr et PikPak utilisez utilisateur:mot de passe.'],
    ['Añadir a Stremio','Add to Stremio','Adicionar ao Stremio','Ajouter à Stremio'],
    ['Copiar enlace','Copy link','Copiar link','Copier le lien'],
    ['Usa solo contenido que tengas derecho a reproducir. En BitTorrent, otros participantes pueden ver tu dirección IP.','Only use content you have the right to play. Other BitTorrent participants can see your IP address.','Use apenas conteúdo que você tem direito de reproduzir. Outros participantes do BitTorrent podem ver seu IP.','Utilisez uniquement des contenus que vous avez le droit de lire. Les autres participants BitTorrent peuvent voir votre adresse IP.'],
    ['Otra','Other','Outra','Autre'],['Sin seleccionar','Not selected','Não selecionado','Non sélectionné'],
    ['{n} idiomas seleccionados','{n} languages selected','{n} idiomas selecionados','{n} langues sélectionnées'],
    ['{n} seleccionados','{n} selected','{n} selecionados','{n} sélectionnées'],
    ['máx.','max.','máx.','max.'],['Más seeders','Most seeders','Mais seeders','Plus de seeders'],['Mayor calidad','Highest quality','Maior qualidade','Meilleure qualité'],
    ['Elige al menos una calidad y un idioma.','Choose at least one quality and one language.','Escolha pelo menos uma qualidade e um idioma.','Choisissez au moins une qualité et une langue.'],
    ['Enlace copiado.','Link copied.','Link copiado.','Lien copié.'],
    ['No se pudo copiar; selecciona el enlace y cópialo manualmente.','Could not copy; select the link and copy it manually.','Não foi possível copiar; selecione o link e copie manualmente.','Copie impossible ; sélectionnez le lien et copiez-le manuellement.'],
    ['No se pudo leer la configuración anterior; se muestran los valores predeterminados.','Previous configuration could not be read; showing defaults.','Não foi possível ler a configuração anterior; exibindo padrões.','Impossible de lire la configuration précédente ; valeurs par défaut affichées.'],
    ['Buscar idioma…','Search languages…','Buscar idioma…','Rechercher une langue…'],
    ['Idioma de la página','Page language','Idioma da página','Langue de la page'],
    ['Buscar idioma','Search languages','Buscar idioma','Rechercher une langue'],
    ['Región para el idioma del sello de comunidad','Region for the language of the community badge','Região para o idioma do selo da comunidade','Région pour la langue du badge communautaire'],
    ['La región adapta el idioma habitual del sello de comunidad; los catálogos se obtienen de Nuvio.','The region selects the usual language for the community badge; catalogs come from Nuvio.','A região adapta o idioma habitual do selo da comunidade; os catálogos vêm do Nuvio.','La région adapte la langue habituelle du badge communautaire ; les catalogues viennent de Nuvio.'],
    ['Aplicar un filtro rápido de idioma','Apply a quick language filter','Aplicar filtro rápido de idioma','Appliquer un filtre rapide de langue'],
    ['Español + Inglés','Spanish + English','Espanhol + Inglês','Espagnol + Anglais'],
    ['Restablecer valores','Reset defaults','Restaurar padrões','Réinitialiser'],
    ['Importar un enlace existente','Import an existing link','Importar um link existente','Importer un lien existant'],
    ['Cargar ajustes','Load settings','Carregar ajustes','Charger les réglages'],
    ['Pega tu enlace https://…/manifest.json o stremio://…','Paste your https://…/manifest.json or stremio://… link','Cole seu link https://…/manifest.json ou stremio://…','Collez votre lien https://…/manifest.json ou stremio://…'],
    ['Enlace de configuración existente','Existing configuration link','Link de configuração existente','Lien de configuration existant'],
    ['Ajustes importados desde el enlace.','Settings imported from link.','Ajustes importados do link.','Réglages importés depuis le lien.'],
    ['Valores restablecidos.','Defaults restored.','Valores restaurados.','Valeurs réinitialisées.'],
    ['No se pudo reconocer ese enlace de configuración.','Could not recognize that configuration link.','Não foi possível reconhecer esse link de configuração.','Impossible de reconnaître ce lien de configuration.'],
    ['Mostrar','Show','Mostrar','Afficher'],
    ['Ocultar','Hide','Ocultar','Masquer']
  ];
  const locales = ['es', 'en', 'pt', 'fr'];
  const dictionary = new Map(rows.map(row => [row[0], row]));
  let locale = 'es';
  try { const saved = localStorage.getItem('magnetar-ui-locale'); if (locales.includes(saved)) locale = saved; } catch { /* Storage is optional. */ }
  const t = text => dictionary.get(text)?.[locales.indexOf(locale)] ?? text;
  const originals = new WeakMap();
  function translate() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.parentElement.closest('script, style, #region, #summary-region, #summary-quality, #summary-language, #summary-results, #summary-debrid, #language-count, #status, #direct-source-telegram, #direct-source-youplex, #platform-instructions, #platform-continue-label, #current-platform, #stream-preview-name, #stream-preview-description, #platform-stream-stage, #preview-platform-badge, #stream-style-repo, #stream-style-description, [data-preview-target="selected"], .debrid-visibility-toggle')) continue;
      if (!originals.has(node)) originals.set(node, node.textContent);
      const original = originals.get(node);
      node.textContent = original.replace(original.trim(), t(original.trim()));
    }
    document.documentElement.lang = locale;
    document.title = t('Configurar Magnetar');
    document.querySelectorAll('[aria-label], [placeholder], optgroup[label]').forEach(el => {
      for (const attr of ['aria-label', 'placeholder', 'label']) {
        if (!el.hasAttribute(attr)) continue;
        const key = `data-original-${attr}`;
        if (!el.hasAttribute(key)) el.setAttribute(key, el.getAttribute(attr));
        el.setAttribute(attr, t(el.getAttribute(key)));
      }
    });
    const codes = ['es-MX','es-ES','es','en','fr','pt','pt-BR','de','it','ja','ko','ru','zh','tr','ar','pl','hu','th','nl','sv','da','no','fi','el','he','uk','ro','cs','ta','hi'];
    try {
      const names = new Intl.DisplayNames([locale], { type: 'language' });
      const labels = [...document.querySelectorAll('.language-grid .choice')];
      const presets = document.querySelector('#language-preset');
      codes.forEach((code, i) => {
        const input = labels[i].querySelector('input');
        // Preserve original regional meaning (generic Spanish/Portuguese) in every locale.
        const name = names.of(code);
        const strong = labels[i].querySelector('strong');
        if (!strong.dataset.spanishLabel) strong.dataset.spanishLabel = strong.textContent;
        strong.textContent = locale === 'es' ? strong.dataset.spanishLabel : name;
        const option = [...presets.options].find(o => o.value === input.value);
        if (option) {
          if (!option.dataset.spanishLabel) option.dataset.spanishLabel = option.textContent;
          option.textContent = locale === 'es' ? option.dataset.spanishLabel : name;
        }
      });
      for (const value of ['unknown']) {
        const option = [...presets.options].find(o => o.value === value);
        option.textContent = t('Sin etiqueta');
      }
    } catch { /* Keep readable source language on older browsers. */ }
    document.querySelector('#page-language').value = locale;
    window.dispatchEvent(new Event('config-locale-change'));
  }
  window.configI18n = { t, translate, get locale() { return locale; } };
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelector('#page-language').addEventListener('change', event => {
      locale = locales.includes(event.target.value) ? event.target.value : 'es';
      try { localStorage.setItem('magnetar-ui-locale', locale); } catch { /* Optional. */ }
      translate();
    });
    translate();
  });
})();
