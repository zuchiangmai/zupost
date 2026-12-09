import { useCallback, useEffect, useState } from "react";

export type Locale = "zh-Hans" | "en";

const LOCALE_STORAGE_KEY = "zupost_locale_v1";

export const MESSAGES = {
  "zh-Hans": {
    "app.name": "ZuPost",
    "lang.toggle": "EN",
    "lang.aria": "切换界面语言",
    "city.connected": "已连接城邦",
    "city.disconnected": "未连接城邦",
    "city.connect": "连接 zuchiangmai.com",
    "city.sync": "同步",
    "city.syncing": "正在同步…",
    "city.openedLogin": "已打开城邦发布页，登录完成后自动同步。",
    "city.syncedNow": "已同步 {count} 条素材与草稿。",
    "city.needTab": "请先在打开的城邦页面完成登录，再点同步。",
    "city.standaloneHint": "请在 Chrome 加载 .output/chrome-mv3 扩展以连接城邦。",
    "city.identityAria": "切换发布身份",
    "city.personalSuffix": "个人",
    "city.citySuffix": "城邦",
    "studio.libraryBtn": "素材与草稿",
    "studio.closeDrawer": "收起",
    "studio.prepareDrafts": "备好 {count} 个草稿",
    "studio.preparing": "正在依次打开并填充草稿…",
    "studio.prepared": "已就绪 {count} 个渠道，请逐一确认发布。",
    "studio.loadExtHint": "请在 Chrome 加载扩展目录后使用自动填草稿。",
    "studio.savedStatus": "已自动保存",
    "studio.savedWithRefs": "已保存 · 引用 {count} 条素材",
    "studio.newDraft": "新建稿件",
    "studio.untitled": "未命名稿件",
    "studio.typeArticle": "长文",
    "studio.typeShort": "短贴 / 连帖",
    "studio.typeCarousel": "图集 / 轮播",
    "studio.typeVideo": "短片",
    "studio.titlePlaceholder": "输入标题…",
    "studio.leadPlaceholder": "导语或副标题（可选）…",
    "studio.editorPlaceholder": "开始写作，或从左侧素材库点击照片与金句直接插入…",
    "studio.shortPlaceholder": "写一条动态或连帖正文…",
    "studio.addSegment": "+ 加一段连帖",
    "studio.removeSegment": "删除此段",
    "studio.segmentLabel": "第 {n} 段",
    "studio.coverLabel": "封面图",
    "studio.setCover": "设为封面",
    "studio.removeCover": "移除封面",
    "studio.uploadLocal": "上传本地图",
    "studio.uploadVideo": "选择短片（15MB 内）",
    "studio.videoV2Hint": "支持 15MB 以内短片直接注入；100MB+ 长视频将在 v2 流式上传支持。",
    "studio.attachedMedia": "已选配图 ({count})",
    "studio.noMediaYet": "点击左侧照片缩略图，或点「上传本地图」添加配图。",
    "studio.toolH2": "小标题",
    "studio.toolBold": "加粗",
    "studio.toolQuote": "引用",
    "studio.toolLink": "链接",
    "studio.toolLinkPrompt": "输入链接地址（https://…）",
    "studio.disconnectedHint": "尚未连接城邦：点击顶部「连接 zuchiangmai.com」即可浏览你的档案馆照片与草稿，也可直接本地写作。",
    "studio.longChannels": "长文平台",
    "studio.shortChannels": "短贴与图集平台",
    "studio.relayToggle": "发完长文后，自动把链接挂进短贴末尾",
    "studio.relayOn": "已开启",
    "studio.relayOff": "已关闭",
    "studio.recheckLogin": "检测登录",
    "studio.signedIn": "已登录",
    "studio.notSignedIn": "未登录",
    "studio.openPlatformLogin": "去登录",
    "studio.expectedHandle": "城邦预期账号：{handle}",
    "studio.channelModeSynced": "跟随母稿",
    "studio.channelModeCustom": "已单独改写",
    "studio.channelEditLabel": "{channel} 专属文案（改写不影响母稿）",
    "studio.channelReset": "还原母稿",
    "studio.testOneChannel": "只试发 {channel}",
    "studio.redditSub": "目标 Subreddit 版块",
    "studio.substackPub": "Substack 专栏名（可选）",
    "studio.required": "必填",
    "studio.slidesMeta": "{count} 张图 · {aspect} 画幅",
    "studio.quoteCardAdded": "已生成 4:5 金句图卡并加入配图。",
    "studio.photoAdded": "已将照片加入当前配图。",
    "studio.deckLoaded": "已把图文稿载入为当前长文大纲。",
    "studio.deckLinkedIn": "已将《{title}》关联到 LinkedIn PDF 轮播。",
    "shelf.sources": "素材 ({count})",
    "shelf.drafts": "草稿 ({count})",
    "shelf.posted": "已发 ({count})",
    "shelf.poolAll": "全部来源",
    "shelf.poolArchive": "档案馆",
    "shelf.poolPrivate": "私人数据舱",
    "shelf.allEvents": "全部活动",
    "shelf.searchPlaceholder": "搜索标题、摘要或金句…",
    "shelf.catAll": "全部",
    "shelf.catImage": "照片",
    "shelf.catDeck": "图文稿",
    "shelf.catAudio": "录音",
    "shelf.catText": "笔记",
    "shelf.catVideo": "视频",
    "shelf.used": "已用",
    "shelf.loadMore": "加载更多（还有 {left} 条）",
    "shelf.emptyMaterials": "当前筛选下暂无素材。",
    "shelf.emptyDrafts": "还没有草稿，点上方「新建稿件」开始。",
    "shelf.emptyPosted": "发布后，各平台外链回执会自动汇总在这里。",
    "shelf.fromCity": "城邦草稿",
    "shelf.fromLocal": "本机草稿",
    "shelf.deleteDraft": "删除",
    "shelf.deckMeta": "图文稿 · {pages} 页",
    "shelf.audioMeta": "录音 · {speaker} {time}",
    "shelf.videoMeta": "视频",
    "shelf.privateTag": "私人",
    "shelf.archiveTag": "档案馆",
    "shelf.slidesBtn": "选页",
    "shelf.toArticleBtn": "转长文",
    "shelf.quoteBtn": "插金句",
    "shelf.quoteCardBtn": "做金句卡",
    "shelf.insertBtn": "插入",
    "shelf.attachBtn": "配图",
    "shelf.backSources": "返回素材",
    "shelf.slidePage": "第 {page} / {total} 页",
    "shelf.insertSlide": "插入本页",
    "shelf.pdfCarousel": "LinkedIn PDF",
    "suggest.accept": "接受",
    "suggest.dismiss": "忽略",
    "sp.openStudio": "打开工作台",
    "sp.queue": "投递进度",
    "sp.publishedCount": "已发布 {done} / {total}",
    "sp.idle": "空闲",
    "sp.statePublished": "已发布",
    "sp.stateDraftReady": "草稿就绪",
    "sp.stateWaiting": "等 {channel} 发布后自动续发",
    "sp.stateRunning": "正在填充 {done}/{total}",
    "sp.stateStopped": "已暂停",
    "sp.stateQueued": "排队中",
    "sp.focusTab": "去确认发布",
    "sp.viewPost": "查看帖子",
    "sp.retry": "重试",
    "sp.copy": "复制正文",
    "sp.copied": "已复制",
    "sp.emptyQueue": "点击「打开工作台」写稿并选择渠道，这里会实时跟踪每一条发布进度。",
    "sp.webClips": "网页剪藏",
    "sp.sendToStudio": "送进工作台",
    "sp.remove": "移除",
    "sp.noClips": "在任意网页选中文字右键「保存到 ZuPost 草稿」，素材会出现在这里。",
    "preflight.notSignedIn": "浏览器尚未登录 {channel}，请先点上方「去登录」。",
    "preflight.missingSubreddit": "Reddit 投递前需填写目标版块（如 r/longevity）。",
    "preflight.missingVisual": "Instagram 需要至少 1 张配图或金句卡。",
    "preflight.videoStreamV2": "长视频流式上传将在 v2 支持，请先用 15MB 以内短片。",
    "preflight.accountMismatch": "当前登录账号与城邦预期（{expected}）不一致，请核对。",
  },
  en: {
    "app.name": "ZuPost",
    "lang.toggle": "中文",
    "lang.aria": "Switch language",
    "city.connected": "Connected",
    "city.disconnected": "Not Connected",
    "city.connect": "Connect zuchiangmai.com",
    "city.sync": "Sync",
    "city.syncing": "Syncing…",
    "city.openedLogin": "Opened city post page — syncing automatically once signed in.",
    "city.syncedNow": "Synced {count} materials and drafts.",
    "city.needTab": "Sign in on zuchiangmai.com first, then click Sync.",
    "city.standaloneHint": "Load .output/chrome-mv3 in Chrome to connect your city.",
    "city.identityAria": "Switch publishing identity",
    "city.personalSuffix": "Personal",
    "city.citySuffix": "City",
    "studio.libraryBtn": "Library",
    "studio.closeDrawer": "Close",
    "studio.prepareDrafts": "Prepare {count} Drafts",
    "studio.preparing": "Opening and filling channel drafts…",
    "studio.prepared": "{count} channels ready — review and publish each tab.",
    "studio.loadExtHint": "Load the unpacked extension in Chrome to fill channel tabs.",
    "studio.savedStatus": "Saved",
    "studio.savedWithRefs": "Saved · {count} archive refs",
    "studio.newDraft": "New Draft",
    "studio.untitled": "Untitled draft",
    "studio.typeArticle": "Long Essay",
    "studio.typeShort": "Short / Thread",
    "studio.typeCarousel": "Photos / Deck",
    "studio.typeVideo": "Short Clip",
    "studio.titlePlaceholder": "Title…",
    "studio.leadPlaceholder": "Subtitle or lead (optional)…",
    "studio.editorPlaceholder": "Start writing, or click photos and quotes from the library to insert…",
    "studio.shortPlaceholder": "Write a post or thread segment…",
    "studio.addSegment": "+ Add Thread Post",
    "studio.removeSegment": "Remove",
    "studio.segmentLabel": "Post {n}",
    "studio.coverLabel": "Cover Image",
    "studio.setCover": "Set Cover",
    "studio.removeCover": "Remove Cover",
    "studio.uploadLocal": "Upload Image",
    "studio.uploadVideo": "Choose Clip (<=15MB)",
    "studio.videoV2Hint": "Clips under 15MB inject directly; 100MB+ video streaming arrives in v2.",
    "studio.attachedMedia": "Attached Media ({count})",
    "studio.noMediaYet": "Click a photo thumbnail from the library or upload a local image.",
    "studio.toolH2": "Heading",
    "studio.toolBold": "Bold",
    "studio.toolQuote": "Quote",
    "studio.toolLink": "Link",
    "studio.toolLinkPrompt": "Enter URL (https://…)",
    "studio.disconnectedHint": "Not connected yet — click Connect zuchiangmai.com above to browse your Archive photos & drafts, or write locally.",
    "studio.longChannels": "Long-Form Channels",
    "studio.shortChannels": "Short & Visual Channels",
    "studio.relayToggle": "Append essay link to short posts after publishing",
    "studio.relayOn": "On",
    "studio.relayOff": "Off",
    "studio.recheckLogin": "Check Login",
    "studio.signedIn": "Signed In",
    "studio.notSignedIn": "Sign In Needed",
    "studio.openPlatformLogin": "Open Login",
    "studio.expectedHandle": "Expected city handle: {handle}",
    "studio.channelModeSynced": "Synced",
    "studio.channelModeCustom": "Customized",
    "studio.channelEditLabel": "{channel} copy (edits won’t alter master draft)",
    "studio.channelReset": "Reset",
    "studio.testOneChannel": "Test {channel} Only",
    "studio.redditSub": "Target Subreddit",
    "studio.substackPub": "Substack Publication (optional)",
    "studio.required": "Required",
    "studio.slidesMeta": "{count} images · {aspect}",
    "studio.quoteCardAdded": "Generated 4:5 Quote Card and attached to media.",
    "studio.photoAdded": "Attached photo to current draft.",
    "studio.deckLoaded": "Loaded deck outline into essay draft.",
    "studio.deckLinkedIn": "Attached “{title}” for LinkedIn PDF carousel.",
    "shelf.sources": "Library ({count})",
    "shelf.drafts": "Drafts ({count})",
    "shelf.posted": "Posted ({count})",
    "shelf.poolAll": "All Pools",
    "shelf.poolArchive": "Archive",
    "shelf.poolPrivate": "My Private",
    "shelf.allEvents": "All Events",
    "shelf.searchPlaceholder": "Search titles, excerpts, quotes…",
    "shelf.catAll": "All",
    "shelf.catImage": "Photos",
    "shelf.catDeck": "Decks",
    "shelf.catAudio": "Audio",
    "shelf.catText": "Notes",
    "shelf.catVideo": "Video",
    "shelf.used": "Used",
    "shelf.loadMore": "Load More ({left} left)",
    "shelf.emptyMaterials": "No materials match this filter.",
    "shelf.emptyDrafts": "No drafts yet — click New Draft above.",
    "shelf.emptyPosted": "Published links from every channel will appear here.",
    "shelf.fromCity": "City",
    "shelf.fromLocal": "Local",
    "shelf.deleteDraft": "Delete",
    "shelf.deckMeta": "Deck · {pages} slides",
    "shelf.audioMeta": "Audio · {speaker} {time}",
    "shelf.videoMeta": "Video",
    "shelf.privateTag": "Private",
    "shelf.archiveTag": "Archive",
    "shelf.slidesBtn": "Slides",
    "shelf.toArticleBtn": "To Essay",
    "shelf.quoteBtn": "Quote",
    "shelf.quoteCardBtn": "Quote Card",
    "shelf.insertBtn": "Insert",
    "shelf.attachBtn": "Attach",
    "shelf.backSources": "Back",
    "shelf.slidePage": "Slide {page} / {total}",
    "shelf.insertSlide": "Insert Slide",
    "shelf.pdfCarousel": "LinkedIn PDF",
    "suggest.accept": "Accept",
    "suggest.dismiss": "Dismiss",
    "sp.openStudio": "Open Studio",
    "sp.queue": "Delivery Queue",
    "sp.publishedCount": "{done} / {total} Published",
    "sp.idle": "Idle",
    "sp.statePublished": "Published",
    "sp.stateDraftReady": "Draft Ready",
    "sp.stateWaiting": "Waiting on {channel}",
    "sp.stateRunning": "Filling {done}/{total}",
    "sp.stateStopped": "Stopped",
    "sp.stateQueued": "Queued",
    "sp.focusTab": "Review & Publish",
    "sp.viewPost": "View Post",
    "sp.retry": "Retry",
    "sp.copy": "Copy Text",
    "sp.copied": "Copied",
    "sp.emptyQueue": "Open Studio to write and choose channels. Live delivery status appears here.",
    "sp.webClips": "Web Clips",
    "sp.sendToStudio": "Send to Studio",
    "sp.remove": "Remove",
    "sp.noClips": "Select text on any page and right-click “Save to ZuPost Draft” to clip quotes here.",
    "preflight.notSignedIn": "Sign in to {channel} in Chrome first.",
    "preflight.missingSubreddit": "Enter a subreddit (e.g. r/longevity) for Reddit.",
    "preflight.missingVisual": "Instagram requires at least 1 image or quote card.",
    "preflight.videoStreamV2": "Large video streams arrive in v2; use a clip under 15MB.",
    "preflight.accountMismatch": "Active browser account differs from city handle ({expected}).",
  },
} as const;

export type MessageKey = keyof (typeof MESSAGES)["en"];

export function detectInitialLocale(): Locale {
  if (typeof window !== "undefined") {
    const queryLang = new URLSearchParams(window.location.search).get("lang")?.toLowerCase();
    if (queryLang === "en") return "en";
    if (queryLang === "zh" || queryLang === "zh-hans" || queryLang === "zh-cn") return "zh-Hans";
    try {
      const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (saved === "zh-Hans" || saved === "en") return saved;
    } catch {
      return "zh-Hans";
    }
  }
  if (typeof navigator !== "undefined") {
    const langs = [...(navigator.languages ?? []), navigator.language].filter(Boolean);
    if (langs.some((l) => l.toLowerCase().startsWith("zh"))) {
      return "zh-Hans";
    }
  }
  return "zh-Hans";
}

export function formatMessage(
  locale: Locale,
  key: MessageKey,
  vars?: Readonly<Record<string, string | number>>,
): string {
  const table = MESSAGES[locale];
  let out: string = table[key];
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      out = out.replaceAll(`{${k}}`, String(v));
    }
  }
  return out;
}

export function useLocale(): {
  readonly locale: Locale;
  readonly setLocale: (next: Locale) => void;
  readonly toggleLocale: () => void;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
} {
  const [locale, setLocaleState] = useState<Locale>(detectInitialLocale);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      return;
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => (prev === "zh-Hans" ? "en" : "zh-Hans"));
  }, []);

  const t = useCallback(
    (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => formatMessage(locale, key, vars),
    [locale],
  );

  return { locale, setLocale, toggleLocale, t };
}
