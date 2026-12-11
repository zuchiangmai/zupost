import type {
  ChannelId,
  CityDraftSummary,
  CityMaterialItem,
  CityPostedNote,
} from "../contracts/composer.ts";
import type { ActiveDeliveryRun } from "../contracts/messages.ts";

export interface PlatformFormatOption {
  readonly channel: ChannelId;
  readonly isLongForm: boolean;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly compatZh?: string;
  readonly compatEn?: string;
}

export interface PlatformFamily {
  readonly id: string;
  readonly name: string;
  readonly group: "primary" | "social";
  readonly defaultChannel: ChannelId;
  readonly formats: readonly PlatformFormatOption[];
}

export const PLATFORM_FAMILIES: readonly PlatformFamily[] = [
  {
    id: "substack",
    name: "Substack",
    group: "primary",
    defaultChannel: "substack",
    formats: [
      {
        channel: "substack",
        isLongForm: true,
        labelZh: "完整长文",
        labelEn: "Full Post",
        compatZh: "Substack 完整保留封面、标题、副标题、引用块与高清插图；发布后自动抓回原文链。",
        compatEn: "Preserves cover, title, subtitle, quotes, and full-res images; auto-relays canonical link after publishing.",
      },
      {
        channel: "substack-note",
        isLongForm: false,
        labelZh: "Note 短动态",
        labelEn: "Substack Note",
      },
    ],
  },
  {
    id: "x",
    name: "X",
    group: "social",
    defaultChannel: "x-article",
    formats: [
      {
        channel: "x-article",
        isLongForm: true,
        labelZh: "X 长文章",
        labelEn: "X Article",
        compatZh: "注入 x.com/compose/articles 草稿：封面、标题、小标题、引用与最多 25 张插图原生导入（需 Premium）。",
        compatEn: "Fills x.com/compose/articles draft: cover, headings, blockquotes, and up to 25 inline images (Premium required).",
      },
      {
        channel: "x",
        isLongForm: false,
        labelZh: "连帖",
        labelEn: "Thread",
      },
      {
        channel: "x-long",
        isLongForm: false,
        labelZh: "单条长推",
        labelEn: "Long Post",
      },
    ],
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    group: "social",
    defaultChannel: "linkedin",
    formats: [
      {
        channel: "linkedin",
        isLongForm: false,
        labelZh: "动态摘要",
        labelEn: "Feed Post",
      },
      {
        channel: "linkedin-article",
        isLongForm: true,
        labelZh: "LinkedIn 长文",
        labelEn: "LinkedIn Article",
        compatZh: "注入 LinkedIn Article 长文编辑器，保留封面、小标题、引用块与行内配图。",
        compatEn: "Fills LinkedIn Article editor with cover, headings, quotes, and inline photos.",
      },
    ],
  },
  {
    id: "bsky",
    name: "Bluesky",
    group: "social",
    defaultChannel: "bsky",
    formats: [
      {
        channel: "bsky",
        isLongForm: false,
        labelZh: "短帖",
        labelEn: "Short Post",
      },
    ],
  },
  {
    id: "threads",
    name: "Threads",
    group: "social",
    defaultChannel: "threads",
    formats: [
      {
        channel: "threads",
        isLongForm: false,
        labelZh: "短帖与串推",
        labelEn: "Post & Thread",
      },
    ],
  },
  {
    id: "instagram",
    name: "Instagram",
    group: "social",
    defaultChannel: "instagram",
    formats: [
      {
        channel: "instagram",
        isLongForm: false,
        labelZh: "4:5 图集",
        labelEn: "4:5 Carousel",
      },
    ],
  },
  {
    id: "reddit",
    name: "Reddit",
    group: "social",
    defaultChannel: "reddit",
    formats: [
      {
        channel: "reddit",
        isLongForm: false,
        labelZh: "讨论帖",
        labelEn: "Subreddit Post",
      },
    ],
  },
  {
    id: "medium",
    name: "Medium",
    group: "social",
    defaultChannel: "medium",
    formats: [
      {
        channel: "medium",
        isLongForm: true,
        labelZh: "完整长文",
        labelEn: "Medium Story",
        compatZh: "注入 Medium 编辑器，完整保留标题、副标题、小标题、引用块与章节插图。",
        compatEn: "Fills Medium story editor with title, headings, blockquotes, and inline images.",
      },
    ],
  },
];

export const ALL_PROBE_CHANNELS: readonly ChannelId[] = PLATFORM_FAMILIES.flatMap((f) =>
  f.formats.map((fmt) => fmt.channel),
);

const MEDIA_EXT_PATTERN =
  /\.(?:jpe?g|png|webp|heic|heif|avif|tiff?|bmp|raw|cr2|cr3|nef|arw|dng|gif|mp4|mov|m4v|webm|m4a|mp3|wav|ogg|aac|pdf)$/i;

const MACHINE_FILENAME_PATTERNS: readonly RegExp[] = [
  /^(?:media|image|photo|picture|untitled|cover|slide|file|upload|attachment|blob)$/i,
  /^_?(?:DSC|IMG|PXL|MVIMG|VID|DCIM|DJI|GOPR|GP|GH|MVI|SAM|PANA|DSCF|DSCN|IMG_E|L|R00)[-_ ]?\d[\w-]*$/i,
  /^\d{4}[-_]?\d{2}[-_]?\d{2}(?:[T _-]+\d{2}[-_.]?\d{2}(?:[-_.]?\d{2,6})?)?(?:[-_ ]+[A-Za-z]{0,6}[-_]?\d[\w-]*)?$/i,
  /^(?:IMG|VID|PXL|MVIMG|Screenshot|CleanShot|Screen Shot|WechatIMG|mmexport)[-_ ]?\d[\w .:-]*$/i,
  /^(?:bafy|bafk|Qm)[A-Za-z0-9]{20,}$/,
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,
  /^[0-9a-f]{16,}$/i,
  /^\d{4,}(?:[-_]\d+)*$/,
];

export function isMachineMaterialName(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  const noExt = trimmed.replace(MEDIA_EXT_PATTERN, "").trim();
  if (!noExt) return true;
  return MACHINE_FILENAME_PATTERNS.some((re) => re.test(noExt));
}

export function cleanMaterialTitle(raw: string, fallback = "Untitled"): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const noExt = trimmed.replace(MEDIA_EXT_PATTERN, "").trim();
  if (!noExt || isMachineMaterialName(noExt)) return fallback;
  return noExt;
}

export interface MaterialPublishedRecord {
  readonly key: string;
  readonly title: string;
  readonly at: number;
  readonly channels: readonly { readonly platform: ChannelId; readonly url: string }[];
}

export interface MaterialDraftRecord {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: number;
}

export interface MaterialUsageSummary {
  readonly status: "unused" | "draft" | "published";
  readonly publishedPosts: readonly MaterialPublishedRecord[];
  readonly draftPosts: readonly MaterialDraftRecord[];
  readonly channelCount: number;
}

export interface UsageSourceDraft {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: number;
  readonly fromRefs: readonly string[];
}

export function buildMaterialUsageIndex(input: {
  readonly cityDrafts: readonly CityDraftSummary[];
  readonly localDrafts: readonly UsageSourceDraft[];
  readonly posted: readonly CityPostedNote[];
  readonly activeRun?: ActiveDeliveryRun | null;
}): ReadonlyMap<string, MaterialUsageSummary> {
  const pubMap = new Map<string, MaterialPublishedRecord[]>();
  const draftMap = new Map<string, MaterialDraftRecord[]>();

  const addPub = (ref: string, rec: MaterialPublishedRecord): void => {
    const list = pubMap.get(ref) ?? [];
    if (!list.some((item) => item.key === rec.key)) {
      list.push(rec);
      pubMap.set(ref, list);
    }
  };

  const addDraft = (ref: string, rec: MaterialDraftRecord): void => {
    const list = draftMap.get(ref) ?? [];
    if (!list.some((item) => item.id === rec.id)) {
      list.push(rec);
      draftMap.set(ref, list);
    }
  };

  for (const post of input.posted) {
    const refs = post.fromRefs ?? [];
    const rec: MaterialPublishedRecord = {
      key: post.key,
      title: post.title,
      at: post.at,
      channels: post.receipts.map((r) => ({ platform: r.platform, url: r.url })),
    };
    for (const ref of refs) {
      addPub(ref, rec);
    }
  }

  if (input.activeRun && input.activeRun.receiptCount > 0) {
    const publishedEntries = Object.entries(input.activeRun.states)
      .filter((entry): entry is [string, { readonly state: "published"; readonly publishedUrl: string; readonly noteKey?: string }] =>
        entry[1]?.state === "published",
      )
      .map(([platform, st]) => ({ platform, url: st.publishedUrl }));
    if (publishedEntries.length > 0) {
      const workTitle =
        input.activeRun.job.work.kind === "article"
          ? input.activeRun.job.work.title
          : input.activeRun.job.work.title ?? "Published Post";
      const rec: MaterialPublishedRecord = {
        key: input.activeRun.noteKey ?? input.activeRun.job.draftId,
        title: workTitle,
        at: input.activeRun.startedAt,
        channels: publishedEntries,
      };
      for (const ref of input.activeRun.job.sourceRefs ?? []) {
        addPub(ref, rec);
      }
    }
  }

  for (const draft of input.cityDrafts) {
    const rec: MaterialDraftRecord = { id: draft.id, title: draft.title, updatedAt: draft.updatedAt };
    for (const ref of draft.fromRefs ?? []) {
      addDraft(ref, rec);
    }
  }

  for (const draft of input.localDrafts) {
    const rec: MaterialDraftRecord = { id: draft.id, title: draft.title, updatedAt: draft.updatedAt };
    for (const ref of draft.fromRefs) {
      addDraft(ref, rec);
    }
  }

  const allKeys = new Set<string>([...pubMap.keys(), ...draftMap.keys()]);
  const result = new Map<string, MaterialUsageSummary>();
  for (const key of allKeys) {
    const publishedPosts = pubMap.get(key) ?? [];
    const draftPosts = draftMap.get(key) ?? [];
    const channelSet = new Set<string>();
    for (const post of publishedPosts) {
      for (const ch of post.channels) {
        channelSet.add(ch.platform);
      }
    }
    const status = publishedPosts.length > 0 ? "published" : draftPosts.length > 0 ? "draft" : "unused";
    result.set(key, {
      status,
      publishedPosts,
      draftPosts,
      channelCount: channelSet.size,
    });
  }
  return result;
}

export function lookupMaterialUsage(
  index: ReadonlyMap<string, MaterialUsageSummary>,
  item: CityMaterialItem,
): MaterialUsageSummary {
  const byRef = index.get(item.ref);
  if (byRef) return byRef;
  const byId = index.get(item.id);
  if (byId) return byId;
  if (item.asset?.cid) {
    const byCid = index.get(item.asset.cid);
    if (byCid) return byCid;
  }
  return {
    status: item.usedInActiveDraft ? "draft" : "unused",
    publishedPosts: [],
    draftPosts: [],
    channelCount: 0,
  };
}
