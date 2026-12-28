# QueueCat ฅ(－ω－)ฅ

**把等待，交給貓貓。** QueueCat 是 Chrome 擴充功能，幫你整理網址、分站排隊，再把下載交給 Chrome。需要登入、驗證或人工確認時，該站會等你處理。佇列和操作紀錄保存在本機。

## 安裝

需要 Chrome 120 以上，以及 Node.js 20.19+（20 系列）或 22.12+。

```powershell
git clone https://github.com/Gale0418/QueueCat.git
cd QueueCat
npm ci
npm run build
```

在 Chrome 開啟 `chrome://extensions`，開啟「開發人員模式」，選「載入未封裝項目」，指定 QueueCat 專案資料夾（裡面要有 `manifest.json`），再將 QueueCat 釘選到工具列。也可使用 `dist/QueueCat-0.1.0.zip`：先解壓縮，再載入含 `manifest.json` 的資料夾。

## 開始使用

1. 點工具列的 QueueCat 圖示，或開啟完整管理頁。
2. 貼上一個或多個支援網址，檢查清單後按「確認加入」。
3. 按「開始排隊」。不同網站可同時處理，每個網站一次處理一筆，同站的下一筆可調整順序。
4. 需要登入、CAPTCHA、網站確認或核對下載時，依提示切回網站或 Chrome 下載紀錄完成操作。

「暫停」控制後續排程。「清除紀錄」只處理 QueueCat 的佇列資料。Chrome 負責已交接的下載與檔案。

## 權限與隱私

站點腳本需要相應的網站權限。下載交給 Chrome 處理，登入與驗證由你完成。Windows 的自動解壓需要另外安裝原生小幫手。

[支援網站、解壓設定與權限說明](GUIDE.md) · [字型授權](public/assets/FONT-LICENSE.txt) · [ZIP 函式庫授權](public/assets/zip-license.txt)

## 授權

個人可免費自用、建置和私下修改。商用、再散布或對外提供代管服務需另取得書面許可。 [完整條款](LICENSE)
