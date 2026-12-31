const MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";

function send(res, status, body) {
  return res.status(status).json(body);
}

async function supabaseRequest(path, options = {}) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error("Supabase server environment is not configured.");
  const response = await fetch(`${base.replace(/\/$/, "")}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  if (!response.ok) throw new Error(`Supabase returned HTTP ${response.status}`);
  return response.status === 204 ? null : response.json();
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, { error: "Method not allowed" });
  }

  const expected = process.env.RESEARCH_INGEST_TOKEN;
  const supplied = req.headers.authorization?.replace(/^Bearer\s+/i, "");
  if (!expected || supplied !== expected) return send(res, 401, { error: "Unauthorized analysis request." });
  if (!process.env.OPENAI_API_KEY) return send(res, 503, { error: "OPENAI_API_KEY is not configured on the server." });

  const { newsEventId } = req.body || {};
  if (!newsEventId || !/^[0-9a-f-]{36}$/i.test(newsEventId)) {
    return send(res, 400, { error: "A valid newsEventId is required." });
  }

  try {
    const events = await supabaseRequest(`news_events?id=eq.${encodeURIComponent(newsEventId)}&select=id,source_name,title,url,summary,published_at,fetched_at&limit=1`);
    const event = events?.[0];
    if (!event) return send(res, 404, { error: "News event not found." });

    const analyzedAt = new Date();
    const publishedAt = event.published_at ? new Date(event.published_at) : null;
    if (publishedAt && publishedAt > analyzedAt) {
      return send(res, 409, { error: "News publication timestamp is in the future; analysis was blocked." });
    }

    const prompt = `你是金融科技研究助理。請分析以下新聞可能如何影響臺灣上市櫃產業與股票，只做研究假設，不提供買賣指令。不可杜撰公司、代號或新聞中不存在的事實。若證據不足，請明確標示 unclear。回傳 JSON，欄位為：summary（繁體中文摘要）、direction（positive/negative/mixed/unclear）、confidence（0 到 1）、affected_industries（字串陣列）、affected_tickers（有明確根據才填的臺股代號陣列）、channels（可能傳導機制陣列）、risks（反向因素陣列）、evidence（支持判斷的新聞內文依據陣列）。\n\n來源：${event.source_name}\n標題：${event.title}\n摘要：${event.summary || "無"}\n網址：${event.url}\n發布時間：${event.published_at || "未知"}`;

    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: MODEL,
        input: prompt,
        text: { format: { type: "json_object" } }
      }),
      signal: AbortSignal.timeout(45000)
    });
    if (!response.ok) throw new Error(`OpenAI API returned HTTP ${response.status}`);
    const result = await response.json();
    const outputText = result.output?.flatMap(item => item.content || []).find(item => item.type === "output_text")?.text;
    if (!outputText) throw new Error("AI response did not contain structured text.");
    const analysis = JSON.parse(outputText);
    const allowedDirections = ["positive", "negative", "mixed", "unclear"];
    if (!allowedDirections.includes(analysis.direction)) analysis.direction = "unclear";
    const confidence = Math.max(0, Math.min(1, Number(analysis.confidence) || 0));

    const saved = await supabaseRequest("news_analyses", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify([{
        news_event_id: event.id,
        model_name: MODEL,
        prompt_version: "tw-news-impact-v1",
        analyzed_at: analyzedAt.toISOString(),
        analysis: analysis.summary || "未提供摘要",
        affected_industries: Array.isArray(analysis.affected_industries) ? analysis.affected_industries : [],
        affected_tickers: Array.isArray(analysis.affected_tickers) ? analysis.affected_tickers : [],
        direction: analysis.direction,
        confidence,
        evidence: {
          channels: Array.isArray(analysis.channels) ? analysis.channels : [],
          risks: Array.isArray(analysis.risks) ? analysis.risks : [],
          evidence: Array.isArray(analysis.evidence) ? analysis.evidence : [],
          source_url: event.url,
          source_published_at: event.published_at
        }
      }]
    });
    return send(res, 200, { ok: true, model: MODEL, analyzedAt: analyzedAt.toISOString(), analysis, saved: Boolean(saved?.[0]?.id), disclaimer: "AI output is a research hypothesis, not verified financial advice or an instruction to trade." });
  } catch (error) {
    return send(res, 502, { error: error.message });
  }
}
