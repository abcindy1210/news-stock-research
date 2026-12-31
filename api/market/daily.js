const FEEDS = [
  {
    market: "TWSE",
    url: "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL",
    fields: {
      ticker: ["Code", "證券代號", "股票代號"],
      name: ["Name", "證券名稱", "股票名稱"],
      open: ["OpeningPrice", "開盤價"],
      high: ["HighestPrice", "最高價"],
      low: ["LowestPrice", "最低價"],
      close: ["ClosingPrice", "收盤價"],
      volume: ["TradeVolume", "成交股數"]
    }
  },
  {
    market: "TPEx",
    url: "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes",
    fields: {
      ticker: ["SecuritiesCompanyCode", "代號", "股票代號", "Code"],
      name: ["CompanyName", "名稱", "股票名稱", "Name"],
      open: ["OpeningPrice", "開盤", "開盤價"],
      high: ["HighestPrice", "最高", "最高價"],
      low: ["LowestPrice", "最低", "最低價"],
      close: ["ClosingPrice", "收盤", "收盤價"],
      volume: ["TradingShares", "成交股數", "成交量"]
    }
  }
];

function pick(row, keys) {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && row[key] !== "") return row[key];
  }
  return null;
}

function number(value) {
  if (value === null || value === undefined) return null;
  const cleaned = String(value).replace(/,/g, "").replace(/--|---|X/g, "").trim();
  if (!cleaned || cleaned === "-") return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function marketDate(row) {
  const raw = pick(row, ["Date", "資料日期", "日期", "交易日期"]);
  if (!raw) return null;
  const digits = String(raw).replace(/[^0-9]/g, "");
  if (digits.length === 8) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}T00:00:00+08:00`;
  // TWSE feeds may encode ROC dates without separators, e.g. 1140901.
  if (digits.length === 7) {
    const year = Number(digits.slice(0, 3)) + 1911;
    const month = digits.slice(3, 5);
    const day = digits.slice(5, 7);
    return `${year}-${month}-${day}T00:00:00+08:00`;
  }
  const roc = String(raw).match(/^(\d{2,3})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (roc) return `${Number(roc[1]) + 1911}-${roc[2].padStart(2, "0")}-${roc[3].padStart(2, "0")}T00:00:00+08:00`;
  return null;
}

function normalize(rows, feed, fetchedAt) {
  return rows.map(row => {
    const ticker = pick(row, feed.fields.ticker);
    const name = pick(row, feed.fields.name);
    const date = marketDate(row);
    if (!ticker || !date) return null;
    return {
      ticker: String(ticker).trim(),
      name: name ? String(name).trim() : null,
      market: feed.market,
      interval: "1d",
      bar_time: date,
      open: number(pick(row, feed.fields.open)),
      high: number(pick(row, feed.fields.high)),
      low: number(pick(row, feed.fields.low)),
      close: number(pick(row, feed.fields.close)),
      volume: number(pick(row, feed.fields.volume)),
      source: feed.market,
      fetched_at: fetchedAt
    };
  }).filter(Boolean);
}

async function persist(rows) {
  const baseUrl = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!baseUrl || !key) return { configured: false, upserted: 0 };
  if (!rows.length) return { configured: true, upserted: 0 };
  const url = `${baseUrl.replace(/\/$/, "")}/rest/v1/market_bars?on_conflict=ticker,interval,bar_time,source`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal"
    },
    body: JSON.stringify(rows.map(({ name, ...bar }) => bar))
  });
  if (!response.ok) throw new Error(`Supabase REST returned HTTP ${response.status}`);
  return { configured: true, upserted: rows.length };
}

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (req.method === "POST") {
    const expected = process.env.RESEARCH_INGEST_TOKEN;
    const supplied = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (!expected || supplied !== expected) return res.status(401).json({ error: "Unauthorized market ingestion request." });
  }

  const fetchedAt = new Date().toISOString();
  const results = await Promise.all(FEEDS.map(async feed => {
    try {
      const response = await fetch(feed.url, {
        headers: { "User-Agent": "NewsStockResearchLab/1.0 (+research project)" },
        signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) throw new Error(`Market source returned HTTP ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error("Unexpected market API response format");
      const bars = normalize(data, feed, fetchedAt);
      return { market: feed.market, ok: true, count: bars.length, bars };
    } catch (error) {
      return { market: feed.market, ok: false, count: 0, error: error.message, bars: [] };
    }
  }));

  const bars = results.flatMap(result => result.bars);
  let persistence = { configured: false, upserted: 0, message: "GET requests do not write to the database." };
  if (req.method === "POST") {
    try {
      persistence = await persist(bars);
    } catch (error) {
      return res.status(502).json({ fetchedAt, results: results.map(({ bars: _bars, ...summary }) => summary), persistence: { ok: false, error: error.message } });
    }
  }
  return res.status(200).json({
    fetchedAt,
    note: "Daily official-market snapshots only. These are post-close daily data, not intraday or real-time quotes. Verify source dates before using them in a simulation decision.",
    results: results.map(({ bars: _bars, ...summary }) => summary),
    count: bars.length,
    persistence,
    bars
  });
}
