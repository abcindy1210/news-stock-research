const SOURCES = [
  { id: "bbc-world", name: "BBC News - World", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
  { id: "bbc-business", name: "BBC News - Business", url: "https://feeds.bbci.co.uk/news/business/rss.xml" },
  { id: "udn-global-daily", name: "udn Global 轉角國際新聞 Daily Podcast", url: "https://feeds.soundon.fm/podcasts/4f4a009b-d95b-4590-85cf-d5e050ead84e.xml" }
];

function decodeXml(value) {
  return value
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/<[^>]+>/g, "")
    .trim();
}

function text(node, tag) {
  const match = node.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? decodeXml(match[1]) : "";
}

function parseItems(xml, source) {
  return [...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi)].map(([item]) => {
    const title = text(item, "title");
    const link = text(item, "link");
    const guid = text(item, "guid") || link;
    const publishedAt = text(item, "pubDate");
    const publishedMs = Date.parse(publishedAt);
    return {
      source_id: source.id,
      source_name: source.name,
      external_id: guid || link || title,
      title,
      url: link,
      published_at: Number.isFinite(publishedMs) ? new Date(publishedMs).toISOString() : null,
      fetched_at: new Date().toISOString()
    };
  }).filter(item => item.title && item.url);
}

async function persistToSupabase(items) {
  const baseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!baseUrl || !serviceKey) {
    return { configured: false, insertedOrUpdated: 0, message: "Supabase environment variables are not configured." };
  }
  if (items.length === 0) return { configured: true, insertedOrUpdated: 0 };

  const response = await fetch(
    `${baseUrl.replace(/\/$/, "")}/rest/v1/news_events?on_conflict=source_id,external_id`,
    {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal"
      },
      body: JSON.stringify(items)
    }
  );
  if (!response.ok) throw new Error(`Supabase REST returned HTTP ${response.status}`);
  return { configured: true, insertedOrUpdated: items.length };
}

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (req.method === "POST") {
    const expected = process.env.RESEARCH_INGEST_TOKEN;
    const supplied = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (!expected || supplied !== expected) {
      return res.status(401).json({ error: "Unauthorized scheduled ingestion request." });
    }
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
  let persistence = { configured: false, insertedOrUpdated: 0, message: "GET requests do not write to the database." };
  if (req.method === "POST") {
    try {
      persistence = await persistToSupabase(items);
    } catch (error) {
      return res.status(502).json({
        fetchedAt: new Date().toISOString(),
        sourceResults: results.map(({ sourceId, ok, error }) => ({ sourceId, ok, error })),
        count: items.length,
        persistence: { configured: true, ok: false, error: error.message }
      });
    }
  }

  return res.status(200).json({
    fetchedAt: new Date().toISOString(),
    note: "BBC RSS headlines only. This endpoint does not perform AI analysis, fetch Taiwan stock prices, or make trading decisions.",
    sourceResults: results.map(({ sourceId, ok, error }) => ({ sourceId, ok, error })),
    count: items.length,
    persistence,
    items
  });
}
