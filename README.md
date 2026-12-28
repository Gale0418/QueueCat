# QueueCat 排隊喵 ฅ(－ω－)ฅ

**貼上網址，讓貓貓幫你排隊。** QueueCat 是 Chrome 下載管理擴充功能。它會等候網站倒數、依序下載檔案，也能把支援的圖庫整理成 ZIP。不同網站可以同時進行，同一網站一次處理一筆。

## 安裝

準備 Chrome 120 以上及 Node.js 20.19+（20 系列）或 22.12+。

```powershell
git clone https://github.com/Gale0418/QueueCat.git
cd QueueCat
npm ci
npm run build
```

開啟 `chrome://extensions`，啟用「開發人員模式」，按「載入未封裝項目」，選取建置後含有 `manifest.json` 的 QueueCat 資料夾。也可以先解壓縮 `dist/QueueCat-0.1.0.zip`，再載入解壓後的資料夾。

## 開始排隊

1. 點工具列的 QueueCat，貼上[支援的網址](GUIDE.md#支援網站)，每行一個。
2. 核對清單，按「確認加入」再按「開始排隊」。
3. 遇到登入、驗證或需要核對下載時，依提示完成操作。

佇列與紀錄保存在本機。「暫停」會停止後續排程，已交給 Chrome 的下載可在 `chrome://downloads` 管理。Windows 自動解壓需另裝[原生小幫手](native/README.md)。

[使用指南與網站權限](GUIDE.md) · [字型授權](public/assets/FONT-LICENSE.txt) · [ZIP 函式庫授權](public/assets/zip-license.txt)

## 授權

個人可免費自用、建置和私下修改。商用、再散布或對外提供代管服務需另取得書面許可。詳見[完整條款](LICENSE)。
