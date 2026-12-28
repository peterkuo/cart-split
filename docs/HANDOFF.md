# cart-split 專案交接

## 2026-12-28 · v004 Beta 分享草稿複驗

- [試算及儲存情境](../tools/test-profile.json)。本機保留 v004。快取接管後，分享頁僅將啟動模式留在自身網址，編輯值保留在瀏覽歷史項目。明確返回個人清單及重新分享時移除啟動參數。沒有修改服務工作者、折扣進位、14 件內精確求解或原有分享格式。
- 以 `node --test tools/verify.mjs tools/regression.test.mjs` 驗 32 項。嚴格靜態檢查零錯誤與警告，Chrome 共用八關及專案煙霧通過。桌機與手機模擬分開驗證空白與已有商品各 10 輪跨頁同增、延遲清空、復原、衝突、中文空白路徑離線。18 組快取接管的兩份分享草稿在線及斷網重載皆保留原額，返回時只見個人清單。
- 依既有使用條件核對知識傳遞與影響。無指定母版及已登錄反向依賴，試算群整數金額原則適用。此輪尚待同提交獨立複驗，非實機或發布驗收，未修改正式站或目錄。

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
- 核心檔案：`index.html`、`style.css`、`solver.js`（純演算與解析，零 DOM）、`app.js`、`locales.js`、`version.js`（`v003`）、`versions.js`、`site.js`、`download.js`、`sw.js`、`manifest.webmanifest`、`offline.html`。
- 資料保存：`localStorage` 鍵 `cart-split.language`、`cart-split.state`（含 `schemaVersion: 1`，損毀自動降級，外包 `try/catch`）。
- 快取隔離：`sw.js` 區分 `browser` 與 `manual`（獨立安裝版僅於「？」手動按檢查更新並安裝）。
- 歷史版本：`history/index.json`（已封存 `v002`），`tools/blocked-versions.json`（`[]`）。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/prepare-preview.mjs` 建置 `offline.html`（內嵌 CSS、JS、LICENSE，零 `href=`/`src=`、零外部 CDN）。
- 圖示由 `tools/icons.mjs` 原創繪製；內嵌 SVG 皆為原創線條圖示；MIT 授權詳見 `LICENSE` 與 `docs/RIGHTS.md`。

## 本次更新的通用偏好與範本同步狀態
- 2026-12-27（`v003 · Beta`，Wave 3 底線修繕）：
  - `locales.js` 與 `app.js`：修正 `zh-TW`/`zh-CN` `couponRulePercent` 佔位符不一致（基準 `[{min}, {pct}]` 對齊，中文折數文案移至 `couponRulePercentFold` 並由 `isFoldLocale()` 選用，保留「滿 X 打 Y 折」自然顯示），封存 `v002`（`dfb08a0`）並重建 `offline.html`。`verify.mjs` 21/21 PASS、`stability-lint` 0 error、`stability-smoke` 8/8 gates PASS。
- 2026-12-26（`v002 · Beta`）：依 `docs/REVIEW.md` 完成 Top 3 高槓桿升級與關鍵 Bug 修繕（並對齊 R098 Top Layer Toast、R099 破壞性操作 Undo、R100 手機首屏與 44px 熱區）：
  - **關鍵 Bug 與演算修正（`solver.js`）**：修正「滿額免運 = 0」為 0 元免運並加註提示；修正折抵後百分比折扣的免運湊單差額計算（含上限與無條件捨去精確求解）及升級券淨省額計入運費變化；補強 `parseBulkItems()` 支援單行多組「品名 金額」與 `*N`/`xN`/`×N` 數量展開。
  - **手機首屏與防誤觸（`index.html`、`style.css`、`app.js`）**：行動視圖（`<=860px`）新增置底浮動結果條 `#mobileResultBar`（即時顯示實付／省下與一鍵捲至方案）；「雙 11 範例」與「清空」皆先備份完整狀態並提供 Top Layer Toast 內嵌「復原」按鈕。
  - **極簡收斂與手感升級**：Step 1 收斂為「單筆新增／批次貼上」切換列（預設數字鍵盤單筆輸入、`Ctrl/⌘+Enter` 送出批次、支援點擊商品膠囊金額就地編輯）；Step 2 精簡為 3 顆常用快捷券、滿額折元隱藏折抵上限、繁中／簡中打折改以「折數（如 9 或 85）」直覺輸入；全頁僅留「複製方案」為唯一 `.btn-accent` 主按鈕；所有按鈕與刪除／張數熱區拉齊至 `>=44×44px`；補齊 18 語系翻譯並重建 `offline.html`。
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
- 自動化測試與無頭瀏覽器驗收（`v002`）：
  - `node --test tools/verify.mjs`：21/21 PASS（含 0 元免運、多組與數量批次解析、百分比免運差額精確測試、18 語系完整性與 `offline.html` 一致性）。
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs cart-split`：PASS（0 error, 0 warn）。
  - `node C:\projects\webApp\webapp-kit\tools\stability-smoke.mjs cart-split`：PASS（5/5 gates）。
- 實機待測：iOS Safari / iPadOS / Android Chrome 主畫面安裝、斷網開啟、長按選字與螢幕鍵盤避讓。

## 已知限制與下一步
- 超過 14 件商品或 10 張券槽自動切換確定性多起點啟發式演算法（快速近似解）。
- 尚未打磨全平台實機細節，維持 `v002 · Beta` 標記；未來轉正時移除 Beta 標記。

## 2026-12-28 · v004 · 修繕交接

- 購物車跨分頁整份覆寫會遺失後寫前的項目。R204 每次保存依 ID 與上次內容比對，在 Web Locks 內重讀並合併變更，同欄衝突由使用者選擇。雙頁預開，驗正反序、同時新增、修改、刪除、復原與重載。212 和 314 合計 526 免運，同價商品維持獨立。雙端各十輪並行。分享購物車改用獨立瀏覽歷史項目，防止載入分享後將本機商品混入。測本機 999、分享 212 加 314，重載、單筆刪除後復原仍為 526，回個人清單仍為 999。衝突顯示商品及金額。
- 保留 v003 歷史及原有語系，修復版僅本機提交。待獨立驗收通過後由發布員更新 Pages 與上架。
- verify 與回歸 25 項通過，strict lint 0 error / 0 warn，smoke 8/8。Edge 1280×800、390×844 觸控模擬與單檔截圖，2.1 內評 93 分，零 P0／P1。
- R105、R110、R099、R053、R203 通過。輸入商品、選券即得方案，手機一鍵查明細。同價併發、衝突選擇、清空復原與分享隔離均通過。P2 英文單件摘要仍有複數字尾。

## 2026-12-28 · v004 · 修繕交接

- [核心任務與測試範圍](../tools/test-profile.json)（R219、R220，Windows 測試依 R221）
- 購物車跨分頁整份覆寫會遺失後寫前的項目。R204 每次保存依 ID 與上次內容比對，在 Web Locks 內重讀並合併變更，同欄衝突由使用者選擇。雙頁預開，驗正反序、同時新增、修改、刪除、復原與重載。212 和 314 合計 526 免運，同價商品維持獨立。雙端各十輪並行。分享購物車改用獨立瀏覽歷史項目，防止載入分享後將本機商品混入。測本機 999、分享 212 加 314，重載、單筆刪除後復原仍為 526，回個人清單仍為 999。衝突顯示商品及金額。超過十張券時舊版提早改為近似解，加入不達標券也可能提高建議實付。改按件數決定解法，每個子集合依折後含運費及剩餘可成單件數保留必要候選，逐張券做精確動態規劃。回歸九件 3960／3895、10／11 張、14 張全用、14／15 件、百分比折扣和免運交界，另以獨立窮舉比對。 另修正純數字逗號清單被合併為單一千分位金額，驗證 550,250 為兩件，帶品名或貨幣標記的千分位仍為一件。窄螢幕完整顯示選填提示、英文單件使用單數。 專案煙霧測試先開啟說明再切換德文與阿文，使用 URL.href 直接開啟離線版。 混合逗號、空白與尾逗號分隔的清單逐項測試，保留帶千位的欄位。
- 保留 v003 歷史及原有語系，修復版僅本機提交。待獨立驗收通過後由發布員更新 Pages 與上架。
- verify 與回歸 31 項通過，strict lint 0 error / 0 warn，smoke 8/8。Chrome 1280×800、390×844 觸控模擬與單檔截圖，2.1 內評 94 分，零 P0／P1。
- R105、R110、R099、R053、R203 通過。範例一鍵，輸入商品、選券與運費後即時得出結果，手機一鍵看明細。22 組視窗均驗雙頁合計 526，九件加券前後 3960 或保留預設券 3895。單檔實測、德阿語、受損存檔及 12 顆按鈕通過。
