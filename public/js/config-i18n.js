/* UI locale is independent from the release audio filters. No external translation service. */
(() => {
  const rows = [
    ['Progreso estimado desde la activación', 'Estimated progress since activation', 'Progresso estimado desde a ativação', 'Progression estimée depuis l’activation'],
    ['Progreso estimado de la meta', 'Estimated goal progress', 'Progresso estimado da meta', 'Progression estimée de l’objectif'],
    ['Un mensaje de la comunidad', 'A message from the community', 'Uma mensagem da comunidade', 'Un message de la communauté'],
    ['Ayúdanos a mantener el proyecto en línea', 'Help us keep the project online', 'Ajude a manter o projeto no ar', 'Aidez-nous à garder le projet en ligne'],
    ['Nuestra meta es reunir 50 USD para comprar un VPS y mejoras futuras. El uso del servidor se acerca al límite y, si no conseguimos apoyo, el servicio podría quedar fuera de línea durante varios días.', 'Our goal is to raise 50 USD to buy a VPS and future improvements. Server usage is nearing its limit and, without support, the service could be offline for several days.', 'Nossa meta é arrecadar 50 USD para comprar um VPS e melhorias futuras. O uso do servidor está perto do limite e, sem apoio, o serviço pode ficar fora do ar por vários dias.', 'Notre objectif est de réunir 50 USD pour acheter un VPS et de futures améliorations. L’utilisation du serveur approche de sa limite et, sans soutien, le service pourrait être hors ligne pendant plusieurs jours.'],
    ['Tras comprarlo, buscamos cubrir varios meses o más, según los costos. Cada aporte ayuda, pero donar es totalmente opcional. Consulta el progreso en Ko-fi.', 'After buying it, we hope to cover several months or more, depending on costs. Every contribution helps, but donating is entirely optional. Check the progress on Ko-fi.', 'Depois de comprá-lo, esperamos cobrir vários meses ou mais, dependendo dos custos. Toda contribuição ajuda, mas doar é totalmente opcional. Confira o progresso no Ko-fi.', 'Après l’achat, nous espérons couvrir plusieurs mois ou plus, selon les coûts. Chaque contribution compte, mais les dons sont entièrement facultatifs. Consultez la progression sur Ko-fi.'],
    ['Ver la meta y apoyar', 'View the goal and support us', 'Ver a meta e apoiar', 'Voir l’objectif et soutenir'],
    ['¿Te gusta Torrent Pro?', 'Enjoying Torrent Pro?', 'Gostou do Torrent Pro?', 'Vous aimez Torrent Pro ?'],
    ['Si quieres apoyar la compra del VPS, puedes invitarme un café. Es totalmente opcional.', 'If you want to help us buy the VPS, you can buy me a coffee. It is completely optional.', 'Se quiser apoiar a compra do VPS, você pode me pagar um café. É totalmente opcional.', 'Si vous souhaitez soutenir l’achat du VPS, vous pouvez m’offrir un café. C’est entièrement facultatif.'],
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
    ['El sello de Torrent Pro','The Torrent Pro signature','A assinatura do Torrent Pro','La signature Torrent Pro'],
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
    ['Elige cómo se presentan los resultados. Es independiente del tema de esta página.','Choose how results appear. Independent from this page theme.','Escolha como os resultados aparecem. Independente do tema desta página.','Choisissez la présentation des résultats, indépendante du thème de cette page.'],
    ['Formato de resultados','Result format','Formato dos resultados','Format des résultats'],
    ['Clásico · Original','Classic · Original','Clássico · Original','Classique · Original'],
    ['Signature · Diseño propio','Signature · Our own design','Signature · Design próprio','Signature · Notre création'],
    ['Signature separa título, audio y datos de la fuente. Solo muestra información disponible; no añade puntuaciones ni badges gráficos.','Signature separates title, audio and source details. Only available information is shown; no scores or graphical badges.','Signature separa título, áudio e dados da fonte. Exibe apenas informações disponíveis, sem pontuações nem badges gráficos.','Signature sépare titre, audio et source. Uniquement les informations disponibles, sans scores ni badges graphiques.'],
    ['Se aplica a torrents P2P. Los enlaces de vídeo directo mantienen su formato. La aplicación controla colores y tipografía.','Applies to P2P torrents. Direct video links keep their format. The app controls colors and fonts.','Aplica-se a torrents P2P. Links de vídeo direto mantêm seu formato. O aplicativo controla cores e fontes.','Pour les torrents P2P. Les vidéos directes gardent leur format. L’application contrôle couleurs et polices.'],
    ['VISTA PREVIA · EJEMPLO','PREVIEW · EXAMPLE','PRÉVIA · EXEMPLO','APERÇU · EXEMPLE'],
    ['Vista previa del formato','Format preview','Prévia do formato','Aperçu du format'],
    ['Personaliza el diseño','Customize appearance','Personalize o visual','Personnaliser l’apparence'],
    ['6 estilos · Vista previa instantánea','6 styles · Instant preview','6 estilos · Prévia instantânea','6 styles · Aperçu instantané'],
    ['Diseño de la página','Page design','Design da página','Style de la page'],
    ['El original · Bordes sutiles','Original · Subtle borders','Original · Bordas sutis','Original · Bordures discrètes'],
    ['Negro y rojo · Cinematográfico','Black and red · Cinematic','Preto e vermelho · Cinematográfico','Noir et rouge · Cinéma'],
    ['Azul profundo · Cristal','Deep blue · Glass','Azul profundo · Vidro','Bleu profond · Verre'],
    ['Verde natural · Suave','Natural green · Soft','Verde natural · Suave','Vert naturel · Doux'],
    ['Claro · Estilo editorial','Light · Editorial','Claro · Editorial','Clair · Éditorial'],
    ['Monoespaciado · Compacto','Monospace · Compact','Monoespaçado · Compacto','Chasse fixe · Compact'],
    ['Solo cambia esta página. No modifica el aspecto del addon en otras aplicaciones.','Only changes this page. It does not change the addon appearance in other apps.','Altera apenas esta página. Não muda a aparência do addon em outros aplicativos.','Modifie uniquement cette page, pas l’apparence de l’extension dans les autres applications.'],
    ['España, ES-ES','Spain, ES-ES','Espanha, ES-ES','Espagne, ES-ES'],
    ['Configurar Torrent Pro','Configure Torrent Pro','Configurar Torrent Pro','Configurer Torrent Pro'],
    ['TU CENTRO DE CONFIGURACIÓN','YOUR CONFIGURATION HUB','SEU CENTRO DE CONFIGURAÇÃO','VOTRE ESPACE DE CONFIGURATION'],
    ['Ir a instalar','Go to installation','Ir para instalação','Aller à l’installation'],
    ['EMPIEZA AQUÍ','START HERE','COMECE AQUI','COMMENCEZ ICI'],
    ['¿Dónde vas a usar Torrent Pro?','Where will you use Torrent Pro?','Onde você vai usar o Torrent Pro?','Où utiliserez-vous Torrent Pro ?'],
    ['Elige tu aplicación para ver las instrucciones de instalación. Puedes cambiarla después.','Choose your app to see installation instructions. You can change it later.','Escolha seu aplicativo para ver as instruções de instalação. Você pode alterá-lo depois.','Choisissez votre application pour voir les instructions. Vous pourrez la changer ensuite.'],
    ['Plataforma de destino','Target platform','Plataforma de destino','Plateforme cible'],
    ['Addon personalizado','Custom addon','Addon personalizado','Extension personnalisée'],
    ['Enlace del manifiesto','Manifest link','Link do manifesto','Lien du manifeste'],
    ['Importación manual','Manual import','Importação manual','Importation manuelle'],
    ['Instalación directa','Direct installation','Instalação direta','Installation directe'],
    ['La selección adapta las instrucciones; no añade funciones que tu aplicación no admita.','This choice adapts the instructions; it does not add features your app does not support.','A seleção adapta as instruções; não adiciona funções incompatíveis com seu aplicativo.','Ce choix adapte les instructions sans ajouter de fonctions non prises en charge.'],
    ['Continuar a los ajustes','Continue to settings','Continuar para os ajustes','Continuer vers les réglages'],
    ['Cambiar plataforma','Change platform','Alterar plataforma','Changer de plateforme'],
    ['Torrent Pro · Personalización','Torrent Pro · Personalization','Torrent Pro · Personalização','Torrent Pro · Personnalisation'],
    ['Menos ruido.','Less noise.','Menos ruído.','Moins de bruit.'],
    ['Más a tu gusto.','More your way.','Mais do seu jeito.','Plus à votre goût.'],
    ['Tu idioma. Tu calidad. Tus reglas. Ajusta Torrent Pro una vez y lleva tus preferencias a tu aplicación con un solo enlace.','Your language. Your quality. Your rules. Set up Torrent Pro once and take your preferences to your app with one link.','Seu idioma. Sua qualidade. Suas regras. Configure o Torrent Pro uma vez e leve suas preferências ao aplicativo com um único link.','Votre langue. Votre qualité. Vos règles. Configurez Torrent Pro et retrouvez vos préférences dans votre application avec un seul lien.'],
    ['Búsqueda automática en todas las fuentes','Automatic search across all sources','Busca automática em todas as fontes','Recherche automatique dans toutes les sources'],
    ['Tu región','Your region','Sua região','Votre région'],
    ['Los catálogos mostrarán plataformas disponibles en el país elegido.','Catalogs show services available in the selected country.','Os catálogos mostram serviços disponíveis no país escolhido.','Les catalogues affichent les services disponibles dans le pays choisi.'],
    ['País o región','Country or region','País ou região','Pays ou région'],
    ['Calidad','Quality','Qualidade','Qualité'],
    ['Se detecta a partir de las etiquetas del nombre del torrent.','Detected from tags in the torrent name.','Detectada pelas etiquetas no nome do torrent.','Détectée à partir des étiquettes du nom du torrent.'],
    ['Calidades aceptadas','Accepted qualities','Qualidades aceitas','Qualités acceptées'],
    ['Otra / desconocida','Other / unknown','Outra / desconhecida','Autre / inconnue'],
    ['Sin etiqueta de resolución','No resolution tag','Sem etiqueta de resolução','Sans indication de résolution'],
    ['Orden y cantidad','Order and limit','Ordem e quantidade','Ordre et quantité'],
    ['El límite se aplica al conjunto combinado de resultados.','The limit applies to all combined results.','O limite se aplica ao conjunto de resultados.','La limite s’applique à l’ensemble des résultats.'],
    ['Ordenar por','Sort by','Ordenar por','Trier par'],
    ['Más seeders primero','Most seeders first','Mais seeders primeiro','Plus de seeders en premier'],
    ['Mayor calidad primero','Highest quality first','Maior qualidade primeiro','Meilleure qualité en premier'],
    ['Máximo de resultados','Maximum results','Máximo de resultados','Nombre maximal de résultats'],
    ['Tu configuración · En directo','Your setup · Live','Sua configuração · Ao vivo','Votre configuration · En direct'],
    ['Todo en su sitio.','Everything in place.','Tudo no seu lugar.','Tout est en place.'],
    ['El enlace se actualiza al cambiar tus preferencias.','The link updates as you change your preferences.','O link é atualizado quando você altera suas preferências.','Le lien se met à jour avec vos préférences.'],
    ['Región','Region','Região','Région'],['Calidades','Qualities','Qualidades','Qualités'],['Resultados','Results','Resultados','Résultats'],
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
    ['Los ajustes de idioma, calidad, orden y límite —y tu clave debrid si la añades— se codifican en el enlace. Trata ese enlace como una contraseña: quien lo tenga podrá usar tu cuenta debrid.','Language, quality, sorting and limit settings —and your debrid key if you add one— are encoded in the link. Treat that link like a password: anyone who has it can use your debrid account.','Idioma, qualidade, ordem e limite —e sua chave debrid, se adicioná-la— são codificados no link. Trate esse link como uma senha: quem o tiver poderá usar sua conta debrid.','Les réglages de langue, qualité, ordre et limite —et votre clé debrid si vous en ajoutez une— sont encodés dans le lien. Traitez ce lien comme un mot de passe : quiconque le détient peut utiliser votre compte debrid.'],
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
    ['Las fuentes externas pueden cambiar o dejar de responder.','External sources may change or stop responding.','As fontes externas podem mudar ou parar de responder.','Les sources externes peuvent changer ou ne plus répondre.'],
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
    ['Región para el idioma del aviso de apoyo','Region for the language of the support notice','Região para o idioma do aviso de apoio','Région pour la langue du message de soutien'],
    ['La región adapta el idioma habitual del aviso de apoyo; los catálogos se obtienen de Nuvio.','The region selects the usual language for the support notice; catalogs come from Nuvio.','A região adapta o idioma habitual do aviso de apoio; os catálogos vêm do Nuvio.','La région adapte la langue habituelle du message de soutien ; les catalogues viennent de Nuvio.'],
    ['Aplicar un filtro rápido de idioma','Apply a quick language filter','Aplicar filtro rápido de idioma','Appliquer un filtre rapide de langue']
  ];
  const locales = ['es', 'en', 'pt', 'fr'];
  const dictionary = new Map(rows.map(row => [row[0], row]));
  let locale = 'es';
  try { const saved = localStorage.getItem('torrent-pro-ui-locale'); if (locales.includes(saved)) locale = saved; } catch { /* Storage is optional. */ }
  const t = text => dictionary.get(text)?.[locales.indexOf(locale)] ?? text;
  const originals = new WeakMap();
  function translate() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.parentElement.closest('script, style, #region, #summary-region, #summary-quality, #summary-language, #summary-results, #summary-debrid, #language-count, #status, #platform-instructions, #current-platform, #stream-preview-name, #stream-preview-description, #platform-stream-stage, #preview-platform-badge, #stream-style-repo, #stream-style-description, [data-preview-target="selected"]')) continue;
      if (!originals.has(node)) originals.set(node, node.textContent);
      const original = originals.get(node);
      node.textContent = original.replace(original.trim(), t(original.trim()));
    }
    document.documentElement.lang = locale;
    document.title = t('Configurar Torrent Pro');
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
      try { localStorage.setItem('torrent-pro-ui-locale', locale); } catch { /* Optional. */ }
      translate();
    });
    translate();
  });
})();
