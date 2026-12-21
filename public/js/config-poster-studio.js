/* Editor visual de presentación. No realiza fetch: sólo el botón expreso cambia un img a OpenPosterDB. */
(() => {
  const form = document.querySelector('#config');
  const infoInput = document.querySelector('#display-info');
  const posterInput = document.querySelector('#display-poster');
  const providerSelect = document.querySelector('#poster-provider');
  if (!form || !infoInput || !posterInput || !providerSelect) return;

  const DEFAULTS = Object.freeze({
    position: 'bc', badgeStyle: 'h', labelStyle: 'o', badgeSize: 'm',
    badgeShape: 'r', badgeBackground: 'd', ratingsLimit: 4, backdrops: false
  });
  const ALLOWED = Object.freeze({
    position: ['bc', 'tc', 'l', 'r', 'tl', 'tr', 'bl', 'br'],
    badgeStyle: ['d', 'h', 'v'], labelStyle: ['t', 'i', 'o'],
    badgeSize: ['xs', 's', 'm', 'l', 'xl'], badgeShape: ['r', 'p'],
    badgeBackground: ['d', 'k', 't', 'n']
  });
  const PROVIDERS = ['none', 'betterposters', 'rpdb', 'openposterdb', 'keyless'];
  const SOURCE_KEYS = ['imdb', 'rt', 'rta', 'mc', 'lb', 'trakt', 'tmdb', 'ebert', 'mal', 'mdblist'];
  const SOURCES = Object.freeze({
    imdb: { key: 'imdb', text: 'IMDb', icon: 'IM', official: 'IMDb', value: '8.7' },
    tomatoes: { key: 'rt', text: 'RT Critics', icon: 'RT', official: 'RT', value: '93%' },
    popcorn: { key: 'rta', text: 'Popcornmeter', icon: 'PC', official: 'RTA', value: '89%' },
    metacritic: { key: 'mc', text: 'Metacritic', icon: 'M', official: 'MC', value: '81' },
    letterboxd: { key: 'lb', text: 'Letterboxd', icon: 'LB', official: 'LB', value: '4.1/5' },
    trakt: { key: 'trakt', text: 'Trakt', icon: 'TR', official: 'Trakt', value: '84%' },
    tmdb: { key: 'tmdb', text: 'TMDb', icon: 'TM', official: 'TMDb', value: '8.3' },
    rogerebert: { key: 'ebert', text: 'Roger Ebert', icon: 'RE', official: 'Ebert', value: '3.5/4' },
    mal: { key: 'mal', text: 'MyAnimeList', icon: 'MAL', official: 'MAL', value: '8.7' },
    mdblist: { key: 'mdblist', text: 'MDBList', icon: 'MDB', official: 'MDB', value: '85%' }
  });
  const ALL_SOURCES = ['imdb', 'tomatoes', 'popcorn', 'metacritic', 'metacriticuser', 'letterboxd', 'trakt', 'tmdb', 'filmaffinity', 'rogerebert', 'mal', 'mdblist'];
  const BETTER_SOURCE = { avg: 'imdb', IM: 'imdb', TM: 'tmdb', RT: 'tomatoes', MC: 'metacritic', TR: 'trakt', LB: 'letterboxd', RE: 'rogerebert' };
  const translations = {
    'Catálogos y metadatos': ['Catalogs and metadata', 'Catálogos e metadados', 'Catalogues et métadonnées'],
    'Elige qué filas aparecerán en la pantalla de inicio y configura la clave opcional de TMDb.': ['Choose which rows appear on the home screen and configure the optional TMDb key.', 'Escolha quais linhas aparecem na tela inicial e configure a chave opcional do TMDb.', 'Choisissez les rangées de l’écran d’accueil et configurez la clé TMDb facultative.'],
    'Clave opcional de metadatos': ['Optional metadata key', 'Chave opcional de metadados', 'Clé de métadonnées facultative'],
    'Estudio de póster y ficha': ['Poster & details studio', 'Estúdio de pôster e ficha', 'Studio d’affiche et de fiche'],
    'Combina la información con un póster diseñado por ti. Cada cambio se refleja al instante en la vista previa.': ['Combine information with a poster designed by you. Every change appears instantly in the preview.', 'Combine as informações com um pôster criado por você. Cada mudança aparece na prévia na hora.', 'Combinez les informations avec une affiche personnalisée. Chaque changement apparaît aussitôt dans l’aperçu.'],
    'Información': ['Information', 'Informações', 'Informations'],
    'Notas en la ficha y la tarjeta · conservas la carátula original': ['Ratings in details and the card · keeps the original artwork', 'Notas na ficha e no cartão · mantém a capa original', 'Notes dans la fiche et la carte · conserve la jaquette originale'],
    'Póster': ['Poster', 'Pôster', 'Affiche'],
    'Badges sobre la imagen · controles independientes': ['Badges on the image · independent controls', 'Badges sobre a imagem · controles independentes', 'Badges sur l’image · contrôles indépendants'],
    'Imagen del póster': ['Poster image', 'Imagem do pôster', 'Image de l’affiche'],
    'Proveedor de pósters': ['Poster provider', 'Provedor de pôsteres', 'Fournisseur d’affiches'],
    'OpenPosterDB · clave pública gratuita': ['OpenPosterDB · free public key', 'OpenPosterDB · chave pública gratuita', 'OpenPosterDB · clé publique gratuite'],
    'Estándar · imagen original': ['Standard · original image', 'Padrão · imagem original', 'Standard · image originale'],
    'BetterPosters · sin clave': ['BetterPosters · no key', 'BetterPosters · sem chave', 'BetterPosters · sans clé'],
    'RPDB · con clave API': ['RPDB · with API key', 'RPDB · com chave API', 'RPDB · avec clé API'],
    'Sin clave · TVmaze + Wikipedia': ['Keyless · TVmaze + Wikipedia', 'Sem chave · TVmaze + Wikipedia', 'Sans clé · TVmaze + Wikipedia'],
    'Servicio externo opcional con internet. La clave es pública; no necesitas ni debes añadir una clave privada. Disponibilidad, notas y backdrops no están garantizados para todos los títulos.': ['Optional external service requiring internet. The key is public; you do not need and should not add a private key. Availability, ratings and backdrops are not guaranteed for every title.', 'Serviço externo opcional com internet. A chave é pública; você não precisa nem deve adicionar uma chave privada. Disponibilidade, notas e backdrops não são garantidos para todos os títulos.', 'Service externe facultatif nécessitant Internet. La clé est publique ; vous ne devez pas ajouter de clé privée. Disponibilité, notes et backdrops non garantis pour tous les titres.'],
    'En sondas anteriores de integración, póster y backdrop respondieron HTTP 500 incluso sin badges; no se repitieron en esta revisión documental. La integración opt-in está implementada, pero el render real sigue sin validar; si falla, el cliente puede mostrar un error en lugar de la carátula.': ['In earlier integration probes, poster and backdrop returned HTTP 500 even without badges; images were not retried during this documentation review. The opt-in integration is implemented, but real rendering remains unverified; if it fails, the client may show an error instead of the artwork.', 'Em sondas anteriores de integração, pôster e backdrop responderam HTTP 500 mesmo sem badges; as imagens não foram repetidas nesta revisão documental. A integração opt-in está implementada, mas a renderização real permanece sem validação; se falhar, o cliente pode mostrar um erro em vez da capa.', 'Lors des sondes d’intégration précédentes, l’affiche et le backdrop ont renvoyé HTTP 500 même sans badges ; les images n’ont pas été relancées lors de cette revue documentaire. L’intégration opt-in est implémentée, mais le rendu réel reste non validé ; en cas d’échec, le client peut afficher une erreur au lieu de la jaquette.'],
    'Nota en BetterPosters': ['Rating on BetterPosters', 'Nota no BetterPosters', 'Note sur BetterPosters'],
    'Promedio general': ['Overall average', 'Média geral', 'Moyenne générale'],
    'BetterPosters (btttr.cc) es un servicio externo gratuito de terceros sin clave API; funciona con IDs IMDb y TMDb.': ['BetterPosters (btttr.cc) is a free third-party external service with no API key; it works with IMDb and TMDb IDs.', 'BetterPosters (btttr.cc) é um serviço externo gratuito de terceiros sem chave API; funciona com IDs IMDb e TMDb.', 'BetterPosters (btttr.cc) est un service externe gratuit de tiers sans clé API ; il fonctionne avec les identifiants IMDb et TMDb.'],
    'Clave API de RPDB': ['RPDB API key', 'Chave API do RPDB', 'Clé API RPDB'],
    'RPDB usa sus propios parámetros. La clave viaja en tu enlace personal: no lo compartas.': ['RPDB uses its own parameters. The key travels in your personal link: do not share it.', 'O RPDB usa seus próprios parâmetros. A chave viaja no seu link pessoal: não o compartilhe.', 'RPDB utilise ses propres paramètres. La clé voyage dans votre lien personnel : ne le partagez pas.'],
    'La opción estándar conserva la carátula y el backdrop originales; no aplica badges.': ['Standard keeps the original poster and backdrop; it does not apply badges.', 'A opção padrão mantém a capa e o backdrop originais; não aplica badges.', 'L’option standard conserve la jaquette et le backdrop d’origine ; elle n’ajoute pas de badges.'],
    'Diseño de los badges': ['Badge design', 'Design dos badges', 'Design des badges'],
    'Badge position · 8 posiciones': ['Badge position · 8 positions', 'Posição do badge · 8 posições', 'Position du badge · 8 positions'],
    'Arriba a la izquierda': ['Top left', 'Superior à esquerda', 'En haut à gauche'],
    'Arriba al centro': ['Top center', 'Superior ao centro', 'En haut au centre'],
    'Arriba a la derecha': ['Top right', 'Superior à direita', 'En haut à droite'],
    'Centro a la izquierda': ['Middle left', 'Centro à esquerda', 'Au centre à gauche'],
    'Centro a la derecha': ['Middle right', 'Centro à direita', 'Au centre à droite'],
    'Abajo a la izquierda': ['Bottom left', 'Inferior à esquerda', 'En bas à gauche'],
    'Abajo al centro': ['Bottom center', 'Inferior ao centro', 'En bas au centre'],
    'Abajo a la derecha': ['Bottom right', 'Inferior à direita', 'En bas à droite'],
    'Badge style': ['Badge style', 'Estilo do badge', 'Style de badge'],
    'Horizontal': ['Horizontal', 'Horizontal', 'Horizontal'],
    'Vertical': ['Vertical', 'Vertical', 'Vertical'],
    'Predeterminado del proveedor': ['Provider default', 'Padrão do provedor', 'Valeur par défaut du fournisseur'],
    'Label style': ['Label style', 'Estilo do rótulo', 'Style d’étiquette'],
    'Texto': ['Text', 'Texto', 'Texte'],
    'Icono': ['Icon', 'Ícone', 'Icône'],
    'Logos oficiales': ['Official logos', 'Logotipos oficiais', 'Logos officiels'],
    'Badge size': ['Badge size', 'Taille du badge', 'Taille du badge'],
    'Forma': ['Shape', 'Forma', 'Forme'],
    'Redondeada': ['Rounded', 'Arredondada', 'Arrondie'],
    'Píldora': ['Pill', 'Pílula', 'Pilotule'],
    'Fondo del badge': ['Badge background', 'Fundo do badge', 'Arrière-plan du badge'],
    'Color de fuente + valor oscuro': ['Source color + dark value', 'Cor da fonte + valor escuro', 'Couleur de source + valeur sombre'],
    'Oscuro uniforme': ['Uniform dark', 'Escuro uniforme', 'Sombre uniforme'],
    'Transparente': ['Transparent', 'Transparente', 'Transparent'],
    'Sin fondo': ['No background', 'Sem fundo', 'Sans arrière-plan'],
    'Límite de notas (0–10)': ['Rating limit (0–10)', 'Limite de notas (0–10)', 'Limite de notes (0–10)'],
    'Backdrops con badges': ['Backdrops with badges', 'Backdrops com badges', 'Backdrops avec badges'],
    'Sustituye background sólo cuando existe un ID IMDb/TMDb compatible; si no, conserva el original.': ['Replaces background only when a compatible IMDb/TMDb ID exists; otherwise keeps the original.', 'Substitui o background apenas quando existe um ID IMDb/TMDb compatível; senão, mantém o original.', 'Remplace le background uniquement si un identifiant IMDb/TMDb compatible existe ; sinon, conserve l’original.'],
    'Tu resultado, en grande': ['Your result, front and center', 'Seu resultado, em destaque', 'Votre résultat, en grand'],
    'Backdrop': ['Backdrop', 'Backdrop', 'Backdrop'],
    'Ficha': ['Details', 'Ficha', 'Fiche'],
    'PÓSTER · 2:3': ['POSTER · 2:3', 'PÔSTER · 2:3', 'AFFICHE · 2:3'],
    'BACKDROP · 16:9': ['BACKDROP · 16:9', 'BACKDROP · 16:9', 'BACKDROP · 16:9'],
    'Qué quieres mostrar': ['What do you want to show?', 'O que você quer mostrar?', 'Que souhaitez-vous afficher ?'],
    'Vista de la preview': ['Preview view', 'Visualização da prévia', 'Vue de l’aperçu'],
    'Póster y ficha': ['Poster & details', 'Pôster e ficha', 'Affiche et fiche'],
    'Información + Póster': ['Information + Poster', 'Informações + Pôster', 'Informations + Affiche'],
    'Sin mejoras': ['No enhancements', 'Sem melhorias', 'Sans améliorations'],
    'Información y póster activos: controles independientes.': ['Information and poster enabled: independent controls.', 'Informações e pôster ativos: controles independentes.', 'Informations et affiche actives : contrôles indépendants.'],
    'Información activa: notas en ficha y tarjeta; carátula original.': ['Information enabled: ratings in details and card; original artwork.', 'Informações ativas: notas na ficha e no cartão; capa original.', 'Informations actives : notes dans la fiche et la carte ; jaquette originale.'],
    'Póster activo: la información permanece desactivada.': ['Poster enabled: information remains disabled.', 'Pôster ativo: as informações permanece desativada.', 'Affiche active : les informations restent désactivées.'],
    'Configuración heredada sin Información ni póster personalizado.': ['Inherited configuration with no custom information or poster.', 'Configuração herdada sem informações ou pôster personalizado.', 'Configuration héritée sans informations ni affiche personnalisée.'],
    'Modo local: el póster externo está desactivado.': ['Local mode: external posters are disabled.', 'Modo local: pôsteres externos estão desativados.', 'Mode local : les affiches externes sont désactivées.'],
    'Metacritic User y FilmAffinity no están entre las fuentes admitidas por OpenPosterDB; se omiten sólo en los badges.': ['Metacritic User and FilmAffinity are not supported OpenPosterDB sources; they are omitted from badges only.', 'Metacritic User e FilmAffinity não estão entre as fontes suportadas pelo OpenPosterDB; são omitidos apenas nos badges.', 'Metacritic User et FilmAffinity ne figurent pas parmi les sources prises en charge par OpenPosterDB ; ils sont omis des badges uniquement.'],
    'Ninguna fuente seleccionada tiene equivalente en OpenPosterDB: se conserva la imagen original.': ['None of the selected sources has an OpenPosterDB equivalent: the original image is kept.', 'Nenhuma fonte selecionada tem equivalente no OpenPosterDB: a imagem original é mantida.', 'Aucune source sélectionnée n’a d’équivalent OpenPosterDB : l’image originale est conservée.'],
    'Límite 0: la imagen se generará sin badges.': ['Limit 0: the image will be generated without badges.', 'Limite 0: a imagem será gerada sem badges.', 'Limite 0 : l’image sera générée sans badges.'],
    'Fuentes compatibles: {n}. El proveedor sólo puede mostrar las notas disponibles.': ['Compatible sources: {n}. The provider can only show available ratings.', 'Fontes compatíveis: {n}. O provedor só pode mostrar as notas disponíveis.', 'Sources compatibles : {n}. Le fournisseur ne peut afficher que les notes disponibles.'],
    'Modo local activo: no se cargarán imágenes ni notas externas.': ['Local mode enabled: no external images or ratings will be loaded.', 'Modo local ativo: nenhuma imagem ou nota externa será carregada.', 'Mode local actif : aucune image ni note externe ne sera chargée.'],
    'Simulación local': ['Local simulation', 'Simulação local', 'Simulation locale'],
    'Simulación local · JSON': ['Local simulation · JSON', 'Simulação local · JSON', 'Simulation locale · JSON'],
    'Imagen real · OpenPosterDB': ['Real image · OpenPosterDB', 'Imagem real · OpenPosterDB', 'Image réelle · OpenPosterDB'],
    'Imagen real no disponible': ['Real image unavailable', 'Imagem real indisponível', 'Image réelle indisponible'],
    'Cargar imagen real': ['Load real image', 'Carregar imagem real', 'Charger l’image réelle'],
    'Cargando imagen real…': ['Loading real image…', 'Carregando imagem real…', 'Chargement de l’image réelle…'],
    'Volver a simulación': ['Back to simulation', 'Voltar à simulação', 'Revenir à la simulation'],
    'No se pudo cargar la imagen real. Se restauró la simulación local; inténtalo de nuevo o usa la imagen estándar.': ['The real image could not be loaded. Local simulation was restored; try again or use the standard image.', 'Não foi possível carregar a imagem real. A simulação local foi restaurada; tente novamente ou use a imagem padrão.', 'Impossible de charger l’image réelle. La simulation locale a été restaurée ; réessayez ou utilisez l’image standard.'],
    'La solicitud real superó el tiempo de espera. Se restauró la simulación local.': ['The real request timed out. Local simulation was restored.', 'A solicitação real excedeu o tempo limite. A simulação local foi restaurada.', 'La requête réelle a expiré. La simulation locale a été restaurée.'],
    'Película ficticia y arte local · la simulación no consulta proveedores.': ['Fictional movie and local artwork · simulation does not contact providers.', 'Filme fictício e arte local · a simulação não consulta provedores.', 'Film fictif et visuel local · la simulation ne contacte aucun fournisseur.'],
    'No se envía ninguna petición al mover los controles.': ['No request is sent when moving controls.', 'Nenhuma solicitação é enviada ao mover os controles.', 'Aucune requête n’est envoyée lorsque vous déplacez les contrôles.'],
    'Sólo este botón contacta con OpenPosterDB; usa tt0133093 / movie-603 de demostración.': ['Only this button contacts OpenPosterDB; it uses demo tt0133093 / movie-603.', 'Somente este botão contacta o OpenPosterDB; usa tt0133093 / movie-603 de demonstração.', 'Seul ce bouton contacte OpenPosterDB ; il utilise les démos tt0133093 / movie-603.'],
    'OpenPosterDB no sustituye el agregador JSON de la ficha.': ['OpenPosterDB does not replace the details JSON aggregator.', 'O OpenPosterDB não substitui o agregador JSON da ficha.', 'OpenPosterDB ne remplace pas l’agrégateur JSON de la fiche.'],
    'Póster desactivado · se conserva la carátula original.': ['Poster disabled · original artwork is kept.', 'Pôster desativado · a capa original é mantida.', 'Affiche désactivée · la jaquette originale est conservée.'],
    'Imagen estándar · no se aplican badges.': ['Standard image · no badges applied.', 'Imagem padrão · nenhum badge aplicado.', 'Image standard · aucun badge appliqué.'],
    'Modo local · no se cargan badges externos.': ['Local mode · no external badges loaded.', 'Modo local · nenhum badge externo carregado.', 'Mode local · aucun badge externe chargé.'],
    'Sin fuentes compatibles · se conserva la imagen original.': ['No compatible sources · original image kept.', 'Sem fontes compatíveis · imagem original mantida.', 'Sans sources compatibles · image originale conservée.'],
    'Imagen real cargada desde OpenPosterDB para tt0133093; puede variar por título.': ['Real image loaded from OpenPosterDB for tt0133093; it may vary by title.', 'Imagem real carregada do OpenPosterDB para tt0133093; pode variar por título.', 'Image réelle chargée depuis OpenPosterDB pour tt0133093 ; elle peut varier selon le titre.'],
    'Simulación aproximada con arte local · el render real puede variar.': ['Approximate simulation with local artwork · real rendering may vary.', 'Simulação aproximada com arte local · a renderização real pode variar.', 'Simulation approximative avec visuel local · le rendu réel peut varier.'],
    'Backdrops desactivados · se conserva el fondo original.': ['Backdrops disabled · original background kept.', 'Backdrops desativados · fundo original mantido.', 'Backdrops désactivés · arrière-plan original conservé.'],
    'Simulación de ficha · las notas reales dependen de las fuentes disponibles.': ['Details simulation · real ratings depend on available sources.', 'Simulação da ficha · as notas reais dependem das fontes disponíveis.', 'Simulation de fiche · les notes réelles dépendent des sources disponibles.'],
    'Información desactivada · esta vista no se aplicará.': ['Information disabled · this view will not be applied.', 'Informações desativadas · esta visão não será aplicada.', 'Informations désactivées · cette vue ne sera pas appliquée.'],
    'La tarjeta y el recurso meta los controla «Información» en el estudio.': ['The card and meta resource are controlled by “Information” in the studio.', 'O cartão e o recurso meta são controlados por “Informações” no estúdio.', 'La carte et la ressource meta sont contrôlées par « Informations » dans le studio.'],
    'Información · póster original': ['Information · original poster', 'Informações · pôster original', 'Informations · affiche originale'],
    'OpenPosterDB (clave pública)': ['OpenPosterDB (public key)', 'OpenPosterDB (chave pública)', 'OpenPosterDB (clé publique)'],
    'Póster original': ['Original poster', 'Pôster original', 'Affiche originale'],
    'Añade una clave API de RPDB para usar este proveedor.': ['Add an RPDB API key to use this provider.', 'Adicione uma chave API do RPDB para usar este provedor.', 'Ajoutez une clé API RPDB pour utiliser ce fournisseur.'],
    '2026 · Ciencia ficción · 2 h 18 min': ['2026 · Science fiction · 2 h 18 min', '2026 · Ficção científica · 2 h 18 min', '2026 · Science-fiction · 2 h 18 min'],
    'Una exploradora contempla un mundo que nunca debió existir. La ficha conserva esta carátula y muestra las puntuaciones como texto y enlaces.': ['An explorer contemplates a world that should never have existed. Details keeps this artwork and shows ratings as text and links.', 'Uma exploradora contempla um mundo que nunca deveria existir. A ficha mantém esta capa e mostra as notas como texto e links.', 'Une exploratrice contemple un monde qui n’aurait jamais dû exister. La fiche conserve ce visuel et affiche les notes sous forme de texte et de liens.'],
    'Portada local de la película ficticia Horizonte Violeta': ['Local artwork for the fictional movie Horizonte Violeta', 'Capa local do filme fictício Horizonte Violeta', 'Visuel local du film fictif Horizonte Violeta'],
    'Backdrop local de la película ficticia Horizonte Violeta': ['Local backdrop for the fictional movie Horizonte Violeta', 'Backdrop local do filme fictício Horizonte Violeta', 'Backdrop local du film fictif Horizonte Violeta'],
    'Imagen real de demostración de OpenPosterDB': ['OpenPosterDB demo real image', 'Imagem real de demonstração do OpenPosterDB', 'Image réelle de démonstration OpenPosterDB'],
    'Tu clave personal de RPDB': ['Your personal RPDB key', 'Sua chave pessoal do RPDB', 'Votre clé RPDB personnelle'],
    'Clave pública': ['Public key', 'Chave pública', 'Clé publique'],
    'Información desactivada': ['Information disabled', 'Informações desativadas', 'Informations désactivées'],
    'Revisa el límite de notas: debe ser un entero entre 0 y 10.': ['Check the rating limit: it must be a whole number from 0 to 10.', 'Verifique o limite de notas: deve ser um número inteiro entre 0 e 10.', 'Vérifiez la limite de notes : il doit s’agir d’un nombre entier entre 0 et 10.'],
    'Para OpenPosterDB elige al menos una fuente compatible, o pon el límite de notas en 0.': ['For OpenPosterDB choose at least one compatible source, or set the rating limit to 0.', 'Para o OpenPosterDB escolha pelo menos uma fonte compatível, ou defina o limite de notas como 0.', 'Pour OpenPosterDB, choisissez au moins une source compatible ou réglez la limite de notes sur 0.'],
    'Puedes desactivar todas las fuentes si prefieres usar Magnetar solo para buscar enlaces. La clave de TMDb viaja únicamente en tu enlace personal: no lo compartas. El diseño de pósters está en el estudio siguiente.': ['You can disable all sources to use Magnetar only for finding links. The TMDb key travels only in your personal link: do not share it. Poster design is in the next studio.', 'Você pode desativar todas as fontes para usar o Magnetar apenas para buscar links. A chave TMDb viaja somente no seu link pessoal: não o compartilhe. O design dos pôsteres está no próximo estúdio.', 'Vous pouvez désactiver toutes les sources pour utiliser Magnetar uniquement pour trouver des liens. La clé TMDb voyage uniquement dans votre lien personnel : ne le partagez pas. Le design des affiches se trouve dans le studio suivant.']
  };
  const localeIndex = () => Math.max(0, ['es', 'en', 'pt', 'fr'].indexOf(window.configI18n?.locale || 'es'));
  const t = text => {
    const index = localeIndex();
    if (index === 0) return text;
    return translations[text]?.[index - 1] || text;
  };

  const fields = {
    badgeStyle: document.querySelector('#openposterdb-badge-style'),
    labelStyle: document.querySelector('#openposterdb-label-style'),
    badgeSize: document.querySelector('#openposterdb-badge-size'),
    badgeShape: document.querySelector('#openposterdb-badge-shape'),
    badgeBackground: document.querySelector('#openposterdb-badge-background'),
    ratingsLimit: document.querySelector('#openposterdb-ratings-limit'),
    backdrops: document.querySelector('#openposterdb-backdrops')
  };
  const posterImage = document.querySelector('#studio-poster-image');
  const backdropImage = document.querySelector('#studio-backdrop-image');
  const realButton = document.querySelector('#studio-real-button');
  const offlineInput = document.querySelector('#ratings-offline');
  let legacyToken = false;
  let dirty = false;
  let currentView = 'poster';
  let realTimer = null;
  let realRequest = 0;
  let lastSources = [...ALL_SOURCES];

  const managed = () => !legacyToken || dirty;
  const selectedMode = () => infoInput.checked && posterInput.checked ? 'both' : infoInput.checked ? 'info' : posterInput.checked ? 'poster' : null;
  const compatibleSources = () => lastSources.filter(source => SOURCES[source]);
  const unsupportedSources = () => lastSources.filter(source => ['metacriticuser', 'filmaffinity'].includes(source));

  function enforceOffline() {
    if (offlineInput?.checked && managed() && posterInput.checked) {
      posterInput.checked = false;
      infoInput.checked = true;
      dirty = true;
    }
  }

  function readOptions() {
    const position = form.querySelector('[name="openPosterPosition"]:checked')?.value || DEFAULTS.position;
    const options = { position, backdrops: Boolean(fields.backdrops?.checked) };
    for (const key of ['badgeStyle', 'labelStyle', 'badgeSize', 'badgeShape', 'badgeBackground']) {
      options[key] = ALLOWED[key].includes(fields[key]?.value) ? fields[key].value : DEFAULTS[key];
    }
    const rawLimit = fields.ratingsLimit?.value ?? '';
    const limit = Number(rawLimit);
    const valid = rawLimit !== '' && Number.isInteger(limit) && limit >= 0 && limit <= 10;
    options.ratingsLimit = valid ? limit : DEFAULTS.ratingsLimit;
    return { options, valid };
  }

  function sparseOptions(options) {
    const result = {};
    for (const [key, value] of Object.entries(options)) {
      if (value !== DEFAULTS[key]) result[key] = value;
    }
    return result;
  }

  function getConfig() {
    enforceOffline();
    const { options, valid } = readOptions();
    return {
      displayMode: managed() ? selectedMode() : undefined,
      managed: managed(), infoEnabled: infoInput.checked, posterEnabled: posterInput.checked,
      posterOptions: sparseOptions(options), optionsValid: valid
    };
  }

  function setOptions(raw = {}) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const position = ALLOWED.position.includes(source.position) ? source.position : DEFAULTS.position;
    const radio = form.querySelector(`[name="openPosterPosition"][value="${position}"]`);
    if (radio) radio.checked = true;
    for (const key of ['badgeStyle', 'labelStyle', 'badgeSize', 'badgeShape', 'badgeBackground']) {
      if (fields[key]) fields[key].value = ALLOWED[key].includes(source[key]) ? source[key] : DEFAULTS[key];
    }
    if (fields.ratingsLimit) fields.ratingsLimit.value = String(Number.isInteger(source.ratingsLimit) && source.ratingsLimit >= 0 && source.ratingsLimit <= 10 ? source.ratingsLimit : DEFAULTS.ratingsLimit);
    if (fields.backdrops) fields.backdrops.checked = source.backdrops === true;
  }

  function applyConfig(config) {
    legacyToken = config.displayMode === undefined;
    dirty = false;
    const provider = PROVIDERS.includes(config.posterProvider)
      ? config.posterProvider
      : (typeof config.rpdbKey === 'string' && config.rpdbKey.trim() ? 'rpdb' : 'none');
    providerSelect.value = provider;
    const hasLegacyPoster = provider !== 'none' || Boolean(config.rpdbKey);
    const hasLegacyInfo = Boolean(config.ratings?.enabled || config.ratings?.includeMeta || config.ratings?.episodes
      || config.ratings?.publicLookup || config.ratings?.publicAggregator || config.ratings?.offline);
    infoInput.checked = config.displayMode ? config.displayMode !== 'poster' : hasLegacyInfo;
    posterInput.checked = config.displayMode ? config.displayMode !== 'info' : hasLegacyPoster;
    if (!infoInput.checked && !posterInput.checked && !legacyToken) infoInput.checked = true;
    setOptions(config.posterOptions || {});
    resetRealImages();
    render();
  }

  function reset() {
    legacyToken = false;
    dirty = false;
    infoInput.checked = true;
    posterInput.checked = false;
    providerSelect.value = 'openposterdb';
    setOptions({});
    currentView = 'poster';
    resetRealImages();
    render();
  }

  function translateDirectText(element, text) {
    const textNode = [...element.childNodes].find(node => node.nodeType === 3 && node.textContent.trim());
    if (textNode) textNode.textContent = textNode.textContent.replace(textNode.textContent.trim(), text);
    else if (!element.children.length) element.textContent = text;
  }

  function translateStatic() {
    for (const element of document.querySelectorAll('[data-studio-i18n]')) {
      translateDirectText(element, t(element.dataset.studioI18n));
    }
    for (const element of document.querySelectorAll('[data-studio-aria]')) {
      element.setAttribute('aria-label', t(element.dataset.studioAria));
    }
    const navigation = document.querySelector('.config-navigation a[href="#poster-section"]');
    if (navigation) translateDirectText(navigation, t('Póster y ficha'));
    const rpdb = document.querySelector('#rpdb-key');
    if (rpdb) {
      rpdb.placeholder = t('Tu clave personal de RPDB');
      rpdb.setAttribute('aria-label', t('Clave API de RPDB'));
    }
  }

  function makeBadge(sourceId, options, override = null) {
    const sample = SOURCES[sourceId];
    if (!sample) return null;
    const badge = document.createElement('span');
    badge.className = 'studio-badge';
    badge.dataset.source = sourceId;
    const label = document.createElement('span');
    label.className = 'studio-badge__label';
    label.textContent = override?.label || sample[options.labelStyle === 't' ? 'text' : options.labelStyle === 'i' ? 'icon' : 'official'];
    const value = document.createElement('strong');
    value.textContent = override?.value || sample.value;
    badge.append(label, value);
    return badge;
  }

  function badgeState() {
    const { options } = readOptions();
    if (!posterInput.checked || offlineInput?.checked || providerSelect.value === 'none') return { items: [], options, visible: false };
    if (providerSelect.value === 'betterposters') {
      const source = BETTER_SOURCE[document.querySelector('#poster-rating-source')?.value] || 'imdb';
      return { items: [source], options: { ...options, ratingsLimit: 1 }, visible: true, override: document.querySelector('#poster-rating-source')?.value === 'avg' ? { label: 'Avg', value: '8.6' } : null };
    }
    if (providerSelect.value === 'rpdb') {
      const key = document.querySelector('#rpdb-key')?.value.trim() || '';
      return { items: key ? ['imdb', 'tomatoes', 'metacritic'] : [], options, visible: Boolean(key) };
    }
    if (providerSelect.value !== 'openposterdb') return { items: [], options, visible: false };
    const items = compatibleSources().slice(0, options.ratingsLimit);
    return { items, options, visible: items.length > 0 };
  }

  function renderBadgeLayer(layer, state, backdrop = false) {
    if (!layer) return;
    const { options } = state;
    const visible = state.visible && (!backdrop || (providerSelect.value === 'openposterdb' && fields.backdrops?.checked));
    layer.className = `studio-badge-layer position-${options.position} style-${options.badgeStyle} label-${options.labelStyle} size-${options.badgeSize} shape-${options.badgeShape} background-${options.badgeBackground}`;
    const badges = visible ? state.items.map(source => makeBadge(source, options, state.override)).filter(Boolean) : [];
    layer.replaceChildren(...badges);
    layer.hidden = !badges.length;
  }

  function currentImage() {
    return currentView === 'backdrop' ? backdropImage : posterImage;
  }

  function setPreviewStatus() {
    const status = document.querySelector('#studio-preview-status');
    const image = currentImage();
    const real = currentView !== 'info' && image?.dataset.real === 'true';
    const error = currentView !== 'info' && Boolean(image?.dataset.error);
    status.dataset.real = String(real);
    status.dataset.error = String(error);
    status.textContent = t(currentView === 'info' ? 'Simulación local · JSON' : real ? 'Imagen real · OpenPosterDB' : error ? 'Imagen real no disponible' : 'Simulación local');
  }

  function renderCaption(state) {
    const compatible = compatibleSources();
    let key;
    if (currentView === 'info') {
      key = infoInput.checked ? 'Simulación de ficha · las notas reales dependen de las fuentes disponibles.' : 'Información desactivada · esta vista no se aplicará.';
    } else if (!posterInput.checked) {
      key = currentView === 'backdrop' ? 'Backdrops desactivados · se conserva el fondo original.' : 'Póster desactivado · se conserva la carátula original.';
    } else if (offlineInput?.checked) {
      key = 'Modo local · no se cargan badges externos.';
    } else if (providerSelect.value === 'none') {
      key = currentView === 'backdrop' ? 'Backdrops desactivados · se conserva el fondo original.' : 'Imagen estándar · no se aplican badges.';
    } else if (currentView === 'backdrop' && (!fields.backdrops?.checked || providerSelect.value !== 'openposterdb')) {
      key = 'Backdrops desactivados · se conserva el fondo original.';
    } else if (providerSelect.value === 'openposterdb' && !compatible.length && state.options.ratingsLimit !== 0) {
      key = 'Sin fuentes compatibles · se conserva la imagen original.';
    } else if (currentImage()?.dataset.real === 'true') {
      key = 'Imagen real cargada desde OpenPosterDB para tt0133093; puede variar por título.';
    } else {
      key = 'Simulación aproximada con arte local · el render real puede variar.';
    }
    document.querySelector('#studio-preview-caption').textContent = t(key);
  }

  function render(context = {}) {
    enforceOffline();
    if (Array.isArray(context.sources)) lastSources = [...context.sources];
    const { options, valid } = readOptions();
    const mode = selectedMode();
    const modeBadge = document.querySelector('#poster-mode-badge');
    modeBadge.textContent = t(mode === 'both' ? 'Información + Póster' : mode === 'info' ? 'Información' : mode === 'poster' ? 'Póster' : 'Sin mejoras');
    let help = mode === 'both' ? 'Información y póster activos: controles independientes.'
      : mode === 'info' ? 'Información activa: notas en ficha y tarjeta; carátula original.'
        : mode === 'poster' ? 'Póster activo: la información permanece desactivada.'
          : 'Configuración heredada sin Información ni póster personalizado.';
    const offlineHelp = offlineInput?.checked ? ` ${t('Modo local: el póster externo está desactivado.')}` : '';
    document.querySelector('#display-mode-help').textContent = `${t(help)}${offlineHelp}`;

    const provider = providerSelect.value;
    document.querySelector('#poster-provider-panel').hidden = !posterInput.checked;
    document.querySelector('#openposterdb-notice').hidden = provider !== 'openposterdb';
    document.querySelector('#openposterdb-design').hidden = !(posterInput.checked && provider === 'openposterdb' && !offlineInput?.checked);
    document.querySelector('#poster-rating-source-wrap').hidden = !(posterInput.checked && provider === 'betterposters');
    document.querySelector('#betterposters-hint').hidden = !(posterInput.checked && provider === 'betterposters');
    document.querySelector('#rpdb-key-wrap').hidden = !(posterInput.checked && provider === 'rpdb');
    document.querySelector('#rpdb-key-hint').hidden = !(posterInput.checked && provider === 'rpdb');
    document.querySelector('#standard-poster-note').hidden = !(posterInput.checked && provider === 'none');
    posterInput.disabled = Boolean(offlineInput?.checked && managed());
    document.querySelector('#ratings-enabled-choice').hidden = managed();
    document.querySelector('#ratings-include-meta-choice').hidden = managed();
    const presentationNote = document.querySelector('#ratings-presentation-note');
    if (presentationNote) presentationNote.hidden = !managed();

    const compatible = compatibleSources();
    const unsupported = unsupportedSources();
    const warning = document.querySelector('#openposterdb-source-warning');
    let warningText = t('Fuentes compatibles: {n}. El proveedor sólo puede mostrar las notas disponibles.').replace('{n}', compatible.length);
    let hasWarning = false;
    if (offlineInput?.checked) { warningText = t('Modo local activo: no se cargarán imágenes ni notas externas.'); hasWarning = true; }
    else if (options.ratingsLimit === 0) warningText = t('Límite 0: la imagen se generará sin badges.');
    else if (!compatible.length) { warningText = t('Ninguna fuente seleccionada tiene equivalente en OpenPosterDB: se conserva la imagen original.'); hasWarning = true; }
    else if (unsupported.length) warningText = t('Metacritic User y FilmAffinity no están entre las fuentes admitidas por OpenPosterDB; se omiten sólo en los badges.');
    warning.textContent = warningText;
    warning.dataset.warning = String(hasWarning);
    document.querySelector('#openposterdb-ratings-limit-output').textContent = fields.ratingsLimit?.value || '0';

    const state = badgeState();
    renderBadgeLayer(document.querySelector('#studio-poster-badges'), state);
    renderBadgeLayer(document.querySelector('#studio-backdrop-badges'), state, true);
    const infoRatings = document.querySelector('#studio-info-ratings');
    const chips = infoInput.checked ? lastSources.map(source => {
      const chip = document.createElement('span');
      const sample = SOURCES[source];
      chip.textContent = sample ? `${sample.official} ${sample.value}` : source === 'metacriticuser' ? 'MC User 8.2' : 'FA 7.9';
      return chip;
    }) : [];
    infoRatings.replaceChildren(...chips);
    const infoCard = document.querySelector('#studio-info-preview');
    infoCard.querySelector('.studio-info-card__meta').textContent = t('2026 · Ciencia ficción · 2 h 18 min');
    infoCard.querySelector('.studio-info-card__description').textContent = t('Una exploradora contempla un mundo que nunca debió existir. La ficha conserva esta carátula y muestra las puntuaciones como texto y enlaces.');

    for (const frame of document.querySelectorAll('[data-studio-frame]')) frame.hidden = frame.dataset.studioFrame !== currentView;
    document.querySelector('#studio-stage').dataset.view = currentView;
    for (const button of document.querySelectorAll('[data-studio-view]')) button.setAttribute('aria-pressed', String(button.dataset.studioView === currentView));
    posterImage.alt = t(posterImage.dataset.real === 'true' ? 'Imagen real de demostración de OpenPosterDB' : 'Portada local de la película ficticia Horizonte Violeta');
    backdropImage.alt = t(backdropImage.dataset.real === 'true' ? 'Imagen real de demostración de OpenPosterDB' : 'Backdrop local de la película ficticia Horizonte Violeta');
    setPreviewStatus();
    renderCaption(state);

    const image = currentImage();
    const pending = currentView !== 'info' && image?.dataset.pending === 'true';
    const real = currentView !== 'info' && image?.dataset.real === 'true';
    const canLoad = currentView !== 'info' && posterInput.checked && provider === 'openposterdb'
      && !offlineInput?.checked && (compatible.length > 0 || options.ratingsLimit === 0) && valid
      && (currentView === 'poster' || fields.backdrops?.checked);
    realButton.disabled = pending || !canLoad && !real;
    realButton.textContent = t(pending ? 'Cargando imagen real…' : real ? 'Volver a simulación' : 'Cargar imagen real');
    document.querySelector('#studio-real-hint').textContent = t(currentView === 'info' ? 'OpenPosterDB no sustituye el agregador JSON de la ficha.' : 'Sólo este botón contacta con OpenPosterDB; usa tt0133093 / movie-603 de demostración.');
    const error = document.querySelector('#studio-real-error');
    error.hidden = currentView === 'info' || !image?.dataset.error;
    error.textContent = t(image?.dataset.error === 'timeout' ? 'La solicitud real superó el tiempo de espera. Se restauró la simulación local.' : 'No se pudo cargar la imagen real. Se restauró la simulación local; inténtalo de nuevo o usa la imagen estándar.');
  }

  function buildRealUrl(view = currentView) {
    const { options, valid } = readOptions();
    if (!valid) return null;
    const order = compatibleSources().map(source => SOURCES[source].key);
    if (!order.length && options.ratingsLimit !== 0) return null;
    const included = new Set(order);
    const exclude = SOURCE_KEYS.filter(key => !included.has(key));
    const path = view === 'backdrop'
      ? 'https://openposterdb.com/t0-free-rpdb/tmdb/backdrop-default/movie-603.jpg'
      : 'https://openposterdb.com/t0-free-rpdb/imdb/poster-default/tt0133093.jpg';
    const query = new URLSearchParams({
      position: options.position, badge_style: options.badgeStyle, label_style: options.labelStyle,
      badge_size: options.badgeSize, badge_shape: options.badgeShape,
      badge_background: options.badgeBackground, ratings_limit: String(options.ratingsLimit),
      ratings_order: order.join(','), ratings_exclude: exclude.join(',')
    });
    return `${path}?${query}`;
  }

  function clearRealTimer() {
    if (realTimer !== null) clearTimeout(realTimer);
    realTimer = null;
  }

  function resetRealImage(image, localSrc) {
    if (!image) return;
    image.dataset.pending = 'false';
    image.dataset.real = 'false';
    image.dataset.error = '';
    image.src = localSrc;
  }

  function resetRealImages() {
    realRequest++;
    clearRealTimer();
    resetRealImage(posterImage, '/images/studio-poster.jpg');
    resetRealImage(backdropImage, '/images/studio-backdrop.jpg');
  }

  function loadReal() {
    const image = currentImage();
    if (!image || currentView === 'info') return;
    if (image.dataset.real === 'true') {
      resetRealImages();
      render();
      return;
    }
    const view = currentView;
    const localSrc = view === 'backdrop' ? '/images/studio-backdrop.jpg' : '/images/studio-poster.jpg';
    const url = buildRealUrl(view);
    if (!url || realButton.disabled) return;
    const request = ++realRequest;
    clearRealTimer();
    image.dataset.pending = 'true';
    image.dataset.real = 'false';
    image.dataset.error = '';
    image.alt = t('Imagen real de demostración de OpenPosterDB');
    render();
    realTimer = setTimeout(() => {
      if (request !== realRequest || image.dataset.pending !== 'true') return;
      image.dataset.pending = 'false';
      image.dataset.error = 'timeout';
      image.src = localSrc;
      render();
    }, 12000);
    // Único punto de contacto externo del configurador: una acción explícita del usuario.
    image.src = url;
  }

  for (const [image, local] of [[posterImage, '/images/studio-poster.jpg'], [backdropImage, '/images/studio-backdrop.jpg']]) {
    image.addEventListener('load', () => {
      if (image.dataset.pending !== 'true') return;
      clearRealTimer();
      image.dataset.pending = 'false';
      image.dataset.real = 'true';
      image.dataset.error = '';
      render();
    });
    image.addEventListener('error', () => {
      if (image.dataset.pending !== 'true') return;
      clearRealTimer();
      image.dataset.pending = 'false';
      image.dataset.real = 'false';
      image.dataset.error = 'http';
      image.src = local;
      render();
    });
  }

  form.addEventListener('change', event => {
    const target = event.target;
    const inStudio = Boolean(target.closest?.('#poster-section'));
    if (inStudio) dirty = true;
    if (target === infoInput || target === posterInput) {
      dirty = true;
      if (!infoInput.checked && !posterInput.checked) {
        // Cambiar de una sola opción a la otra nunca deja un modo nuevo inválido.
        if (target === infoInput) posterInput.checked = true;
        else infoInput.checked = true;
      }
      if (target === posterInput && posterInput.checked && providerSelect.value === 'none') providerSelect.value = 'openposterdb';
    }
    if (target === providerSelect && !posterInput.checked) posterInput.checked = true;
    if (target === offlineInput) {
      dirty = true;
      if (offlineInput.checked) {
        posterInput.checked = false;
        infoInput.checked = true;
      }
    }
    if (target === document.querySelector('#ratings-public-aggregator') && target.checked) {
      dirty = true;
      infoInput.checked = true;
    }
    if (inStudio || target === offlineInput || target?.name === 'ratingSources') resetRealImages();
    render();
  });
  form.addEventListener('input', event => {
    const target = event.target;
    if (target === fields.ratingsLimit || target?.name === 'openPosterPosition') dirty = true;
    if (target === document.querySelector('#rpdb-key') && target.value.trim()) {
      dirty = true;
      providerSelect.value = 'rpdb';
      posterInput.checked = true;
      resetRealImages();
    }
    if (target.closest?.('#poster-section')) {
      dirty = true;
      resetRealImages();
      render();
    }
  }, true);
  for (const button of document.querySelectorAll('[data-studio-view]')) {
    button.addEventListener('click', () => { currentView = button.dataset.studioView; render(); });
  }
  realButton.addEventListener('click', loadReal);
  window.addEventListener('config-locale-change', () => { translateStatic(); render(); });
  document.addEventListener('DOMContentLoaded', () => { translateStatic(); render(); }, { once: true });

  window.magnetarPosterStudio = {
    applyConfig, getConfig, reset, render, t, buildRealUrl,
    get view() { return currentView; }
  };
  translateStatic();
  render();
})();
