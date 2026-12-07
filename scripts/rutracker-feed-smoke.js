const url = 'https://feed.rutracker.cc/atom';
let response;
try {
  response = await fetch(url, {
    headers: { accept: 'application/atom+xml, application/xml;q=0.9, */*;q=0.8', 'user-agent': 'StreamFlix feed connectivity smoke test' },
    signal: AbortSignal.timeout(20_000)
  });
} catch (error) {
  console.error(`Feed request failed: ${error.cause?.code || error.name}: ${error.cause?.message || error.message}`);
  process.exit(1);
}
const body = await response.text();
console.log(`URL: ${url}`);
console.log(`HTTP: ${response.status} ${response.statusText}`);
console.log(`Content-Type: ${response.headers.get('content-type') || '(missing)'}`);
console.log(`Body bytes: ${Buffer.byteLength(body)}`);
if (!response.ok) throw new Error(`Feed returned HTTP ${response.status}`);
if (!/<(?:[\w.-]+:)?feed\b/i.test(body)) throw new Error('Response is not an Atom feed');
const title = body.match(/<(?:[\w.-]+:)?title\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?title\s*>/i)?.[1]
  ?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, '').trim();
const entries = [...body.matchAll(/<(?:[\w.-]+:)?entry\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?entry\s*>/gi)].map(([, entry]) => entry);
const sample = entries.slice(0, 3).map(entry => {
  const entryTitle = entry.match(/<(?:[\w.-]+:)?title\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?title\s*>/i)?.[1]
    ?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, '').trim() || '(no title)';
  const links = [...entry.matchAll(/<(?:[\w.-]+:)?link\b([^>]*)\/?\s*>/gi)].map(([, attrs]) => {
    const href = attrs.match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2];
    const rel = attrs.match(/\brel\s*=\s*(["'])(.*?)\1/i)?.[2] || 'alternate';
    return href ? `${rel}: ${href}` : null;
  }).filter(Boolean);
  return { title: entryTitle, links };
});
console.log(`Feed title: ${title || '(none)'}`);
console.log(`Entries: ${entries.length}`);
console.log('Sample entries:', JSON.stringify(sample, null, 2));
if (entries.length === 0) console.log('The feed is reachable and valid Atom, but currently has no entries.');
