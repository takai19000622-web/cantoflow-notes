# 伴讀書童 — 三語 Zoom / Google Meet 學習與會議助手

專為 **香港廣東話（主力）＋ 普通話 ＋ 英文（中英夾雜）** 課堂與 Zoom 會議設計的純前端網頁版工具，使用 **Google Gemini 多模態 API**，同時「聽聲音」與「看畫面（PPT 投影片、白板、短片）」，即時整理出清晰重點並自動分段生成**流暢繁體中文書面語逐字稿**。

## 核心功能

1. **即時 Zoom 監看（聲＋畫雙重理解）**
   - 直接在 Chrome / Edge 選擇 Zoom 分頁或整個螢幕並勾選「分享音訊」，無需在 Zoom 會議室加入任何外掛 Bot。
   - 支援加收自己的麥克風（發問或發言也能一併記錄）。
   - 每 20–60 秒（預設 30 秒）自動切分獨立完整的音訊片段，並透過畫面差異偵測（Scene-Change Detection）自動擷取投影片與短片畫面變化。
   - 左側即時顯示**重點卡片**與**名詞速解**（術語／英文縮寫一句話解釋），右側依主題自動分章節生成**流暢繁體書面語逐字稿**（附擷取截圖，點擊可放大檢視）。

2. **代替你看完短片／Zoom 錄影檔**
   - 拖放 `.mp4` / `.webm` / `.mov` / `.m4a` / `.mp3` / `.wav` 檔案，超過 18MB 自動透過 Gemini File API 續傳上傳。
   - AI 完整觀看畫面與聽取三語語音，一次產出分段逐字稿、即時重點、名詞解釋、核心摘要與自我複習問答。

3. **重點回顧、本機保存與匯出**
   - 一鍵生成整場課堂／會議的**核心摘要、章節重點、行動項目與自我複習問答**。
   - 筆記自動保存在瀏覽器本機，並支援一鍵複製或匯出 `.md`（Markdown）筆記檔。

## 本機啟動方式

因瀏覽器的螢幕與系統音訊擷取 API（`getDisplayMedia`）要求安全環境（`https://` 或 `http://localhost`），在自己電腦上請用以下任一方式開啟：

```bash
# 方式一：Python（macOS / Windows / Linux 內建）
python3 -m http.server 8080
# 然後用 Chrome 或 Edge 打開 http://localhost:8080

# 方式二：Node.js
npx serve .
```

或將此資料夾直接部署至 Netlify / Cloudflare Pages / GitHub Pages，即可在任何電腦打開 HTTPS 網址使用。

## 取得 Gemini API Key

1. 前往 [Google AI Studio](https://aistudio.google.com/apikey) 建立免費或按量計費的 API Key。
2. 點擊網頁右上角「設定」，貼上 API Key 並點擊「測試連線」即可開始使用（金鑰僅儲存在你的瀏覽器本機，不經第三方伺服器）。
