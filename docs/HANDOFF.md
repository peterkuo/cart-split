# cart-split 專案交接

## 目標與使用情境
- 繁體中文顯示名稱：「拆單算券機」（英文：`Cart Split`）。
- 網購大檔多張滿額折價券與免運門檻的最佳拆單組合計算器。
- 全裝置適用（手機單手快速貼上與檢視，桌機雙欄即時試算），無必要硬體限制。
- 分享歸類（R053）：屬成果／帶參數設定型，主頁提供「分享試算」（URL `#state=` 片段），不經過任何伺服器。

## 使用者已確認的偏好、專案例外及原因
- 全權授權自動化建立與發布 `v001 · Beta`（沿用三位數版號 `v001`，頁首低調顯示 `v001 · Beta by TaiOne`）。
- 主語言為繁體中文（台灣），內建完整 18 語系（含 `en`、`zh-CN`、`ja`、`ko`、`de`、`ar` 等）與自動偵測備援。
- 不適用項目：無實物模仿參考（R022 不適用）、無 Siri 捷徑（R035/R038 不適用）、無音訊防休眠（R020 不適用）。

## 檔案分工、資料保存、版本與快取機制
- 核心檔案：`index.html`、`style.css`、`solver.js`（純演算與解析，零 DOM）、`app.js`、`locales.js`、`version.js`（`v001`）、`versions.js`、`site.js`、`download.js`、`sw.js`、`manifest.webmanifest`、`offline.html`。
- 資料保存：`localStorage` 鍵 `cart-split.language`、`cart-split.state`（含 `schemaVersion: 1`，損毀自動降級，外包 `try/catch`）。
- 快取隔離：`sw.js` 區分 `browser` 與 `manual`（獨立安裝版僅於「？」手動按檢查更新並安裝）。
- 歷史版本：`history/index.json`（首版空陣列 `[]`），`tools/blocked-versions.json`（`[]`）。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/prepare-preview.mjs` 建置 `offline.html`（內嵌 CSS、JS、LICENSE，零 `href=`/`src=`、零外部 CDN）。
- 圖示由 `tools/icons.mjs` 原創繪製；內嵌 SVG 皆為原創線條圖示；MIT 授權詳見 `LICENSE` 與 `docs/RIGHTS.md`。

## 本次更新的通用偏好與範本同步狀態
- 2026-12-25：依 `webapp-kit`（`AGENTS.md`、`docs/TASTE.md`、`design.md`、`languages.md`、`legal.md`、`publishing.md`）全新建立，已填妥 `tools/directory-names.json` 18 語系名稱。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- 待補齊（發布與投遞佇列後更新）。

## 本機預覽、測試、建置及發布指令
```sh
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- Repo：`https://github.com/peterkuo/cart-split`（public，分支 `main`）
- Pages：`https://peterkuo.github.io/cart-split/`（`main` 根目錄）
- 狀態：待建立與推送。

## 統計、搜尋驗證及索引狀態
- GoatCounter：`https://taione.goatcounter.com/count` 固定路徑 `/cart-split/`，僅正式站線上頂層頁面觸發（模擬測試已通過）。
- Google Search Console：尚未設定（待逐案確認）。

## 已測項目與結果、實機待測項目
- 自動化測試與無頭瀏覽器驗收：待本次背景測試完成後回填。
- 實機待測：iOS Safari / iPadOS / Android Chrome 主畫面安裝、斷網開啟、長按選字與螢幕鍵盤避讓。

## 已知限制與下一步
- 超過 14 件商品或 10 張券槽自動切換確定性多起點啟發式演算法（快速近似解）。
- 尚未打磨全平台實機細節，維持 `v001 · Beta` 標記；未來轉正時移除 Beta 標記並升版為 `v002`。
