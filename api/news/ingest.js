const SOURCES = [
  { id: "bbc-world", name: "BBC News - World", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
  { id: "bbc-business", name: "BBC News - Business", url: "https://feeds.bbci.co.uk/news/business/rss.xml" }
];

function text(node, tag) {
  const match = node.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? match[1].replace(/<!\\[CDATA\\[|\\]\\]>/g, "").replace(/<[^>]+>/g, "").trim() : "";
}

function parseItems(xml, source) {
  return [...xml.matchAll(/<item\\b[\\s\\S]*?<\\/item>/gi)].map(([item]) => {
    const title = text(item, "title");
    const link = text(item, "link");
    const guid = text(item, "guid") || link;
    const publishedAt = text(item, "pubDate");
    const publishedMs = Date.parse(publishedAt);
    return {
      sourceId: source.id,
      sourceName: source.name,
      externalId: guid || link || title,
      title,
      url: link,
      publishedAt: Number.isFinite(publishedMs) ? new Date(publishedMs).toISOString() : null,
      fetchedAt: new Date().toISOString()
    };
  }).filter(item => item.title && item.url);
}

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const results = await Promise.all(SOURCES.map(async source => {
    try {
      const response = await fetch(source.url, {
        headers: { "User-Agent": "NewsStockResearchLab/1.0 (+research project)" },
        signal: AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error(`RSS returned HTTP ${response.status}`);
      const xml = await response.text();
      return { sourceId: source.id, ok: true, items: parseItems(xml, source) };
    } catch (error) {
      return { sourceId: source.id, ok: false, error: error.message, items: [] };
    }
  }));

  const items = results.flatMap(result => result.items);
  return res.status(200).json({
    fetchedAt: new Date().toISOString(),
    note: "RSS headlines only. No AI analysis, market prices, trading decisions, or database writes are performed by this endpoint.",
    sourceResults: results.map(({ sourceId, ok, error }) => ({ sourceId, ok, error })),
    count: items.length,
    items
  });
}
