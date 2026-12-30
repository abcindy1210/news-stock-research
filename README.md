# 新聞 × 台股研究實驗室

以 BBC 國際／商業新聞為起點，研究國際事件與臺灣上市櫃股票市場變化的關聯。這是一套**紙上模擬研究工具**，不會送出真實交易。

## 目前這個分支加入了什麼

- Vercel serverless health endpoint：`/api/health`
- RSS 擷取 endpoint：`/api/news/ingest`，目前擷取 BBC World、BBC Business，以及 udn Global《轉角國際新聞 Daily Podcast》公開 RSS
- AI 新聞影響分析 endpoint：`/api/news/analyze`，使用 OpenAI API 對已儲存新聞建立具時間戳的研究假設
- 官方盤後行情 endpoint：`/api/market/daily`，串接 TWSE 上市與 TPEx 上櫃每日行情
- 可選 Supabase 寫入：使用服務端環境變數，透過來源 ID + 外部 ID 去重 upsert
- Supabase 初始資料表與 RLS policies：`supabase/schema.sql`
- 原子化紙上交易帳本：`supabase/simulation_ledger.sql`，以資料庫交易鎖定帳戶、檢查現金／持股並記錄成交
- GitHub Actions 工作流程：平日台灣時間 13:40 擷取新聞、18:40 擷取上市櫃盤後行情，亦可手動執行

目前已接入《轉角國際新聞 Daily Podcast》的公開 RSS；這是 Podcast 節目 feed，不代表已完整擷取《轉角國際》網站所有文字報導。官方 TWSE/TPEx 每日盤後行情擷取與 AI 分析 endpoint 已建立，但均尚未在正式部署環境完成端到端驗證。這些功能不會以假資料冒充已完成。

## 本機開發

需要 Node.js 20+ 與 Vercel CLI：

```bash
npm install -g vercel
vercel dev
```

開啟：
- `http://localhost:3000/api/health`
- `http://localhost:3000/api/news/ingest`（GET 僅擷取並回傳，不寫入）
- `http://localhost:3000/api/market/daily`（GET 僅擷取並回傳，不寫入）
- `POST http://localhost:3000/api/news/analyze`（需 Bearer token，JSON body：`{ "newsEventId": "<uuid>" }`）

## 設定雲端服務

在 Vercel 專案的 server-side environment variables 設定：
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`（僅限伺服器端，絕不可放入前端或提交至 Git）
- `OPENAI_API_KEY`（AI 分析 endpoint 使用；僅存放於 Vercel server-side environment variables）
- `OPENAI_MODEL`（選填，預設 `gpt-4.1-mini`）

另在 GitHub repository Settings → Secrets and variables → Actions 新增：
- `RESEARCH_API_URL`：Vercel 部署網站的根網址，例如正式部署網域，不要加上 endpoint 路徑
- `RESEARCH_INGEST_TOKEN`：自行產生的長隨機字串；必須與 Vercel 的同名環境變數一致

GitHub Actions 會在平日台灣時間 13:40 與 18:40 分別呼叫受保護的新聞及盤後行情 POST endpoint。若 secrets 或 Vercel 環境變數尚未設定，工作流程會失敗或回報未設定；這不代表排程已經成功運作。

建立 Supabase project 後，依序檢查並執行 `supabase/schema.sql` 與 `supabase/simulation_ledger.sql`。交易請由已登入使用者的 Supabase client 呼叫 `record_simulation_trade` RPC；不要用 service-role key 從瀏覽器呼叫。此 RPC 會鎖定帳戶列、驗證可用現金／持股、檢查行情參考時間不得晚於決策時間，並在同一資料庫交易中更新餘額、持倉及成交紀錄。手續費與證交稅由呼叫端傳入，必須依交易日適用規則計算；正式多人使用前仍需完整測試與安全審查。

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

這個分支提供後端基礎與 BBC 新聞擷取流程。雲端資料庫寫入、每日排程都需要先完成上述環境設定並通過端到端測試。AI 分析 endpoint 已建立但需設定 OpenAI key；臺股行情擷取 endpoint 已建立但需核對交易所即時回傳欄位；模擬交易 RPC 需套用 SQL 並經測試。《轉角國際》目前僅接入 Daily Podcast RSS。合併前請先檢查 Vercel 專案設定與部署結果。
