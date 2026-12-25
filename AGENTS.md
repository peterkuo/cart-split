# cart-split 專案規則

此為獨立的 GitHub Pages 靜態 Web App（繁體中文顯示名稱：「拆單算券機」，英文：「Cart Split」）。先讀相鄰 `../webapp-kit/AGENTS.md` 及其共用章節，並依固定順序讀本專案的 `README.md`、`docs/HANDOFF.md`、`docs/KNOWLEDGE.md`（**必先完整讀完第一層與第二層**）、`docs/RIGHTS.md`。

- 用繁體中文（台灣）溝通，與其他專案嚴格隔離。
- 修改交付內容前先核對 `origin/main`，首次預覽前執行 `node tools/prepare-preview.mjs` 準備版號與 `offline.html`，並跑 `node --test tools/verify.mjs` 與共用庫 `stability-lint.mjs` / `stability-smoke.mjs`。
- 視覺嚴格遵守 `../webapp-kit/docs/TASTE.md`（無印良品極簡明快、低彩度高對比、統一線條 SVG 圖示、禁用廉價 emoji 當主按鈕圖示、等寬數字不抖動、首屏 1 秒可用）。
- 分享按鈕歸類（R053）：本工具屬「成果／帶參數設定型」，主頁保留「分享試算」按鈕，將狀態寫入 URL `#state=` 片段，絕不將購物內容上傳伺服器或送入統計。
- 版號採三位數 `v001` 格式（`version.js` 只存純版號 `v001`），Beta 期頁首低調顯示 `v001 · Beta by TaiOne`。
- `solver.js` 維持零 DOM、零網路依賴純函式模組，以便單元測試直接驗證精確 DP 與啟發式演算法不變量。
- 離線單檔 `offline.html` 不得包含 `href=`/`src=`、`localStorage`（僅允許 `getItem`/`setItem`/`removeItem` 呼叫）、`fetch(`、`location.reload` 或外部 CDN。
