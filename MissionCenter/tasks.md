# QueueCat 任務（唯一狀態來源）

本表追蹤 39 個開發任務及 8 個 Epic。[12/28 驗收紀錄](acceptance-20261228.md)列出各項證據與未實測的日常情境。

2026-12-28 已投入日常使用。使用者回報成功下載數千本，Chrome 管理頁顯示已完成 1,931 筆、下載佇列 0 筆、待處理 0 筆。[使用紀錄](daily-log.md#2026-12-28-日常下載進度)。

| ID | Title | Type | Parent | Priority | Status | Owner | Depends on | Next action | Verification | Estimate | Labels | Comments |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| QC-E1 | Katfile 流程確認 | Epic | - | P1 | Done | Codex | - | — | 實站倒數與最終HTTPS頁；本人按免費下載後Chrome傳輸中，全自動未驗 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T1 | 讀取指定檔案頁並辨識冷卻 | Task | QC-E1 | P1 | Done | Codex | - | — | GET 與 Chrome DOM 顯示實際倒數 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T2 | 正式下載連結與交接驗證 | Task | QC-E1 | P1 | Done | Codex | - | — | 實站已手動連結原Chrome下載並顯示進度；分頁追蹤中斷根因未定 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-E2 | 可靠佇列與背景恢復 | Epic | - | P1 | Done | Codex | - | — | Vitest 核心狀態測試通過，12/28 管理頁已完成 1,931 筆，佇列與待處理均為 0 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T3 | 持久化、串行、外部下載等待、防重交接 | Task | QC-E2 | P1 | Done | Codex | - | — | 60項整體測試含明確認領原ID、防重送、候選過濾與來源界線 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-E3 | 介面與靜態貓娘 | Epic | - | P2 | Done | Codex | - | — | 瀏覽器互動＋截圖 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T4 | 彈窗、管理頁、網址預覽、設定 | Task | QC-E3 | P2 | Done | Codex | - | — | 實站截圖字體問題已修；14/16/20px，離線候選確認轉下載中通過 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T5 | 五張透明靜態角色圖片 | Task | QC-E3 | P2 | Done | Codex | - | — | verify-dist 確認五檔及 alpha，來源／完整提示詞隨包 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-E4 | 整合驗收與交付 | Epic | - | P1 | Done | Codex | - | — | 60項測試、build、根目錄資源與ZIP通過；Chrome 已投入日常使用，見 [12/28 使用紀錄](daily-log.md#2026-12-28-日常下載進度) | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T6 | 安裝包、說明與驗證紀錄 | Task | QC-E4 | P1 | Done | Codex | - | — | 根目錄直接載入已由使用者確認；dist/QueueCat-0.1.0.zip，約7.4MB | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-E5 | 全面抓蟲與效能交付審查 | Epic | - | P1 | Done | Codex | - | — | 78項test、build、19個不同隔離檢查、5種可見性情境通過 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T7 | 重現問題、修復與收斂評論 | Task | QC-E5 | P1 | Done | Codex | - | — | 三席盲審及聚焦複查、獨立仲裁；快照01→02 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-E6 | 最終獨立驗收與 GitHub main 交付 | Epic | - | P1 | Done | Codex | - | — | 分身報告、隔離 Chrome、GitHub main 對帳 | - | verification,closeout | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T8 | 不同領域盲審與隔離修復驗收 | Task | QC-E6 | P1 | Done | Codex | - | — | 不可變快照、重現、回歸、獨立仲裁 | - | verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T9 | CodeRabbit 全範圍程式碼審查與結案 | Task | QC-E6 | P1 | Done | Codex | QC-T8 | — | 原始 NDJSON、查證處置與必要聚焦複審 | - | verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T10 | 更新文件並將 main 推送 GitHub | Task | QC-E6 | P1 | Done | Codex | QC-T8,QC-T9 | — | 本機／遠端 SHA 相同且僅 main | - | closeout | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-E7 | 密碼自動解壓與 Rust 小幫手 | Epic | - | P1 | Done | Codex | - | — | 114TS/22Rust、final helper06 Chrome與RAR實測、三席閉合 | - | verification,closeout | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T11 | 原生解壓與安全工作狀態 | Task | QC-E7 | P1 | Done | Codex | - | — | 22Rust；加密RAR單檔/4卷/錯密碼/hash；terminal鎖與原子寫入回歸 | - | verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T12 | 密碼輸入、分卷排隊與三語狀態 | Task | QC-E7 | P1 | Done | Codex | - | — | 114TS及修後定向；取消group/expiry空密碼/closest scope/watchdog | - | verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T13 | 隔離瀏覽器、套件與文件 | Task | QC-E7 | P1 | Done | Codex | QC-T11,QC-T12 | — | Chrome06 pass/cleanup全true；2ZIP/CRC/hash；Rabbit3輪7issues修補 | - | verification,closeout | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-E8 | Hitomi 單本圖庫佇列 | Epic | - | P1 | Done | Codex | - | — | 165 tests/type/build；圖庫6項；逐頁獨立SHA及串行時序核對 | - | verification,closeout | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T14 | 圖庫網址與metadata路由 | Task | QC-E8 | P1 | Done | Codex | - | — | 官方技術來源與JSON-only解析、9個adapter測試、安全host/hash/timeout | - | verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T15 | 持久圖庫游標與Chrome下載 | Task | QC-E8 | P1 | Done | Codex | QC-T14 | — | 離屏取得後持久Blob交接；兩本各12頁完成，24頁與獨立來源SHA相符；10/31使用者截圖顯示圖庫暫存115/218頁 | - | verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T16 | 三語介面、完整隔離與交付 | Task | QC-E8 | P1 | Done | Codex | QC-T14,QC-T15 | — | Gemini原28keys保留；新增傳輸Rabbit17檔2issues修後17檔0；獨立可靠性與安全delta閉合 | - | verification,closeout | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T17 | 背景封裝、暫存復原與公開文案維護 | Task | QC-E8 | P1 | Done | Codex | QC-T16 | — | 193 單測、type/build、8 項隔離、23 項 Katfile 回歸及來源內容核對通過；三席修補閉合與獨立仲裁通過本輪 source handoff | - | verification,closeout | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T18 | 補齊 Katfile .co 網域辨識與腳本匹配 | Task | QC-E1 | P1 | Done | Codex | - | — | 28 項定向測試、type/build、MV3 與 ZIP 打包通過 | - | verification,maintenance | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T19 | 依使用者要求接受 Katfile 任意網域尾碼 | Task | QC-E1 | P1 | Done | Codex | QC-T18 | — | 99 項定向與引擎／背景回歸、type/build、MV3與ZIP打包通過 | - | verification,maintenance | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T20 | 前往工作分頁時自動重新檢查並接回倒數 | Task | QC-E1 | P1 | Done | Codex | QC-T19 | — | 112 項定向／背景／DOM／圖庫回歸、type/build、MV3與ZIP打包通過 | - | verification,maintenance | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T21 | 讓中斷的 Katfile 項目可以停止並移除 | Task | QC-E1 | P1 | Done | Codex | QC-T20 | — | 104 項引擎／UI／圖庫／解壓／語系回歸、type/build、離線管理頁截圖與popup AX通過 | - | verification,maintenance | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T22 | 新舊佇列的 cloud 來源自動遷移至 co | Task | QC-E1 | P1 | Done | Codex | QC-T21 | — | 141 項定向與引擎／背景／圖庫／解壓回歸、type/build、MV3及ZIP打包通過 | - | verification,maintenance | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T23 | 接回實際 Chrome 下載並顯示預估剩餘時間 | Task | QC-E1 | P1 | Done | Codex | QC-T22 | — | 型別與121項定向測試通過；追加UI外部傳輸斷言、完整build、根目錄與ZIP交付通過 | - | verification,maintenance | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T24 | Katfile 各狀態皆可純移除紀錄 | Task | QC-E1 | P1 | Done | Codex | QC-T23 | — | 139項引擎／UI／圖庫／背景／解壓回歸、完整build及Defender未封裝版／ZIP掃描通過 | - | verification,maintenance | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T25 | 外部下載完成後佇列自動接續與等待復原 | Task | QC-E1 | P1 | Done | Codex | QC-T24 | — | 144項引擎／背景／圖庫／解壓／UI回歸、完整build及最終Defender掃描通過；10/31使用者回報目前下載體驗良好 | - | verification,maintenance | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T26 | CodeRabbit 完整來源審查與 main 直接交付 | Task | QC-E4 | P1 | Done | Codex | QC-T25 | — | 277項測試、完整build與Defender通過；CodeRabbit140檔2 Minor均修、3檔複查0 issues；main 3a91a7e遠端SHA相符；10/31使用者回饋下載良好，截圖顯示完成19、待處理0 | - | verification,release | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T27 | cloud 與 co 來源遷移至 com | Task | QC-E1 | P1 | Done | Codex | QC-T22 | — | 303 項測試及完整 build、MV3 和 ZIP 驗證通過 | - | verification,maintenance | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T28 | E-Hentai 標籤頁匯入與官方原圖 ZIP 交接 | Task | QC-E8 | P1 | Done | Codex | - | — | 2026-11-12：354 項測試、完整 build、8 項隔離 Chrome 檢查通過；官方 ZIP 樣本 bytes、CRC 與原始編號相符 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T29 | E-Hentai 免登入閱讀圖 ZIP | Task | QC-E8 | P1 | Done | Codex | QC-T28 | — | 365 項測試、29 項定向複查、完整 build、10 項隔離 Chrome 檢查通過 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T30 | E-Hentai 閱讀圖替代來源與斷線恢復 | Task | QC-E8 | P1 | Done | Codex | QC-T29 | — | 366 項測試、完整 build、10 項隔離 Chrome 檢查通過 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T31 | 辨識 E-Hentai 訪客內容警告 | Task | QC-E8 | P1 | Done | Codex | QC-T30 | — | 368 項測試、完整 build、11 項隔離 Chrome 檢查通過 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T32 | 佇列結尾自動重試一次 | Task | QC-E2 | P1 | Done | Codex | QC-T31 | — | 測得待跑項目完成後才重試，暫存保留，重開後沿用已保存次數 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T33 | E-Hentai 讀圖使用同作品分頁及關閉復原 | Task | QC-E8 | P1 | Done | Codex | QC-T31 | — | 374 項測試、完整 build、13 項隔離 Chrome 檢查通過 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T34 | 統一 E-Hentai 舊失敗項目的重試入口 | Task | QC-E8 | P1 | Done | Codex | QC-T33 | — | 376 項測試、完整 build、13 項隔離 Chrome 檢查通過 | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T35 | 圖庫與下載恢復改動審查、文件更新及 GitHub main 交付 | Task | QC-E4 | P1 | Done | Codex | QC-T27,QC-T28,QC-T32,QC-T34 | — | [本輪交付、審查與驗證](release-20261118.md) | - | verification,release | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T36 | 每個網站獨立排隊與下載交接 | Task | QC-E2 | P1 | Done | Codex | QC-T32,QC-T35 | — | [分站與隔離驗收](release-20261123.md) | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T37 | 圖庫支援 8 GiB ZIP64 與延續舊暫存 | Task | QC-E8 | P1 | Done | Codex | QC-T29,QC-T35 | — | [大檔與空間不足驗收](release-20261123.md) | - | execution,verification | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T38 | 分站排隊與 ZIP64 原始碼交付 main | Task | QC-E4 | P1 | Done | Codex | QC-T36,QC-T37 | — | [程式審查與交付紀錄](release-20261123.md) | - | verification,release | [12/28 驗收紀錄](acceptance-20261228.md) |
| QC-T39 | 大量匯入與彈窗效能、回歸屬性及原始碼交付 | Task | QC-E4 | P1 | Done | Codex | QC-T38 | — | [效能、證明範圍與交付](release-20261206.md)、[12/28 日常下載](daily-log.md#2026-12-28-日常下載進度)已完成 1,931 筆，佇列與待處理均為 0 | - | execution,verification,release | [12/28 驗收紀錄](acceptance-20261228.md) |
