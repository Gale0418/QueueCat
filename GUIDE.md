# QueueCat 使用與開發指南

## 支援網站

| 網站 | QueueCat 可處理的內容 | 需要你接手的情況 |
| --- | --- | --- |
| Katfile | 免費檔案網址、網站倒數、下載排程與 Chrome 下載追蹤。支援 `katfile.<網域尾碼>` 及 `www` 別名。 | 登入、CAPTCHA、網站要求本人按下免費下載，或交接不明時核對原下載。實站完整自動交接仍待驗收。 |
| E-Hentai | 可從標籤頁勾選當頁作品，下載閱讀圖 ZIP 或排入官方原圖 ZIP | 官方 ZIP 由你登入、選擇原圖並確認點數。配對不明時需人工核對。 |
| Hitomi、HentaiFox、Nozomi.la、Danbooru、Gelbooru、Zerochan | 單本圖集或單張作品收集為 ZIP；Nozomi 單篇多圖會保留順序 | 依網站登入、驗證、限流及可讀內容而定。Gelbooru 要求認證時，可在設定填入自己的 User ID 與 API Key |
| nhentai | 保留作品連結並開啟作品頁 | 由你在網站手動下載 |

圖庫收成單一 ZIP，上限 8 GiB。遇到限流會暫停該站，並保留已收集的頁面。

## 下載後自動解壓

Windows x64 可另外安裝 Rust 原生小幫手，支援 ZIP、7z、RAR 與常見分卷。新增網址時啟用 **Auto-extract after download**，需要密碼的壓縮檔可填入 **Archive Password**。解壓會保留原檔、不覆蓋既有內容，也不執行解出的檔案。

安裝步驟、保留期限與安全限制請見[原生小幫手說明](native/README.md)。

## 隱私、權限與授權

- 佇列與紀錄存於 Chrome `chrome.storage.local`。從已開啟分頁選網址時，Chrome 會詢問分頁讀取權限。QueueCat 只列出支援來源供你選取。
- 因為 Katfile 支援多種網域尾碼，Chrome 可能顯示可存取所有網站的提示。外掛的 Katfile 腳本只在符合網址格式的頁面啟動。
- Gelbooru API 憑證只保留在本次 Chrome 工作階段，並只送到 Gelbooru 單篇 API。自動解壓的資料保護方式與權限限制見[原生小幫手說明](native/README.md)。
- 原創程式碼適用[個人使用授權](LICENSE)。第三方元件依各自授權使用。

## 開發

```powershell
npm ci
npm run check
npm test
npm run build
npm run dev
```

啟動開發伺服器後，可在 `http://127.0.0.1:5173/entries/manager.html?preview=1` 或 `http://127.0.0.1:5173/entries/popup.html?preview=1` 查看示意情境。來源位於 `src/`、`entries/`、`public/`。建置會同步產物到根目錄，並輸出安裝 ZIP。

## 技術文件與交付紀錄

- [Mission Center 交付紀錄與驗收](MissionCenter/tasks.md)
- [產品簡介與分享文案](MARKETING.md)
