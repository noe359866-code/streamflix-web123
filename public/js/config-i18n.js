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
    ['Ocultar','Hide','Ocultar','Masquer'],
    ['Catálogos','Catalogs','Catálogos','Catalogues'],
    ['Pósters','Posters','Pôsteres','Affiches'],
    ['Catálogos, TMDb, IMDb y RPDB','Catalogs, TMDb, IMDb & RPDB','Catálogos, TMDb, IMDb e RPDB','Catalogues, TMDb, IMDb et RPDB'],
    ['Elige qué filas aparecerán en la pantalla de inicio de Stremio y añade claves opcionales de TMDb o RPDB si las necesitas.','Choose which rows appear on Stremio’s home screen and add optional TMDb or RPDB keys if you need them.','Escolha quais fileiras aparecerão na tela inicial do Stremio e adicione chaves opcionais do TMDb ou RPDB se precisar.','Choisissez les rangées affichées sur l’accueil de Stremio et ajoutez des clés TMDb ou RPDB facultatives si besoin.'],
    ['Adapta el idioma del sello de comunidad y define las plataformas regionales si activas los catálogos de TMDb.','Sets the community badge language and defines regional platforms if you enable TMDb catalogs.','Adapta o idioma do selo da comunidade e define as plataformas regionais se você ativar os catálogos TMDb.','Adapte la langue du badge communautaire et définit les plateformes régionales si vous activez les catalogues TMDb.'],
    ['Fuentes de catálogo','Catalog sources','Fontes de catálogo','Sources de catalogue'],
    ['Sin clave','No key','Sem chave','Sans clé'],
    ['Opcional','Optional','Opcional','Facultatif'],
    ['Populares, recientes y destacadas por calificación IMDb.','Popular, recent, and featured titles ranked by IMDb rating.','Populares, recentes e em destaque pela avaliação do IMDb.','Populaires, récents et mis en avant selon la note IMDb.'],
    ['Catálogos dinámicos externos sincronizados al instante.','External dynamic catalogs synced live.','Catálogos dinâmicos externos sincronizados ao vivo.','Catalogues dynamiques externes synchronisés en direct.'],
    ['TMDb · Plataformas','TMDb · Platforms','TMDb · Plataformas','TMDb · Plateformes'],
    ['Filas de Netflix, Disney+, Max, Prime Video y más según tu región.','Rows for Netflix, Disney+, Max, Prime Video and more for your region.','Fileiras de Netflix, Disney+, Max, Prime Video e mais para sua região.','Rangées Netflix, Disney+, Max, Prime Video et plus selon votre région.'],
    ['Claves opcionales de metadatos y pósters','Optional metadata and poster keys','Chaves opcionais de metadados e pôsteres','Clés facultatives de métadonnées et d’affiches'],
    ['Opcional: usa la clave del servidor si está configurada, o añade tu propia API Key v3 / Token v4.','Optional: uses the server key if configured, or add your own API Key v3 / Token v4.','Opcional: usa a chave do servidor se configurada, ou adicione sua própria API Key v3 / Token v4.','Facultatif : utilise la clé du serveur si configurée, ou ajoutez votre propre clé API v3 / jeton v4.'],
    ['Clave API o Token v4 de TMDb','TMDb API key or v4 token','Chave API ou Token v4 do TMDb','Clé API ou jeton v4 TMDb'],
    ['Opcional si el servidor ya tiene TMDb','Optional if server has TMDb','Opcional se o servidor já tiver TMDb','Facultatif si le serveur a TMDb'],
    ['Sin TMDb en el servidor ni clave propia, IMDb / Cinemeta y Nuvio siguen funcionando con normalidad.','Without server TMDb or your own key, IMDb / Cinemeta and Nuvio keep working normally.','Sem TMDb no servidor nem chave própria, IMDb / Cinemeta e Nuvio continuam funcionando normalmente.','Sans TMDb sur le serveur ni clé personnelle, IMDb / Cinemeta et Nuvio continuent de fonctionner normalement.'],
    ['Plataformas regionales','Regional platforms','Plataformas regionais','Plateformes régionales'],
    ['Cargar plataformas','Load platforms','Carregar plataformas','Charger les plateformes'],
    ['Plataformas de streaming','Streaming platforms','Plataformas de streaming','Plateformes de streaming'],
    ['Añade calificaciones de IMDb, Rotten Tomatoes y Metacritic directamente sobre los pósters de tus catálogos.','Adds IMDb, Rotten Tomatoes, and Metacritic ratings directly onto your catalog posters.','Adiciona notas do IMDb, Rotten Tomatoes e Metacritic diretamente nos pôsteres dos seus catálogos.','Ajoute les notes IMDb, Rotten Tomatoes et Metacritic directement sur les affiches de vos catalogues.'],
    ['Clave API de RPDB','RPDB API key','Chave API do RPDB','Clé API RPDB'],
    ['Ej. t0-free-rpdb o tu clave personal','e.g. t0-free-rpdb or your personal key','Ex.: t0-free-rpdb ou sua chave pessoal','Ex. t0-free-rpdb ou votre clé personnelle'],
    ['Solo sustituye la URL de póster en catálogos con ID IMDb. De 4 a 128 caracteres, sin espacios.','Only replaces poster URLs on catalogs with IMDb IDs. 4 to 128 characters, no spaces.','Substitui apenas a URL do pôster em catálogos com ID IMDb. De 4 a 128 caracteres, sem espaços.','Remplace uniquement l’URL de l’affiche pour les catalogues avec ID IMDb. 4 à 128 caractères, sans espaces.'],
    ['Estándar','Standard','Padrão','Standard'],
    ['Con RPDB','With RPDB','Com RPDB','Avec RPDB'],
    ['Vista previa ilustrativa · No realiza consultas externas.','Illustrative preview · Makes no external requests.','Prévia ilustrativa · Não faz consultas externas.','Aperçu illustratif · Aucune requête externe.'],
    ['Puedes desactivar todas las fuentes si prefieres usar Magnetar solo para buscar enlaces dentro de Stremio. Las claves de TMDb y RPDB viajan únicamente en tu enlace personal: no lo compartas.','You can disable all sources if you prefer to use Magnetar only to fetch streams in Stremio. TMDb and RPDB keys travel only inside your personal link: do not share it.','Você pode desativar todas as fontes se preferir usar o Magnetar apenas para buscar links no Stremio. As chaves do TMDb e RPDB viajam apenas no seu link pessoal: não compartilhe.','Vous pouvez désactiver toutes les sources pour utiliser Magnetar uniquement pour les flux dans Stremio. Les clés TMDb et RPDB ne voyagent que dans votre lien personnel : ne le partagez pas.'],
    ['Se aplica tras filtrar por calidad e idioma. Con pocos filtros pasarán menos releases.','Applied after quality and language filters. Fewer filters mean fewer matching releases.','Aplicado após os filtros de qualidade e idioma. Poucos filtros resultam em menos releases.','Appliqué après les filtres de qualité et de langue. Moins de filtres donnent moins de résultats.'],
    ['Comprobando…','Checking…','Verificando…','Vérification…'],
    ['Configurada en el servidor','Configured on server','Configurada no servidor','Configurée sur le serveur'],
    ['Sin TMDb en el servidor','No TMDb on server','Sem TMDb no servidor','Pas de TMDb sur le serveur'],
    ['Usando tu clave','Using your key','Usando sua chave','Votre clé est active'],
    ['Requiere clave','Key required','Chave necessária','Clé requise'],
    ['Activo','Active','Ativo','Actif'],
    ['Desactivado','Disabled','Desativado','Désactivé'],
    ['Revisa la clave de TMDb: entre 16 y 512 caracteres (letras, números, «.», «_» o «-»), sin espacios.','Check the TMDb key: 16 to 512 characters (letters, numbers, ".", "_", or "-"), no spaces.','Revise a chave TMDb: entre 16 e 512 caracteres (letras, números, ".", "_" ou "-"), sem espaços.','Vérifiez la clé TMDb : 16 à 512 caractères (lettres, chiffres, « . », « _ » ou « - »), sans espaces.'],
    ['Revisa la clave de RPDB: entre 4 y 128 caracteres (letras, números, «_» o «-»), sin espacios.','Check the RPDB key: 4 to 128 characters (letters, numbers, "_", or "-"), no spaces.','Revise a chave RPDB: entre 4 e 128 caracteres (letras, números, "_" ou "-"), sem espaços.','Vérifiez la clé RPDB : 4 à 128 caractères (lettres, chiffres, « _ » ou « - »), sans espaces.'],
    ['Si no eliges ninguna, se mostrarán las 5 principales de tu región.','If none are selected, the top 5 for your region will be shown.','Se nenhuma for escolhida, serão exibidas as 5 principais da sua região.','Si aucune n’est choisie, les 5 principales de votre région seront affichées.'],
    ['Solo streams (sin catálogos)','Streams only (no catalogs)','Somente streams (sem catálogos)','Flux seuls (sans catalogues)'],
    ['Solo TMDb (sin servidor ni clave)','TMDb only (missing key)','Somente TMDb (sem chave)','TMDb seul (clé manquante)'],
    ['No hay TMDb en el servidor; añade tu clave o deja la selección automática.','No TMDb on the server; add your own key or keep automatic top 5 selection.','Sem TMDb no servidor; adicione sua chave ou mantenha a seleção automática das 5 principais.','Pas de TMDb sur le serveur ; ajoutez votre clé ou laissez la sélection automatique.'],
    ['No se pudieron cargar las plataformas de esta región.','Could not load platforms for this region.','Não foi possível carregar as plataformas desta região.','Impossible de charger les plateformes de cette région.'],
    ['Región cambiada · Pulsa «Cargar plataformas» para actualizar.','Region changed · Click “Load platforms” to refresh.','Região alterada · Clique em “Carregar plataformas” para atualizar.','Région modifiée · Cliquez sur « Charger les plateformes » pour actualiser.'],
    ['Cargando plataformas…','Loading platforms…','Carregando plataformas…','Chargement des plateformes…'],
    ['Elige como máximo 12 plataformas de TMDb.','Choose at most 12 TMDb platforms.','Escolha no máximo 12 plataformas do TMDb.','Choisissez au maximum 12 plateformes TMDb.'],
    ['{n} plataformas cargadas · máximo 12 seleccionables.','{n} platforms loaded · up to 12 selectable.','{n} plataformas carregadas · máximo de 12 selecionáveis.','{n} plateformes chargées · 12 maximum.'],
    ['RPDB (con calificaciones)','RPDB (with ratings)','RPDB (com notas)','RPDB (avec notes)'],
    ['BetterPosters (sin clave)','BetterPosters (no key)','BetterPosters (sem chave)','BetterPosters (sans clé)'],
    ['BetterPosters','BetterPosters','BetterPosters','BetterPosters'],
    ['TMDb / MetaHub','TMDb / MetaHub','TMDb / MetaHub','TMDb / MetaHub'],
    ['MetaHub / Cinemeta','MetaHub / Cinemeta','MetaHub / Cinemeta','MetaHub / Cinemeta'],
    ['Elige qué filas aparecerán en la pantalla de inicio y qué servicio usar para los pósters con nota.','Choose which rows appear on your home screen and which rating poster service to use.','Escolha quais fileiras aparecem na tela inicial e qual serviço de pôsteres com nota usar.','Choisissez les lignes affichées sur l’écran d’accueil et le service d’affiches notées à utiliser.'],
    ['Catálogos y pósters','Catalogs & posters','Catálogos e pôsteres','Catalogues et affiches'],
    ['Puntuaciones','Ratings','Notas','Notes'],
    ['Idiomas','Languages','Idiomas','Langues'],
    ['Puntuaciones por plataforma','Ratings by platform','Notas por plataforma','Notes par plateforme'],
    ['Configura la tarjeta multiplataforma estilo WuPlay, el mapa por episodio y qué plataformas mostrar al inicio de tus streams.','Configure the WuPlay-style multi-platform card, episode ratings map and which platforms appear at the top of your streams.','Configure o cartão multiplataforma estilo WuPlay, o mapa por episódio e quais plataformas aparecem no início dos seus streams.','Configurez la carte multiplateforme style WuPlay, la carte par épisode et les plateformes affichées en haut de vos streams.'],
    ['Cómo y de dónde obtener las notas','How and where to fetch scores','Como e de onde obter as notas','Comment et où récupérer les notes'],
    ['Todas (12)','All (12)','Todas (12)','Toutes (12)'],
    ['Esenciales (6)','Core (6)','Essenciais (6)','Essentielles (6)'],
    ['Sin clave (2)','Keyless (2)','Sem chave (2)','Sans clé (2)'],
    ['Anime','Anime','Anime','Anime'],
    ['Ninguna','None','Nenhuma','Aucune'],
    ['{n} seleccionadas','{n} selected','{n} selecionadas','{n} sélectionnées'],
    ['Ninguna seleccionada','None selected','Nenhuma selecionada','Aucune sélectionnée'],
    ['plat.','plat.','plat.','plat.'],
    ['tarjeta','card','cartão','carte'],
    ['mapa','map','mapa','carte ép.'],
    ['pública','public','pública','publique'],
    ['Solo se muestran las fuentes que devuelvan una nota verificada. La clave de MDBList viaja únicamente en tu enlace personal: no lo compartas.','Only sources that return a verified score are shown. Your MDBList key travels only in your personal link: do not share it.','Apenas fontes que retornam uma nota verificada são exibidas. Sua chave MDBList viaja apenas no seu link pessoal: não compartilhe.','Seules les sources retournant une note vérifiée sont affichées. Votre clé MDBList voyage uniquement dans votre lien personnel : ne le partagez pas.'],
    ['Puedes desactivar todas las fuentes si prefieres usar Magnetar solo para buscar enlaces dentro de Stremio. Las claves de TMDb y RPDB viajan únicamente en tu enlace personal: no lo compartas.','You can turn off all sources if you prefer to use Magnetar only to find streams inside Stremio. TMDb and RPDB keys travel only in your personal link: do not share it.','Você pode desativar todas as fontes se preferir usar o Magnetar apenas para buscar links no Stremio. As chaves TMDb e RPDB viajam apenas no seu link pessoal: não compartilhe.','Vous pouvez désactiver toutes les sources si vous préférez utiliser Magnetar uniquement pour trouver des flux dans Stremio. Les clés TMDb et RPDB voyagent uniquement dans votre lien personnel : ne le partagez pas.'],
    ['Catálogos, pósters y puntuaciones','Catalogs, posters & ratings','Catálogos, pôsteres e notas','Catalogues, affiches et notes'],
    ['Elige qué filas aparecerán en la pantalla de inicio, qué pósters con nota usar y las puntuaciones por plataforma estilo WuPlay.','Choose which rows appear on your home screen, which rated posters to use, and WuPlay-style multi-platform scores.','Escolha quais linhas aparecem na tela inicial, quais pôsteres com nota usar e as notas por plataforma no estilo WuPlay.','Choisissez les rangées de l’écran d’accueil, les affiches notées et les notes multiplateformes façon WuPlay.'],
    ['Pósters con puntuación','Rated posters','Pôsteres com nota','Affiches notées'],
    ['Superpone notas de IMDb, Rotten Tomatoes, Metacritic y más en los pósters usando BetterPosters (sin clave) o RPDB (con clave).','Overlay IMDb, Rotten Tomatoes, Metacritic and more on posters using BetterPosters (no key) or RPDB (with key).','Sobrepõe notas de IMDb, Rotten Tomatoes, Metacritic e mais nos pôsteres usando BetterPosters (sem chave) ou RPDB (com chave).','Superpose IMDb, Rotten Tomatoes, Metacritic et plus sur les affiches via BetterPosters (sans clé) ou RPDB (avec clé).'],
    ['Proveedor de pósters','Poster provider','Provedor de pôsteres','Fournisseur d’affiches'],
    ['Estándar (MetaHub / Cinemeta)','Standard (MetaHub / Cinemeta)','Padrão (MetaHub / Cinemeta)','Standard (MetaHub / Cinemeta)'],
    ['BetterPosters · sin clave','BetterPosters · no key','BetterPosters · sem chave','BetterPosters · sans clé'],
    ['RPDB · con clave API','RPDB · API key','RPDB · chave API','RPDB · clé API'],
    ['Nota en BetterPosters','BetterPosters score','Nota no BetterPosters','Note sur BetterPosters'],
    ['Promedio general','Overall average','Média geral','Moyenne générale'],
    ['BetterPosters (btttr.cc) es un servicio externo gratuito de terceros sin clave API; funciona con IDs IMDb y TMDb.','BetterPosters (btttr.cc) is a free third-party service requiring no API key; works with IMDb and TMDb IDs.','BetterPosters (btttr.cc) é um serviço externo gratuito de terceiros sem chave API; funciona com IDs IMDb e TMDb.','BetterPosters (btttr.cc) est un service tiers gratuit sans clé API ; fonctionne avec les ID IMDb et TMDb.'],
    ['Puntuaciones por plataforma (estilo WuPlay)','Multi-platform ratings (WuPlay style)','Notas por plataforma (estilo WuPlay)','Notes multiplateformes (style WuPlay)'],
    ['Tarjeta multiplataforma y mapa de episodios','Multi-platform card & episode map','Cartão multiplataforma e mapa de episódios','Carte multiplateforme et carte d’épisodes'],
    ['Muestra IMDb, Rotten Tomatoes, Popcornmeter, Metacritic, Letterboxd, Trakt, TMDb, FilmAffinity y más al principio de tus streams — compatible con Stremio, Nuvio y WuPlay.','Shows IMDb, Rotten Tomatoes, Popcornmeter, Metacritic, Letterboxd, Trakt, TMDb, FilmAffinity and more at the top of your streams — works in Stremio, Nuvio and WuPlay.','Mostra IMDb, Rotten Tomatoes, Popcornmeter, Metacritic, Letterboxd, Trakt, TMDb, FilmAffinity e mais no topo dos streams — compatível com Stremio, Nuvio e WuPlay.','Affiche IMDb, Rotten Tomatoes, Popcornmeter, Metacritic, Letterboxd, Trakt, TMDb, FilmAffinity et plus en haut des flux — compatible Stremio, Nuvio et WuPlay.'],
    ['Tarjeta en streams','Stream card','Cartão nos streams','Carte dans les flux'],
    ['Añade la ficha «Puntuaciones» al inicio de la lista.','Adds the “Puntuaciones” info card at the top of the list.','Adiciona o cartão «Puntuaciones» no início da lista.','Ajoute la carte « Puntuaciones » en haut de la liste.'],
    ['Chips en ficha (meta)','Details chips (meta)','Chips na ficha (meta)','Badges sur la fiche (meta)'],
    ['Activa el recurso meta con enlaces clicables (colocar sobre Cinemeta).','Enables the meta resource with clickable links (place above Cinemeta).','Ativa o recurso meta com links clicáveis (colocar acima do Cinemeta).','Active la ressource meta avec liens cliquables (placer au-dessus de Cinemeta).'],
    ['Nota por episodio y mapa','Episode score & map','Nota por episódio e mapa','Note par épisode et carte'],
    ['Muestra la nota del episodio y mapa de temporada vía TMDb o índice estático.','Shows episode rating and season map via TMDb or static index.','Mostra a nota do episódio e o mapa da temporada via TMDb ou índice estático.','Affiche la note de l’épisode et la carte de saison via TMDb ou index statique.'],
    ['Búsqueda pública sin clave','Keyless public lookup','Busca pública sem chave','Recherche publique sans clé'],
    ['Mejor esfuerzo vía Wikidata + páginas públicas (RT, Popcorn, MC, LB, FA).','Best effort via Wikidata + public pages (RT, Popcorn, MC, LB, FA).','Melhor esforço via Wikidata + páginas públicas (RT, Popcorn, MC, LB, FA).','Au mieux via Wikidata + pages publiques (RT, Popcorn, MC, LB, FA).'],
    ['Clave API gratuita de MDBList (opcional, recomendada)','Free MDBList API key (optional, recommended)','Chave API gratuita do MDBList (opcional, recomendada)','Clé API gratuite MDBList (optionnelle, recommandée)'],
    ['Opcional · 1 clave cubre IMDb, RT, Popcorn, MC, LB, Trakt y más','Optional · 1 key covers IMDb, RT, Popcorn, MC, LB, Trakt & more','Opcional · 1 chave cobre IMDb, RT, Popcorn, MC, LB, Trakt e mais','Optionnel · 1 clé couvre IMDb, RT, Popcorn, MC, LB, Trakt et plus'],
    ['Clave API de MDBList','MDBList API key','Chave API do MDBList','Clé API MDBList'],
    ['Plataformas a mostrar','Platforms to display','Plataformas a exibir','Plateformes à afficher'],
    ['Solo se muestran las fuentes que devuelvan una nota verificada.','Only sources that return a verified rating are shown.','Apenas fontes que retornam uma nota verificada são exibidas.','Seules les sources retournant une note vérifiée sont affichées.'],
    ['Elige al menos una plataforma','Select at least one platform','Escolha pelo menos uma plataforma','Choisissez au moins une plateforme'],
    ['Elige al menos una plataforma para la tarjeta de puntuaciones.','Select at least one platform for the ratings card.','Escolha pelo menos uma plataforma para o cartão de notas.','Choisissez au moins une plateforme pour la carte de notes.'],
    ['Revisa la clave de MDBList: entre 8 y 128 caracteres (letras, números, «_» o «-»), sin espacios.','Check the MDBList key: 8 to 128 characters (letters, numbers, "_", or "-"), no spaces.','Revise a chave do MDBList: entre 8 e 128 caracteres (letras, números, "_" ou "-"), sem espaços.','Vérifiez la clé MDBList : 8 à 128 caractères (lettres, chiffres, « _ » ou « - »), sans espaces.'],
    ['Puedes desactivar todas las fuentes si prefieres usar Magnetar solo para buscar enlaces dentro de Stremio. Las claves de TMDb, RPDB y MDBList viajan únicamente en tu enlace personal: no lo compartas.','You can disable all sources if you prefer to use Magnetar only to fetch streams in Stremio. TMDb, RPDB and MDBList keys travel only inside your personal link: do not share it.','Você pode desativar todas as fontes se preferir usar o Magnetar apenas para buscar links no Stremio. As chaves do TMDb, RPDB e MDBList viajam apenas no seu link pessoal: não compartilhe.','Vous pouvez désactiver toutes les sources pour utiliser Magnetar uniquement pour les flux dans Stremio. Les clés TMDb, RPDB et MDBList ne voyagent que dans votre lien personnel : ne le partagez pas.'],
    ['Mapa T1','Season 1','Temporada 1','Saison 1'],
    ['Vista previa ilustrativa · En Stremio, Nuvio y WuPlay el texto de los streams no admite imágenes; los logos se muestran en pósters (BetterPosters / RPDB).','Illustrative preview · In Stremio, Nuvio and WuPlay, stream text is plain (no inline images); logos appear on posters (BetterPosters / RPDB).','Prévia ilustrativa · No Stremio, Nuvio e WuPlay o texto dos streams não aceita imagens; os logos aparecem nos pôsteres (BetterPosters / RPDB).','Aperçu illustratif · Dans Stremio, Nuvio et WuPlay, le texte des flux n’accepte pas d’images ; les logos s’affichent sur les affiches (BetterPosters / RPDB).']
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
      if (node.parentElement.closest('script, style, #region, #summary-region, #summary-catalogs, #summary-posters, #summary-ratings, #summary-quality, #summary-language, #summary-results, #summary-debrid, #language-count, #ratings-count, #status, #direct-source-telegram, #direct-source-youplex, #tmdb-server-status, #tmdb-providers-status, #tmdb-providers-list, #catalog-imdb-badge, #catalog-nuvio-badge, #catalog-tmdb-badge, #catalog-rpdb-badge, #poster-preview-label, #ratings-badge, #mdblist-badge, #ratings-preview-chips, #ratings-preview-line, #ratings-preview-map, #platform-instructions, #platform-continue-label, #current-platform, #stream-preview-name, #stream-preview-description, #platform-stream-stage, #preview-platform-badge, #stream-style-repo, #stream-style-description, [data-preview-target="selected"], .debrid-visibility-toggle, .metadata-visibility-toggle')) continue;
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
