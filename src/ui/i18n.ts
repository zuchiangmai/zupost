import { useCallback, useEffect, useState } from "react";
import type { CityMaterialItem } from "../contracts/composer.ts";

export type Locale = "zh-Hans" | "en";

const LOCALE_STORAGE_KEY = "zupost_locale_v1";

export const MESSAGES = {
  "zh-Hans": {
    "app.name": "ZuPost",
    "lang.toggle": "EN",
    "lang.aria": "切换界面语言",
    "city.connected": "已连接城邦",
    "city.disconnected": "未登录城邦",
    "city.signIn": "登录 zuchiangmai.com",
    "city.sync": "刷新连接",
    "city.syncing": "正在同步…",
    "city.openedLogin": "已打开 zuchiangmai.com，登录后将自动同步身份与素材库。",
    "city.syncedNow": "已从 {host} 同步 {count} 条素材。",
    "city.needTab": "请先在浏览器打开并登录 zuchiangmai.com，再点击刷新连接。",
    "city.standaloneHint": "请在 Chrome 加载 .output/chrome-mv3 扩展以连接 zuchiangmai.com。",
    "studio.prepareDrafts": "生成 {count} 个渠道草稿",
    "studio.preparing": "正在 ZuPost 标签组中依次备好海外渠道草稿…",
    "studio.prepared": "已在侧边栏就绪 {count} 个渠道，请逐一核对后手动发布。",
    "studio.loadExtHint": "请在 Chrome 加载未打包扩展目录 .output/chrome-mv3 后使用多标签草稿注入。",
    "studio.draftActive": "草稿编辑中",
    "studio.loroStatus": "Tiptap + Loro 实时同步 · 已引用 {count} 条档案馆素材",
    "studio.titlePlaceholder": "输入母稿标题…",
    "studio.leadPlaceholder": "输入导语或副标题…",
    "studio.editorPlaceholder": "开始撰写母稿，或从左侧档案馆与私人数据舱一键插入图文稿与 ZuTalk 金句…",
    "studio.wave1": "第一波 · 长文主发",
    "studio.canonical": "原文主链",
    "studio.wave2": "第二波 · 短贴与轮播",
    "studio.relayOn": "自动挂原文链接：开",
    "studio.relayOff": "自动挂原文链接：关",
    "studio.on": "已选",
    "studio.off": "未选",
    "studio.redditSub": "目标 Subreddit 版块",
    "studio.required": "必填",
    "studio.preview": "{channel} 预览",
    "studio.reset": "恢复母稿同步",
    "studio.slidesMeta": "{count} 张卡片 · {aspect} 画幅",
    "studio.quoteCardAdded": "已生成 4:5 金句卡，供 Instagram 与 X 使用。",
    "studio.deckLoaded": "已载入图文稿大纲到当前母稿。",
    "studio.deckLinkedIn": "已将《{title}》关联到 LinkedIn PDF 轮播。",
    "shelf.sources": "素材库 ({count})",
    "shelf.drafts": "草稿 (1)",
    "shelf.poolAll": "全部库",
    "shelf.poolArchive": "档案馆",
    "shelf.poolPrivate": "私人数据舱",
    "shelf.searchPlaceholder": "搜索档案馆与私人素材…",
    "shelf.archiveHeader": "城邦档案馆 · {event}",
    "shelf.autoCredit": "自动署名",
    "shelf.catAll": "全部",
    "shelf.catDeck": "图文稿",
    "shelf.catAudio": "录音",
    "shelf.catImage": "图片",
    "shelf.catText": "笔记",
    "shelf.catVideo": "视频",
    "shelf.used": "已引用",
    "shelf.deckMeta": "图文稿 · {pages} 页",
    "shelf.audioMeta": "ZuTalk 录音 · {speaker} {time}",
    "shelf.videoMeta": "视频 · 短片 / 预留长视频接口",
    "shelf.privatePhoto": "图片 · 私人数据舱",
    "shelf.archiveNote": "档案馆笔记",
    "shelf.slidesBtn": "选页",
    "shelf.toArticleBtn": "转成长文",
    "shelf.quoteBtn": "插入金句",
    "shelf.quoteCardBtn": "生成金句卡",
    "shelf.insertBtn": "插入正文",
    "shelf.backSources": "返回素材库",
    "shelf.slidePage": "第 {page} / {total} 页",
    "shelf.insertSlide": "插入本页",
    "shelf.pdfCarousel": "LinkedIn PDF 轮播",
    "shelf.loroSynced": "Loro 已同步",
    "shelf.active": "当前草稿",
    "suggest.accept": "接受",
    "suggest.dismiss": "忽略",
    "sp.openStudio": "打开工作台",
    "sp.queue": "多渠道投递队列",
    "sp.publishedCount": "已发布 {done} / {total}",
    "sp.idle": "空闲",
    "sp.statePublished": "已发布",
    "sp.stateDraftReady": "草稿就绪",
    "sp.stateWaiting": "等待 {channel} 发布回链",
    "sp.stateRunning": "正在填充 {done}/{total}",
    "sp.stateStopped": "已暂停",
    "sp.stateQueued": "排队中",
    "sp.focusTab": "打开标签页",
    "sp.viewPost": "查看帖子",
    "sp.retry": "重试",
    "sp.copy": "复制正文",
    "sp.copied": "已复制",
    "sp.emptyQueue": "当前没有进行中的投递任务。",
    "sp.newDraft": "新建母稿",
    "sp.quickDrop": "档案馆快捷摘录",
    "sp.copySnippet": "复制摘录",
    "sp.webClips": "网页剪藏",
    "sp.remove": "移除",
    "preflight.notSignedIn": "浏览器尚未登录 {channel}，请先在对应网页登录账号。",
    "preflight.missingSubreddit": "Reddit 投递前需先填写目标版块（如 r/longevity）。",
    "preflight.videoStreamV2": "长视频流式上传将在 v2 支持，请先使用 15MB 以内短片或外链。",
    "preflight.accountMismatch": "当前登录账号与城邦预期账号（{expected}）不一致，请核对后再发布。",
  },
  en: {
    "app.name": "ZuPost",
    "lang.toggle": "中文",
    "lang.aria": "Switch language",
    "city.connected": "Bridge Live",
    "city.disconnected": "Not Signed In",
    "city.signIn": "Sign In to zuchiangmai.com",
    "city.sync": "Refresh",
    "city.syncing": "Syncing…",
    "city.openedLogin": "Opened zuchiangmai.com — identity and Archive sync automatically once signed in.",
    "city.syncedNow": "Synced {count} materials from {host}.",
    "city.needTab": "Open and sign in on zuchiangmai.com first, then click Refresh.",
    "city.standaloneHint": "Load .output/chrome-mv3 in Chrome to connect zuchiangmai.com.",
    "studio.prepareDrafts": "Prepare {count} Drafts",
    "studio.preparing": "Preparing overseas drafts in ZuPost tab group…",
    "studio.prepared": "Opened {count} overseas channels in Chrome Side Panel.",
    "studio.loadExtHint": "Load unpacked extension .output/chrome-mv3 in Chrome to run draft injection.",
    "studio.draftActive": "Draft Active",
    "studio.loroStatus": "Tiptap + Loro Synced · {count} Archive refs",
    "studio.titlePlaceholder": "Article title…",
    "studio.leadPlaceholder": "Subtitle or lead…",
    "studio.editorPlaceholder": "Write your manuscript, or insert slides and ZuTalk quotes from the Archive shelf…",
    "studio.wave1": "Wave 1 · Long-Form Essays",
    "studio.canonical": "Canonical",
    "studio.wave2": "Wave 2 · Threads & Carousels",
    "studio.relayOn": "Link Relay On",
    "studio.relayOff": "Link Relay Off",
    "studio.on": "On",
    "studio.off": "Off",
    "studio.redditSub": "Target Subreddit",
    "studio.required": "Required",
    "studio.preview": "{channel} Preview",
    "studio.reset": "Reset",
    "studio.slidesMeta": "{count} slides · {aspect}",
    "studio.quoteCardAdded": "Added 4:5 Quote Card for Instagram & X.",
    "studio.deckLoaded": "Loaded Deck outline into manuscript.",
    "studio.deckLinkedIn": "Attached “{title}” for LinkedIn PDF Carousel.",
    "shelf.sources": "Sources ({count})",
    "shelf.drafts": "Drafts (1)",
    "shelf.poolAll": "All Pools",
    "shelf.poolArchive": "Archive",
    "shelf.poolPrivate": "My Private",
    "shelf.searchPlaceholder": "Search materials…",
    "shelf.archiveHeader": "City Archive · {event}",
    "shelf.autoCredit": "Auto-Credit",
    "shelf.catAll": "All",
    "shelf.catDeck": "Decks",
    "shelf.catAudio": "Audio",
    "shelf.catImage": "Photos",
    "shelf.catText": "Notes",
    "shelf.catVideo": "Video",
    "shelf.used": "Used",
    "shelf.deckMeta": "Deck · {pages} Slides",
    "shelf.audioMeta": "ZuTalk · {speaker} {time}",
    "shelf.videoMeta": "Video · Clip / v2 Stream",
    "shelf.privatePhoto": "Photo · My Private",
    "shelf.archiveNote": "Archive Note",
    "shelf.slidesBtn": "Slides",
    "shelf.toArticleBtn": "To Article",
    "shelf.quoteBtn": "Quote",
    "shelf.quoteCardBtn": "Quote Card",
    "shelf.insertBtn": "Insert",
    "shelf.backSources": "Back to Sources",
    "shelf.slidePage": "Slide {page} / {total}",
    "shelf.insertSlide": "Insert Slide",
    "shelf.pdfCarousel": "PDF Carousel",
    "shelf.loroSynced": "Loro Synced",
    "shelf.active": "Active",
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
    "sp.focusTab": "Focus Tab",
    "sp.viewPost": "View Post",
    "sp.retry": "Retry",
    "sp.copy": "Copy",
    "sp.copied": "Copied",
    "sp.emptyQueue": "No active deliveries yet.",
    "sp.newDraft": "New Draft",
    "sp.quickDrop": "Archive Quick Drop",
    "sp.copySnippet": "Copy Snippet",
    "sp.webClips": "Web Clips",
    "sp.remove": "Remove",
    "preflight.notSignedIn": "Sign in to {channel} in Chrome first.",
    "preflight.missingSubreddit": "Choose a target subreddit (e.g. r/longevity) before preparing Reddit.",
    "preflight.videoStreamV2": "Large video streams arrive in v2; use a clip under 15MB or a link.",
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

export interface LocalizedSeedData {
  readonly eventTitle: string;
  readonly title: string;
  readonly lead: string;
  readonly html: string;
  readonly plain: string;
  readonly suggestionSummary: string;
  readonly suggestionTarget: string;
  readonly suggestionProposed: string;
  readonly materials: readonly CityMaterialItem[];
}

export function getLocalizedSeedData(locale: Locale): LocalizedSeedData {
  if (locale === "en") {
    return {
      eventTitle: "Longevity Roundtable",
      title: "Longevity Biomarkers in Clinical Practice",
      lead: "Field notes on post-meal glucose curves, ApoB thresholds, and sleep recovery.",
      html: [
        "<p>Quarterly ApoB checks paired with two-week continuous glucose curves catch metabolic drift years before annual fasting bloodwork shifts outside reference bounds.</p>",
        "<h2>Cohort Findings</h2>",
        "<p>Standardized post-meal recovery slopes separated insulin-sensitive participants from early drift cohorts across the 90-day ZuChiangMai roundtable dataset.</p>",
      ].join(""),
      plain:
        "Quarterly ApoB checks paired with two-week continuous glucose curves catch metabolic drift years before annual fasting bloodwork shifts outside reference bounds.\n\nCohort Findings\n\nStandardized post-meal recovery slopes separated insulin-sensitive participants from early drift cohorts across the 90-day ZuChiangMai roundtable dataset.",
      suggestionSummary: "Insert Deck P4 (Meal Slope) after Cohort Findings",
      suggestionTarget: "Cohort Findings",
      suggestionProposed: "Figure 4 (Deck P4): Two-hour post-meal recovery slope separates early drift cohorts.",
      materials: [
        {
          id: "mat-deck-01",
          ref: "arc:deck-01",
          pool: "archive",
          kind: "deck",
          title: "90-Day Glucose & ApoB Deck",
          eventId: "ev-longevity",
          eventTitle: "Longevity Roundtable",
          collectionId: "col-metabolic",
          collectionTitle: "Metabolic Health",
          usedInActiveDraft: true,
          deckPages: 12,
          excerpt: "Two-hour post-meal recovery slope separates insulin-sensitive subjects from early drift cohorts.",
        },
        {
          id: "mat-audio-01",
          ref: "arc:audio-01",
          pool: "archive",
          kind: "audio",
          title: "Roundtable Key Takeaways",
          eventId: "ev-longevity",
          eventTitle: "Longevity Roundtable",
          collectionId: "col-metabolic",
          collectionTitle: "Metabolic Health",
          inlineQuotes: [
            {
              speaker: "Dr. Lin",
              timeMs: 862000,
              timeLabel: "14:22",
              text: "Post-meal glucose slope catches metabolic drift years before fasting panels.",
              marked: true,
            },
          ],
        },
        {
          id: "mat-photo-01",
          ref: "pod:photo-01",
          pool: "private",
          kind: "image",
          title: "Roundtable Speaker Panel",
          eventId: "ev-longevity",
          eventTitle: "Longevity Roundtable",
          excerpt: "High-resolution 16:9 and 4:5 cropped speaker panel photograph.",
        },
        {
          id: "mat-note-01",
          ref: "arc:note-01",
          pool: "archive",
          kind: "text",
          title: "Cohort Protocol Summary",
          eventId: "ev-longevity",
          eventTitle: "Longevity Roundtable",
          excerpt: "Standardized 14-day post-prandial meal logs combined with quarterly lipid tracking.",
        },
        {
          id: "mat-video-01",
          ref: "arc:video-01",
          pool: "archive",
          kind: "video",
          title: "Roundtable 90-Second Clip",
          eventId: "ev-longevity",
          eventTitle: "Longevity Roundtable",
          excerpt: "Short clip ready for X/Threads/Bluesky; full 45-min talk uses v2 stream slot.",
        },
      ],
    };
  }

  return {
    eventTitle: "长寿圆桌交流",
    title: "临床实践中的长寿生物标志物观察",
    lead: "结合 ZuChiangMai 圆桌 90 天实测，记录餐后血糖曲线、ApoB 阈值与睡眠恢复要点。",
    html: [
      "<p>季度检测 ApoB 配合两周血糖曲线，可更早发现代谢偏移。</p>",
      "<h2>社群观察结论</h2>",
      "<p>90 天圆桌记录显示，餐后两小时回落斜率区分度最清晰。</p>",
    ].join(""),
    plain:
      "季度检测 ApoB 配合两周血糖曲线，可更早发现代谢偏移。\n\n社群观察结论\n\n90 天圆桌记录显示，餐后两小时回落斜率区分度最清晰。",
    suggestionSummary: "在「社群观察结论」后插入图文稿第 4 页（餐后斜率图）",
    suggestionTarget: "社群观察结论",
    suggestionProposed: "图 4（图文稿 P4）：餐后两小时血糖回落斜率对比了敏感组与早期漂移组曲线。",
    materials: [
      {
        id: "mat-deck-01",
        ref: "arc:deck-01",
        pool: "archive",
        kind: "deck",
        title: "90 天血糖与 ApoB 图文稿",
        eventId: "ev-longevity",
        eventTitle: "长寿圆桌交流",
        collectionId: "col-metabolic",
        collectionTitle: "代谢健康",
        usedInActiveDraft: true,
        deckPages: 12,
        excerpt: "餐后两小时回落斜率能直观区分早期代谢漂移人群。",
      },
      {
        id: "mat-audio-01",
        ref: "arc:audio-01",
        pool: "archive",
        kind: "audio",
        title: "圆桌讨论核心录音",
        eventId: "ev-longevity",
        eventTitle: "长寿圆桌交流",
        collectionId: "col-metabolic",
        collectionTitle: "代谢健康",
        inlineQuotes: [
          {
            speaker: "Dr. Lin",
            timeMs: 862000,
            timeLabel: "14:22",
            text: "餐后血糖回落斜率比空腹指标更早预警代谢漂移。",
            marked: true,
          },
        ],
      },
      {
        id: "mat-photo-01",
        ref: "pod:photo-01",
        pool: "private",
        kind: "image",
        title: "圆桌现场分享合照",
        eventId: "ev-longevity",
        eventTitle: "长寿圆桌交流",
        excerpt: "已裁切 16:9 与 4:5 双比例高清现场照片。",
      },
      {
        id: "mat-note-01",
        ref: "arc:note-01",
        pool: "archive",
        kind: "text",
        title: "圆桌共学实验方案",
        eventId: "ev-longevity",
        eventTitle: "长寿圆桌交流",
        excerpt: "连续 14 天标准餐后记录，配合每季度载脂蛋白追踪。",
      },
      {
        id: "mat-video-01",
        ref: "arc:video-01",
        pool: "archive",
        kind: "video",
        title: "圆桌 90 秒精华短片",
        eventId: "ev-longevity",
        eventTitle: "长寿圆桌交流",
        excerpt: "15MB 内短片可直接注入 X / Threads / Bluesky，完整录像预留 v2 流式接口。",
      },
    ],
  };
}
