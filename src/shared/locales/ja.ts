import type { LocaleMessages } from "./types";

export const ja: LocaleMessages = {
  tagline: "順番待ちは猫ちゃんにおまかせ！",
  brandNote: "貼るだけ、あとはおまかせ。",
  introduction: [
    "QueueCat｜順番待ちは猫ちゃんにおまかせ！",
    "複数のURLをまとめて貼るだけで順番にキュー処理し、待機時間後に Chrome でローカル保存します。",
    "認証や確認が必要なときだけ通知するので、カウントダウン画面を見張り続ける必要はありません。",
    "キューと履歴はこのPC内のみに保存。小さなお部屋の猫ちゃんが一緒に待ってくれます。",
    "現在は手動読み込みが必要な Chrome ローカルテスト版で、実サイトの動作を継続検証中です。",
  ].join("\n"),
  shareTip:
    "製品の紹介文のみをコピーします。ダウンロード履歴や個人データは含まれません。",
  footerQuote: "キュー管理は QueueCat · 保存は Chrome",

  // Titles & Topbar
  popupTitle: "QueueCat",
  managerTitle: "QueueCat · ダウンロードキュー",
  breadcrumbPrefix: "ダウンロード管理",
  hostChip: "Katfile 無料ダウンロード",

  // Nav & Tabs
  mainNavAria: "メインナビゲーション",
  tabGroupAria: "キューの分類",
  navQueue: "ダウンロードキュー",
  navAttention: "要確認",
  navComplete: "完了済み",
  tabQueue: "キュー",
  tabAttention: "要確認",
  tabComplete: "完了済み",
  chromeDownloads: "Chrome ダウンロード履歴",
  settings: "環境設定",
  settingsShort: "設定",
  localOnlyNote: "このPC内のみに保存",

  // Companion & Hero
  runStatusWorking: "猫ちゃん当番中 ฅ(•ω•ฅ)",
  runStatusResting: "猫ちゃん休憩中 ฅ(－ω－)ฅ",
  mascotAlt: (title) => `${title}の看板猫ちゃん`,
  heroEmptySubtitle:
    "URLを貼るだけ。順番待ちは QueueCat、保存は Chrome。",
  defaultHeroSubtitle: "URLを貼ってキューを始めましょう。",
  actionAddUrls: "ダウンロードURLを追加",
  actionAddShort: "URLを追加",
  actionCheckDownloadStatus: "ダウンロード状態を確認",
  actionGoToVerification: "認証ページへ移動",
  actionGoToTab: "作業タブへ移動",
  actionStartQueue: "キューを開始",
  actionPauseQueue: "キューを一時停止",
  actionResumeQueue: "キューを再開",

  // First Promise
  promiseAria: "QueueCat がサポートすること",
  promise1Title: "まとめて貼付",
  promise1Desc: "複数URLを一度に整理",
  promise2Title: "自動カウント待機",
  promise2Desc: "画面を見張る必要なし",
  promise3Title: "必要時だけ通知",
  promise3Desc: "認証や確認時のみお知らせ",

  // Current Section
  currentSectionAria: "現在のダウンロード",
  noCurrentTitle: "現在進行中のダウンロードはありません",
  serialNote: "サイトごとに1件ずつダウンロード",
  currentLabel: "現在のファイル",
  reconcileStartedDownload: "開始済みダウンロードを照合",
  manageInChrome: "Chrome でこのダウンロードを管理",
  nextFilePrefix: "次のファイル",
  lastFileNotice: "これが最後のファイルです ฅ(•ω•ฅ)",
  waitClockLabel: "サイト待機中",
  downloadProgressAria: "ダウンロード進捗",
  unknownSize: "サイズ不明",
  checkingSite: "サイトの状態を確認中...",
  lanePausedNotice: "このソースは一時停止中です。キューを再開するか、要対応の項目を再試行してください。",
  resumeLane: "キューを再開",
  externalKatfileWait: "Chrome で別の Katfile ダウンロード中です。完了後にキューを再開します。",
  laneRateLimitedNotice: "サイトがアクセスを制限しています。制限が解除されたら、元の項目を再試行してください。",
  retryRateLimitedItem: "制限解除後に再試行",

  // Add Panel
  addPanelTitle: "ダウンロードを追加",
  closeAddAria: "URL追加パネルを閉じる",
  addTip: "Katfile の URL を1行に1つ貼り付けてください（文章混ざりでもOK）。",
  urlInputAria: "Katfile ダウンロードURL",
  urlPlaceholder: "https://katfile.biz/xxxxxxxxxxxx/ファイル.rar.html",
  addFooterNotice:
    "キューに追加するだけで、すぐにはダウンロードを開始しません。",
  shortcutHint: "クイック追加",
  confirmAdd: "キューに追加",
  confirmAddWithCount: (n) => `${n} 件のダウンロードを追加`,
  adding: "追加中…",
  previewValid: (n) => `${n} 件追加可能`,
  previewDuplicate: (n) => `${n} 件重複`,
  previewUnsupported: (n) => `${n} 件未対応`,
  previewDetails: (n) => `URLの詳細を確認 (${n})`,
  tagValid: "追加可能",
  tagDuplicate: "重複",
  tagUnsupported: "未対応",
  previewLimitNotice:
    "先頭30件のみ表示しています。有効なURLはすべて追加されます。",

  // Settings Panel
  settingsTitle: "環境設定",
  closeSettingsAria: "設定を閉じる",
  languageLabel: "表示言語",
  languageHint: "ブラウザ設定に従うか、手動で言語を選択できます。",
  optLangSystem: "ブラウザの言語に従う",
  optLangEn: "English",
  optLangZhTW: "繁體中文（台灣）",
  optLangJa: "日本語",
  notificationsLabel: "デスクトップ通知",
  notificationsHint:
    "認証・手動確認が必要な場合や、すべてのダウンロードが完了したときに通知します。",
  testNotificationLabel: "通知テスト",
  testNotificationBtn: "テスト通知を送信",
  notificationDenied:
    "通知が無効になっています。Chrome / Windows の設定から許可してください。",
  notificationGranted:
    "Chrome の通知は有効です。※Windows の集中モード等で非表示になる場合があります。",
  notificationDefault: "Windows の集中モードで通知が隠れる場合があります。",
  themeLabel: "テーマ",
  themeSystem: "システム設定に従う",
  themeLight: "ライト",
  themeDark: "ダーク",
  reducedMotionLabel: "視覚効果を減らす",
  reducedMotionHint:
    "進捗シマーや背景エフェクト、画面遷移アニメを無効にします（イラストは静止画のまま）。",
  settingsHelp:
    "保存先フォルダーや保存ダイアログの表示は Chrome の設定に準拠します。一時停止・再開・キャンセルは Chrome のダウンロード履歴画面で行ってください。",
  shortcutSummary: "ショートカット一覧",
  shortcutCtrlEnter:
    "貼り付けたURLをすぐキューに追加（自動開始なし）。",
  shortcutAltArrows: "待機中アイテムの順番をすばやく入れ替え。",
  shortcutEscape:
    "開いているパネル・設定・詳細を閉じます（ダウンロードには影響なし）。",
  aboutTitle: "QueueCat について",
  aboutDesc:
    "複数サイトのキュー管理とギャラリー保存に対応。ファイルはすべて Chrome がローカル保存します。",
  shareIntroLabel: "友達に紹介する",
  copyIntroBtn: "紹介文をコピー",
  copyIntroNote: "製品の紹介文のみをコピーします。個人データは含まれません。",

  // List & Rows
  clearComplete: "完了履歴を消去",
  listColName: "ファイル名",
  listColAction: "状態と操作",
  actionMoveUpAria: "上へ移動",
  actionMoveUpTitle: "上へ移動 (Alt + ↑)",
  actionMoveDownAria: "下へ移動",
  actionMoveDownTitle: "下へ移動 (Alt + ↓)",
  actionRetryAria: "もう一度並ぶ",
  actionShowFileAria: "フォルダーに表示",
  actionRemoveAria: "項目を削除",
  actionStopRemove: "停止して削除",
  emptyQueueTitle: "キューは空です",
  emptyQueueDesc: "対応サイトのURLを貼るとキューを始められます。",
  emptyQueueBtn: "最初のURLを追加",
  emptyAttentionTitle: "要確認の項目はありません",
  emptyAttentionDesc: "失敗や中断した項目はここにまとまります。",
  emptyCompleteTitle: "完了した履歴はまだありません",
  emptyCompleteDesc:
    "ファイル本体は Chrome が保存し、ここには履歴のみ残ります。",

  // Details
  detailsSectionAria: "ファイル詳細",
  detailsEmptyTitle: "項目を選ぶと詳細を表示",
  detailsEmptyDesc: "元URLや解凍情報、処理履歴をここで確認できます。",
  detailsTitle: "ファイル詳細",
  closeDetailAria: "詳細を閉じる",
  detailsWaitingFileName: "サイトからのファイル名を待機中",
  detailsSourceUrl: "元のURL",
  detailsGoToTab: "作業タブへ移動",
  detailsRecheck: "再チェック",
  detailsActivityLog: "処理履歴",
  detailsNoEvents: "追加済み、処理はまだ開始されていません。",

  // Reconcile Panel
  reconcileTitle: "開始済みダウンロードを照合",
  closeReconcileAria: "照合パネルを閉じる",
  reconcileCurrentPrefix: "現在のファイル：",
  reconcileTip:
    "Katfile 上で「無料ダウンロードを続ける」をクリック済みの場合は、Chrome 側のファイル名・時刻・サイズを照合してください。確認後は追跡のみを再開し、二重ダウンロードは行いません。",
  btnFindDownloads: "照合可能なダウンロードを取得",
  btnFindDownloadsLoading: "読み込み中…",
  btnAdoptDownload: "このダウンロードを確認して追跡を再開",
  reconcileStatusDownloading: "ダウンロード中",
  reconcileStatusComplete: "完了",
  reconcileNotFound:
    "ファイル名・時刻・Katfile ドメインに合致するダウンロードが見つかりませんでした。再クリックせず、まずは Chrome の履歴を確認してください。",

  // Toasts
  toastCopyIntroSuccess:
    "紹介文をコピーしました。製品紹介のみで、個人データは含まれません。",
  toastCopyIntroFallback:
    "自動コピーに失敗しました。テキストを選択しましたので手動でコピーしてください。",
  toastMovedItem: (pos, total) => `${total} 件中 ${pos} 番目に移動しました。`,
  toastAddedRunning: (n) => `${n} 件をキューに追加しました。`,
  toastAddedPaused: (n) =>
    `${n} 件をセットしました。「キューを開始」で実行します。`,
  toastAdoptLinked:
    "Chrome のダウンロードと連携しました。猫ちゃんが追跡を続けます。",
  toastAdoptBlocked:
    "ダウンロードを連携しましたが、Chrome 側での確認が必要です。",
  toastGenericError: "操作を完了できませんでした。もう一度お試しください。",
  toastFindDownloadsError: "ダウンロードを照合できません",
  toastRefreshError: "キューを読み込めません。",

  // Popup & Footer
  popupSummary: (queue, complete, attention) =>
    `待機 ${queue} · 完了 ${complete} · 要確認 ${attention}`,
  btnOpenManager: "フル管理画面",
  btnShare: "友達に紹介する",
  footerCatQuote: "キュー管理は QueueCat · 保存は Chrome",

  // Status Labels
  statusQueued: "待機中",
  statusPreparing: "ページ準備中",
  statusWaiting: "サイト待機中",
  statusVerification: "認証が必要",
  statusHandoff: "ダウンロード引継ぎ確認中",
  statusDownloading: "Chrome でダウンロード中",
  statusBlocked: "要確認",
  statusFailed: "ダウンロード失敗",
  statusComplete: "完了",

  // Companion Summary
  summaryBlockedTitle: "ダウンロード状態の確認が必要です",
  summaryExternalDownloadingTitle: "現在のダウンロード完了を待機中",
  summaryBlockedSubtitle: "状態を確認してから再開してください。",
  summaryVerificationTitle: "手動認証が必要です",
  summaryVerificationSubtitleRunning:
    "元のタブで認証を終えると自動で再開します。",
  summaryVerificationSubtitlePaused:
    "キューを一時停止しました。認証後に「キューを再開」を押してください。",
  summaryCycleCompleteTitle: "ダウンロードが完了しました！",
  summaryCycleCompleteSubtitleAttention:
    "要確認にいくつか残っています。あとで確認してください。",
  summaryCycleCompleteSubtitleRest:
    "すべて完了しました。履歴は「完了済み」で確認できます。",
  summaryPausedDownloadingTitle: "キュー停止中、ダウンロードは継続中",
  summaryPausedDownloadingSubtitle:
    "キューは一時停止中ですが、Chrome でのダウンロードは継続されます。",
  summaryReadyToGoTitle: "準備完了",
  summaryReadyToGoSubtitleWithQueued: (count) =>
    `${count} 件待機中。「キューを開始」で開始します。`,
  summaryReadyToGoSubtitleNoQueued: "URLを貼ってキューを始めましょう。",
  summaryWaitingCooldownTitle: "サイトのクールダウン待機中",
  summaryWaitingCooldownSubtitle:
    "サイトがクールダウン中です。猫ちゃんが代わりに待機しています。",
  summaryDownloadingTitle: "ダウンロード中",
  summaryDownloadingSubtitlePaused:
    "ファイルは Chrome 側で一時停止中です。再開され次第追跡を続けます。",
  summaryDownloadingSubtitleNormal:
    "このファイルが終わると自動で次に進みます。",
  summaryPreparingTitle: "ダウンロードの準備中",
  summaryQueuedWaitingSiteTitle: "サイトの応答待ち",
  summaryQueuedWaitingSiteSubtitle:
    "キューは保存済みです。許可され次第再開します。",

  // Brief Reason
  briefWaiting: "カウントダウン終了後、サイトを再確認します。",
  briefVerification: "元のタブで認証を完了してください。",
  briefPreparing: "サイトの状態を確認中...",
  briefTabTrackingLost: "作業タブの追跡が中断されました。",
  briefBlockedDefault: "現在の状態を確認する必要があります。",
  briefFallbackWatching: "サイトの応答を確認中。",

  // Notifications
  notifyCycleCompleteTitle: "QueueCat キュー完了",
  notifyCycleCompleteMessage: "Katfile のダウンロードがすべて完了しました。",
  notifyNeedsHelpTitle: "QueueCat からのお願い",
  notifyQueuePausedTitle: "QueueCat 対応が必要な項目があります",
  notifyTestTitle: "QueueCat テスト通知",
  notifyTestMessage: "通知は正常に機能しています。",

  // Preview Bar
  previewBarText: "オフラインUIプレビュー · ダウンロードは開始されません",
  previewBarScenarioLabel: "シナリオ",
  scenarioEmpty: "空のキュー",
  scenarioDownloading: "ダウンロード中",
  scenarioWaiting: "サイト待機中",
  scenarioVerification: "要認証",
  scenarioBlocked: "引継ぎ不明",
  scenarioUnknownSize: "サイズ不明",
  scenarioLongName: "長いファイル名",
  scenarioComplete: "全完了",
};
