# 新聞 × 台股研究實驗室

以 BBC 國際／商業新聞為起點，研究國際事件與臺灣上市櫃股票市場變化的關聯。這是一套**紙上模擬研究工具**，不會送出真實交易。

## 目前這個分支加入了什麼

- Vercel serverless health endpoint：`/api/health`
- RSS 擷取 endpoint：`/api/news/ingest`，目前擷取 BBC World 與 BBC Business 標題及來源時間
- Supabase 初始資料表與 RLS policies：`supabase/schema.sql`
- Node.js 20+ 專案設定

RSS endpoint 目前只回傳新聞資料，不會自動做 AI 分析、不會抓取臺股行情、不會寫入資料庫，也不會執行模擬交易。《轉角國際》尚未接入，需先確認可用且符合來源授權的 feed/API。這些功能不會以假資料冒充已完成。

## 本機開發

需要 Node.js 20+ 與 Vercel CLI：

```bash
npm install -g vercel
vercel dev
```

開啟：
- `http://localhost:3000/api/health`
- `http://localhost:3000/api/news/ingest`

## Supabase

1. 建立 Supabase project。
2. 在 SQL Editor 檢查並執行 `supabase/schema.sql`。
3. 後續服務端整合才設定 `SUPABASE_URL` 與 `SUPABASE_SERVICE_ROLE_KEY`（只放在 Vercel server-side environment variables，絕不可放進前端）。
4. 正式多人使用前，必須完成交易帳本的原子性驗證、身份驗證、資料來源管理與測試。

## 研究資料品質

所有時間以 UTC 儲存，呈現時轉換為 Asia/Taipei。至少分開保存：
- 新聞原始發布時間 `published_at`
- 系統擷取時間 `fetched_at`
- AI 分析時間 `analyzed_at`
- 模擬決策時間 `decision_at`
- 成交模擬時間 `executed_at`
- 行情參考時間 `reference_price_time`

不得使用決策時間之後才公開的新聞或行情回頭假設成交，避免前視偏誤。事件後第 1、3、5 個交易日的研究應與大盤基準比較，並將相關性與因果解釋分開。

## 部署狀態

這個分支是後端基礎建置，不代表已完成雲端資料庫、AI 分析、臺股即時行情或每日自動研究。這些整合需要各服務的正式 API/憑證、資料授權及端到端測試。合併前請先檢查 Vercel 專案設定與部署結果。
