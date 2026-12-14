// La región seleccionada aproxima el idioma de la tarjeta de comunidad cuando no hay preferencia explícita.
export const DISCORD_INVITE_URL = 'https://discord.gg/t9CV2jXRVN';

const messages = {
  es: `💬 Únete a nuestro Discord\n${DISCORD_INVITE_URL}`,
  en: `💬 Join our Discord\n${DISCORD_INVITE_URL}`,
  pt: `💬 Entre no nosso Discord\n${DISCORD_INVITE_URL}`,
  fr: `💬 Rejoignez notre Discord\n${DISCORD_INVITE_URL}`,
  de: `💬 Tritt unserem Discord bei\n${DISCORD_INVITE_URL}`,
  it: `💬 Unisciti al nostro Discord\n${DISCORD_INVITE_URL}`,
  ja: `💬 Discordに参加する\n${DISCORD_INVITE_URL}`,
  ko: `💬 Discord 커뮤니티 참여하기\n${DISCORD_INVITE_URL}`,
  zh: `💬 加入我们的 Discord\n${DISCORD_INVITE_URL}`,
  ar: `💬 انضم إلى مجتمعنا على Discord\n${DISCORD_INVITE_URL}`,
  hi: `💬 हमारे Discord से जुड़ें\n${DISCORD_INVITE_URL}`,
  ru: `💬 Присоединяйтесь к нашему Discord\n${DISCORD_INVITE_URL}`,
  uk: `💬 Приєднуйтесь до нашого Discord\n${DISCORD_INVITE_URL}`,
  tr: `💬 Discord sunucumuza katıl\n${DISCORD_INVITE_URL}`,
  nl: `💬 Word lid van onze Discord\n${DISCORD_INVITE_URL}`,
  pl: `💬 Dołącz do naszego Discorda\n${DISCORD_INVITE_URL}`,
  sv: `💬 Gå med i vår Discord\n${DISCORD_INVITE_URL}`,
  da: `💬 Kom med på vores Discord\n${DISCORD_INVITE_URL}`,
  no: `💬 Bli med på vår Discord\n${DISCORD_INVITE_URL}`,
  nb: `💬 Bli med på vår Discord\n${DISCORD_INVITE_URL}`,
  fi: `💬 Liity Discord-yhteisöömme\n${DISCORD_INVITE_URL}`,
  el: `💬 Μπείτε στο Discord μας\n${DISCORD_INVITE_URL}`,
  he: `💬 הצטרפו ל-Discord שלנו\n${DISCORD_INVITE_URL}`,
  cs: `💬 Připojte se na náš Discord\n${DISCORD_INVITE_URL}`,
  ro: `💬 Alătură-te pe Discord\n${DISCORD_INVITE_URL}`,
  hu: `💬 Csatlakozz a Discordunkhoz\n${DISCORD_INVITE_URL}`,
  th: `💬 เข้าร่วม Discord ของเรา\n${DISCORD_INVITE_URL}`,
  id: `💬 Gabung ke Discord kami\n${DISCORD_INVITE_URL}`,
  vi: `💬 Tham gia Discord của chúng tôi\n${DISCORD_INVITE_URL}`
};

const regions = [
  ['es', 'AR BO CL CO CR CU DO EC ES GQ GT HN MX NI PA PE PR PY SV UY VE'],
  ['pt', 'AO BR CV GW MZ PT ST TL'],
  ['fr', 'BE BF BJ CD CF CG CI CM DJ FR GA GN HT LU MC MG ML NE RW SC SN TD TG'],
  ['de', 'AT CH DE LI'],
  ['it', 'IT SM VA'],
  ['ar', 'AE BH DZ EG IQ JO KW LB LY MA MR OM PS QA SA SD SY TN YE'],
  ['ru', 'BY KG KZ RU'],
  ['zh', 'CN HK MO TW']
];

const single = {
  JP: 'ja', KR: 'ko', IN: 'hi', UA: 'uk', TR: 'tr', NL: 'nl', SR: 'nl', PL: 'pl',
  SE: 'sv', DK: 'da', NO: 'no', FI: 'fi', GR: 'el', CY: 'el', IL: 'he', CZ: 'cs',
  RO: 'ro', MD: 'ro', HU: 'hu', TH: 'th', ID: 'id', VN: 'vi'
};

const byRegion = Object.fromEntries([
  ...regions.flatMap(([lang, list]) => list.split(' ').map((code) => [code, lang])),
  ...Object.entries(single)
]);

export function supportLanguage(region) {
  const code = typeof region === 'string' ? region.trim().toUpperCase() : '';
  return messages[byRegion[code]] ? byRegion[code] : 'en';
}

export function supportTitle(region) {
  return messages[supportLanguage(region)];
}
