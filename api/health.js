export default function handler(_req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({
    ok: true,
    service: "news-stock-research-api",
    mode: "foundation",
    message: "Backend is reachable. External data providers are not configured yet."
  });
}
