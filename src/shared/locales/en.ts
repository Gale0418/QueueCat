import type { LocaleMessages } from "./types";

export const en: LocaleMessages = {
  tagline: "Let the cat wait in line for you!",
  brandNote: "Paste links and carry on.",
  introduction: [
    "QueueCat | Let the cat wait in line for you!",
    "Paste multiple links to queue them in order, wait out site cooldowns, and hand files directly to Chrome.",
    "Get pinged only when captcha or confirmation is needed—no more babysitting countdowns.",
    "Your queue and logs stay strictly on this computer, with a cozy room cat keeping watch.",
    "Currently a local Chrome test build requiring manual loading; full site flows are still being verified.",
  ].join("\n"),
  shareTip:
    "Only the product intro is copied; never includes your download data.",
  footerQuote: "Queued by QueueCat · Saved by Chrome",

  // Titles & Topbar
  popupTitle: "QueueCat",
  managerTitle: "QueueCat · Download Queue",
  breadcrumbPrefix: "Workspace",
  hostChip: "Katfile Free Download",

  // Nav & Tabs
  mainNavAria: "Main Navigation",
  tabGroupAria: "Queue Categories",
  navQueue: "Download Queue",
  navAttention: "Needs Attention",
  navComplete: "Completed",
  tabQueue: "Queue",
  tabAttention: "Attention",
  tabComplete: "Completed",
  chromeDownloads: "Chrome Downloads",
  settings: "Preferences",
  settingsShort: "Settings",
  localOnlyNote: "Stored locally only",

  // Companion & Hero
  runStatusWorking: "Cat on duty ฅ(•ω•ฅ)",
  runStatusResting: "Cat resting ฅ(－ω－)ฅ",
  mascotAlt: (title) => `Cat companion: ${title}`,
  heroEmptySubtitle:
    "Paste links—QueueCat handles the queue, Chrome saves the files.",
  defaultHeroSubtitle: "Paste links to build your queue.",
  actionAddUrls: "Add Download Links",
  actionAddShort: "Add Links",
  actionCheckDownloadStatus: "Check Download Status",
  actionGoToVerification: "Go to Verification",
  actionGoToTab: "Go to Tab",
  actionStartQueue: "Start Queue",
  actionPauseQueue: "Pause Queue",
  actionResumeQueue: "Resume Queue",

  // First Promise
  promiseAria: "What QueueCat does for you",
  promise1Title: "Batch Paste",
  promise1Desc: "Drop multiple links at once",
  promise2Title: "Auto Cooldown",
  promise2Desc: "No babysitting site timers",
  promise3Title: "Smart Alerts",
  promise3Desc: "Pinged only for captcha or issues",

  // Current Section
  currentSectionAria: "Current Download",
  noCurrentTitle: "No downloads currently in progress",
  serialNote: "One item at a time per site",
  currentLabel: "Current File",
  reconcileStartedDownload: "Reconcile Started Download",
  manageInChrome: "Manage this download in Chrome",
  nextFilePrefix: "Next",
  lastFileNotice: "This is the last one! ฅ(•ω•ฅ)",
  waitClockLabel: "Site countdown",
  downloadProgressAria: "Download progress",
  unknownSize: "Unknown size",
  checkingSite: "Checking site status...",
  lanePausedNotice: "This source is paused. Restart the queue or retry an item that needs attention.",
  resumeLane: "Resume queue",
  externalKatfileWait: "Another Katfile download is running in Chrome. The queue will continue when it finishes.",
  laneRateLimitedNotice: "This site is limiting requests. Wait for the limit to clear, then retry the original item.",
  retryRateLimitedItem: "Retry after limit clears",

  // Add Panel
  addPanelTitle: "Add Downloads",
  closeAddAria: "Close add links panel",
  addTip: "Paste Katfile links, one per line (or text containing links).",
  urlInputAria: "Katfile download URLs",
  urlPlaceholder: "https://katfile.biz/xxxxxxxxxxxx/file.rar.html",
  addFooterNotice:
    "Only added to queue; will not start downloading immediately.",
  shortcutHint: "Quick add",
  confirmAdd: "Add to Queue",
  confirmAddWithCount: (n) => `Add ${n} download${n === 1 ? "" : "s"}`,
  adding: "Adding...",
  previewValid: (n) => `${n} valid`,
  previewDuplicate: (n) => `${n} duplicate`,
  previewUnsupported: (n) => `${n} unsupported`,
  previewDetails: (n) => `View link details (${n})`,
  tagValid: "Ready",
  tagDuplicate: "Duplicate",
  tagUnsupported: "Unsupported",
  previewLimitNotice: "Showing first 30 only; all valid URLs will be added.",

  // Settings Panel
  settingsTitle: "Preferences",
  closeSettingsAria: "Close settings",
  languageLabel: "Display Language",
  languageHint: "Follow browser language or select manually.",
  optLangSystem: "Follow Browser Language",
  optLangEn: "English",
  optLangZhTW: "繁體中文（台灣）",
  optLangJa: "日本語",
  notificationsLabel: "Desktop Notifications",
  notificationsHint:
    "Notify when verification or action is needed, or when the batch finishes.",
  testNotificationLabel: "Test Notifications",
  testNotificationBtn: "Send Test Notification",
  notificationDenied:
    "Notifications are disabled. Please enable them in Chrome / Windows settings.",
  notificationGranted:
    "Chrome notifications enabled. Note: Windows Focus Assist may still hide alerts.",
  notificationDefault: "Windows Focus Assist may also hide notifications.",
  themeLabel: "Theme",
  themeSystem: "System default",
  themeLight: "Light",
  themeDark: "Dark",
  reducedMotionLabel: "Reduce Motion",
  reducedMotionHint:
    "Disables progress shimmer, ambient motion, and UI transitions (mascot stays static).",
  settingsHelp:
    "Download locations and prompt behavior follow Chrome settings. To pause, resume, or cancel active files, please use the Chrome Downloads page.",
  shortcutSummary: "Keyboard Shortcuts",
  shortcutCtrlEnter:
    "Add pasted links directly to the queue without auto-starting.",
  shortcutAltArrows: "Reorder pending items in the queue.",
  shortcutEscape:
    "Close the open panel, settings, or details without interrupting downloads.",
  aboutTitle: "About QueueCat",
  aboutDesc:
    "Batch queueing and gallery archiving in one place. Chrome saves every file locally with zero cloud sync.",
  shareIntroLabel: "Share with Friends",
  copyIntroBtn: "Copy Intro",
  copyIntroNote:
    "Only product intro is copied; never includes your download data.",

  // List & Rows
  clearComplete: "Clear Completed",
  listColName: "File Name",
  listColAction: "Status & Actions",
  actionMoveUpAria: "Move up",
  actionMoveUpTitle: "Move up (Alt + ↑)",
  actionMoveDownAria: "Move down",
  actionMoveDownTitle: "Move down (Alt + ↓)",
  actionRetryAria: "Retry queue",
  actionShowFileAria: "Show in folder",
  actionRemoveAria: "Remove item",
  actionStopRemove: "Stop and remove",
  emptyQueueTitle: "Queue is empty",
  emptyQueueDesc: "Paste supported links to start queueing.",
  emptyQueueBtn: "Add first batch of links",
  emptyAttentionTitle: "All clear here",
  emptyAttentionDesc: "Failed or interrupted items show up here.",
  emptyCompleteTitle: "No completed items yet",
  emptyCompleteDesc: "Files are saved by Chrome; only history stays here.",

  // Details
  detailsSectionAria: "File Details",
  detailsEmptyTitle: "Select an item to inspect",
  detailsEmptyDesc:
    "Source link, extraction info, and activity logs appear here.",
  detailsTitle: "File Details",
  closeDetailAria: "Close details",
  detailsWaitingFileName: "Waiting for website to provide file name",
  detailsSourceUrl: "Source URL",
  detailsGoToTab: "Go to Tab",
  detailsRecheck: "Re-check",
  detailsActivityLog: "Activity Log",
  detailsNoEvents: "Added to queue; processing has not started yet.",

  // Reconcile Panel
  reconcileTitle: "Reconcile Started Download",
  closeReconcileAria: "Close reconciliation",
  reconcileCurrentPrefix: "Current file: ",
  reconcileTip:
    "If you already clicked 'Continue Free Download' on Katfile, check the file name, timestamp, and size in Chrome before confirming it is the same download. Confirming will only resume tracking without re-downloading.",
  btnFindDownloads: "Find Reconcilable Downloads",
  btnFindDownloadsLoading: "Loading...",
  btnAdoptDownload: "Confirm this download & resume tracking",
  reconcileStatusDownloading: "Downloading",
  reconcileStatusComplete: "Completed",
  reconcileNotFound:
    "No downloads matching the file name, time, and Katfile domain were found. Please check Chrome first and avoid clicking download again.",

  // Toasts
  toastCopyIntroSuccess:
    "Intro copied. Product description only, no download data included.",
  toastCopyIntroFallback:
    "Unable to copy automatically. Text selected; please copy manually.",
  toastMovedItem: (pos, total) =>
    `Moved to position ${pos} of ${total} pending downloads.`,
  toastAddedRunning: (n) =>
    `Added ${n} download${n === 1 ? "" : "s"} to the queue.`,
  toastAddedPaused: (n) =>
    `Queued ${n} download${n === 1 ? "" : "s"}. Click "Start Queue" when ready.`,
  toastAdoptLinked:
    "Linked with Chrome download; the cat will continue tracking.",
  toastAdoptBlocked: "Linked download, but Chrome still requires your review.",
  toastGenericError: "Operation did not complete. Please try again.",
  toastFindDownloadsError: "Unable to reconcile downloads",
  toastRefreshError: "Unable to load queue.",

  // Popup & Footer
  popupSummary: (queue, complete, attention) =>
    `Queue ${queue} · Complete ${complete} · Attention ${attention}`,
  btnOpenManager: "Full Manager Page",
  btnShare: "Share with Friends",
  footerCatQuote: "Queued by QueueCat · Saved by Chrome",

  // Status Labels
  statusQueued: "Queued",
  statusPreparing: "Preparing page",
  statusWaiting: "Waiting on site",
  statusVerification: "Verification needed",
  statusHandoff: "Confirming download handoff",
  statusDownloading: "Chrome downloading",
  statusBlocked: "Needs review",
  statusFailed: "Download failed",
  statusComplete: "Completed",

  // Companion Summary
  summaryBlockedTitle: "Download status needs review",
  summaryExternalDownloadingTitle: "Waiting for active download to finish",
  summaryBlockedSubtitle: "Check this item's status before resuming.",
  summaryVerificationTitle: "Verification needed",
  summaryVerificationSubtitleRunning:
    "Finish the check in the source tab and the queue will resume.",
  summaryVerificationSubtitlePaused:
    "Queue paused; click 'Resume Queue' after finishing verification.",
  summaryCycleCompleteTitle: "All downloads finished!",
  summaryCycleCompleteSubtitleAttention:
    "A few items are waiting in Needs Attention.",
  summaryCycleCompleteSubtitleRest:
    "Everything finished cleanly. Logs are in Completed.",
  summaryPausedDownloadingTitle: "Queue paused, downloads continue",
  summaryPausedDownloadingSubtitle:
    "Queueing is paused; downloads in Chrome will keep running.",
  summaryReadyToGoTitle: "Queue ready",
  summaryReadyToGoSubtitleWithQueued: (count) =>
    `${count} item${count === 1 ? "" : "s"} ready. Click "Start Queue" to run.`,
  summaryReadyToGoSubtitleNoQueued: "Paste links to build your queue.",
  summaryWaitingCooldownTitle: "Waiting out site cooldown",
  summaryWaitingCooldownSubtitle:
    "The site is still cooling down; the cat is waiting for you.",
  summaryDownloadingTitle: "Downloading now",
  summaryDownloadingSubtitlePaused:
    "File is paused in Chrome; tracking will resume once unpaused.",
  summaryDownloadingSubtitleNormal:
    "The next item starts automatically after this one.",
  summaryPreparingTitle: "Preparing download",
  summaryQueuedWaitingSiteTitle: "Waiting on site response",
  summaryQueuedWaitingSiteSubtitle:
    "Queue saved; continuing once the site allows.",

  // Brief Reason
  briefWaiting: "Will recheck the site once countdown ends.",
  briefVerification: "Please complete verification in original tab.",
  briefPreparing: "Checking site status...",
  briefTabTrackingLost: "Tab tracking interrupted.",
  briefBlockedDefault: "Current status needs confirmation.",
  briefFallbackWatching: "Checking site response.",

  // Notifications
  notifyCycleCompleteTitle: "QueueCat Queue Completed",
  notifyCycleCompleteMessage: "Katfile download batch has finished.",
  notifyNeedsHelpTitle: "QueueCat Needs Your Help",
  notifyQueuePausedTitle: "QueueCat Item Needs Attention",
  notifyTestTitle: "QueueCat Test Notification",
  notifyTestMessage: "Notification settings are working properly.",

  // Preview Bar
  previewBarText: "Offline Preview · Will not start downloads",
  previewBarScenarioLabel: "Scenario",
  scenarioEmpty: "Empty Queue",
  scenarioDownloading: "Downloading",
  scenarioWaiting: "Site Waiting",
  scenarioVerification: "Verification",
  scenarioBlocked: "Handoff Unknown",
  scenarioUnknownSize: "Unknown Size",
  scenarioLongName: "Long Filename",
  scenarioComplete: "All Complete",
};
