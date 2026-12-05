// Test fixtures only; never used by the production server.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const value = String(url);
  if (value.startsWith('https://v3-cinemeta.strem.io/meta/')) return Response.json({ meta: { name: 'Example', releaseInfo: '2020' } });
  if (value.startsWith('https://api.knaben.org/')) return Response.json({ hits: [{ title: 'Example 2020 1080p Latino', hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', seeders: 3 }] });
  if (value.startsWith('https://theblackholebay.lol/')) return Response.json({ results: [] });
  if (value.startsWith('https://torrents-csv.com/')) return Response.json({ torrents: [] });
  if (value.startsWith('https://apibay.org/')) return Response.json([]);
  if (value.startsWith('https://vimeus.net/')) return new Response('<script id="data">{"embeds":[{"url":"https://vimeos.net/embed-123.html"}]}</script>');
  if (value.startsWith('https://vimeos.net/')) return new Response('file: "https://cdn.example/video.m3u8"; file: "https://cdn.example/video.mp4"');
  return realFetch(url, options);
};
