import type { CityBridgeBundle, CityMaterialItem } from "../contracts/composer.ts";

function xmlEsc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function svgDataUrl(bgA: string, bgB: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bgA}"/>
        <stop offset="100%" stop-color="${bgB}"/>
      </linearGradient>
    </defs>
    <rect width="960" height="640" fill="url(#g)"/>
    <circle cx="760" cy="150" r="190" fill="rgba(255,255,255,0.09)"/>
    <circle cx="210" cy="460" r="240" fill="rgba(255,255,255,0.05)"/>
    <rect x="84" y="110" width="792" height="420" rx="24" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="2"/>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const T_DEC08 = new Date("2026-12-08T14:20:00Z").getTime();
const T_DEC06 = new Date("2026-12-06T15:00:00Z").getTime();
const T_DEC04 = new Date("2026-12-04T16:00:00Z").getTime();
const T_NOV28 = new Date("2026-11-28T19:30:00Z").getTime();

function makePhoto(
  id: string,
  title: string,
  eventId: string,
  eventTitle: string,
  at: number,
  bgA: string,
  bgB: string,
  excerpt: string,
): CityMaterialItem {
  const url = svgDataUrl(bgA, bgB);
  return {
    id,
    ref: `arc:${id}`,
    pool: "archive",
    kind: "image",
    title,
    eventId,
    eventTitle,
    at,
    authorName: "ZuChiangMai Archive",
    excerpt,
    asset: {
      cid: `cid-${id}`,
      name: `${title}.jpg`,
      mime: "image/jpeg",
      size: 2_400_000,
      width: 1920,
      height: 1280,
      origin: "archive",
      fromRef: `arc:${id}`,
      source: { kind: "url", url },
    },
  };
}

function slideSvgDataUrl(page: number, total: number, heading: string, bulletA: string, bulletB: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
    <rect width="1280" height="720" fill="#fbfaf7"/>
    <rect x="44" y="40" width="1192" height="640" rx="22" fill="#ffffff" stroke="#e4dfd4" stroke-width="2"/>
    <rect x="44" y="40" width="1192" height="10" rx="5" fill="#1e5582"/>
    <text x="96" y="122" fill="#1e5582" font-family="-apple-system, sans-serif" font-size="24" font-weight="700">ZuChiangMai Longevity Roundtable · Slide ${page} / ${total}</text>
    <text x="96" y="214" fill="#181e25" font-family="Georgia, serif" font-size="46" font-weight="700">${xmlEsc(heading)}</text>
    <line x1="96" y1="262" x2="1184" y2="262" stroke="#ebe6dc" stroke-width="2"/>
    <circle cx="112" cy="346" r="8" fill="#1e5582"/>
    <text x="140" y="356" fill="#2e3743" font-family="-apple-system, sans-serif" font-size="30">${xmlEsc(bulletA)}</text>
    <circle cx="112" cy="434" r="8" fill="#1e5582"/>
    <text x="140" y="444" fill="#2e3743" font-family="-apple-system, sans-serif" font-size="30">${xmlEsc(bulletB)}</text>
    <rect x="96" y="534" width="1088" height="92" rx="14" fill="#f3efe6"/>
    <text x="128" y="590" fill="#57626f" font-family="-apple-system, sans-serif" font-size="24">90-Day Community Cohort · Continuous Glucose &amp; Quarterly ApoB Panel</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function buildDemoCityBundle(): CityBridgeBundle {
  const slide1Url = slideSvgDataUrl(1, 4, "空腹指标为何滞后 3–5 年", "年度体检空腹血糖正常时，餐后胰岛素负荷往往已开始漂移", "结合两周 CGM 连续曲线可提前捕捉代谢拐点");
  const slide2Url = slideSvgDataUrl(2, 4, "餐后两小时回落斜率对照", "餐后峰值 < 7.8 mmol/L 且 120 分钟回到基线斜率最关键", "进食顺序（纤维与蛋白质先行）显著平抑峰值");
  const slide3Url = slideSvgDataUrl(3, 4, "季度 ApoB 参考阈值", "ApoB 直接反映致动脉粥样硬化颗粒总数，优于单一 LDL-C", "季度复测比单次抽检更能排除短期饮食波动");
  const slide4Url = slideSvgDataUrl(4, 4, "清迈共学组 90 天实测清单", "2 周连续血糖基线 + 季度 ApoB + 睡前 3 小时禁食实验", "低成本可持续方案：每周复盘一次斜率变化");
  const materials: readonly CityMaterialItem[] = [
    makePhoto("p1", "圆桌现场全景", "ev-longevity", "长寿圆桌交流", T_DEC08, "#1b365d", "#3a6e98", "清迈长寿圆桌开场全景，记录参与者围绕连续血糖与 ApoB 展开讨论。"),
    makePhoto("p2", "嘉宾板书曲线", "ev-longevity", "长寿圆桌交流", T_DEC08, "#203d3a", "#3d6d5f", "餐后两小时血糖回落斜率对照板书。"),
    makePhoto("p3", "中场茶歇交流", "ev-longevity", "长寿圆桌交流", T_DEC08, "#542a1f", "#864935", "分组交流 CGM 佩戴体验与饮食顺序实验。"),
    makePhoto("p4", "现场问答互动", "ev-longevity", "长寿圆桌交流", T_DEC08, "#2b2d42", "#50557a", "围绕季度检测周期与干预优先级展开提问。"),
    makePhoto("p5", "Demo Day 开场路演", "ev-demo", "周六 Demo Day", T_DEC06, "#364958", "#55828b", "7 组开源硬件与社区协作小工具现场演示。"),
    makePhoto("p6", "Demo Day 现场合影", "ev-demo", "周六 Demo Day", T_DEC06, "#1f3a52", "#467599", "全部路演团队与社区成员合影。"),
    makePhoto("p7", "读书会数据投影", "ev-reading", "ApoB 与血糖读书会", T_DEC04, "#4a3728", "#7f6148", "90 天共学匿名样本趋势投影。"),
    makePhoto("p8", "开营露台夜谈", "ev-nov", "十一月清迈开营夜谈", T_NOV28, "#243b55", "#141e30", "清迈共居开营首晚露台圆桌。"),
    {
      id: "deck-1",
      ref: "arc:deck-1",
      pool: "archive",
      kind: "deck",
      title: "90 天血糖与 ApoB 核心结论（4 页图文稿）",
      eventId: "ev-longevity",
      eventTitle: "长寿圆桌交流",
      at: T_DEC08,
      authorName: "ZuChiangMai 共学组",
      deckPages: 4,
      excerpt: "整合清迈共学组 90 天连续血糖与季度 ApoB 对照实测，拆解餐后回落斜率与饮食顺序实验。",
      asset: {
        cid: "cid-deck1-s1",
        name: "90天血糖与ApoB-P1.jpg",
        mime: "image/jpeg",
        size: 320_000,
        width: 1280,
        height: 720,
        origin: "archive",
        fromRef: "arc:deck-1",
        source: { kind: "url", url: slide1Url },
      },
    },
    {
      id: "audio-1",
      ref: "arc:audio-1",
      pool: "archive",
      kind: "audio",
      title: "Dr. Lin 主题分享 · 餐后斜率关键金句",
      eventId: "ev-longevity",
      eventTitle: "长寿圆桌交流",
      at: T_DEC08,
      authorName: "ZuTalk 实时转写",
      excerpt: "很多人空腹血糖在正常区间，但餐后两小时回落变慢，这是更早期的信号。",
      inlineQuotes: [
        {
          speaker: "Dr. Lin",
          timeMs: 862000,
          timeLabel: "14:22",
          text: "餐后两小时回落斜率，比年度空腹体检更早预警代谢偏移。",
          marked: true,
        },
      ],
    },
  ];

  return {
    session: {
      cityHost: "zuchiangmai.com",
      cityDid: "did:zu:zuchiangmai",
      viewerDid: "did:zu:alice",
      viewerName: "Alice",
      activeEntityId: "city:zuchiangmai",
      activeEntityKind: "city",
      activeEntityName: "ZuChiangMai",
      autoCredit: true,
      expectedHandles: {
        substack: "zuchiangmai",
        "x-article": "@zuchiangmai",
        x: "@zuchiangmai",
        "x-long": "@zuchiangmai",
        linkedin: "ZuChiangMai",
        "linkedin-article": "ZuChiangMai",
      },
    },
    entities: [
      {
        id: "city:zuchiangmai",
        kind: "city",
        name: "ZuChiangMai",
        expectedHandles: {
          substack: "zuchiangmai",
          "x-article": "@zuchiangmai",
          x: "@zuchiangmai",
          "x-long": "@zuchiangmai",
          linkedin: "ZuChiangMai",
          "linkedin-article": "ZuChiangMai",
        },
      },
      {
        id: "me:alice",
        kind: "me",
        name: "Alice",
        expectedHandles: {
          x: "@alice",
          linkedin: "Alice",
        },
      },
    ],
    events: [
      { id: "ev-longevity", title: "长寿圆桌交流", at: T_DEC08, place: "清迈花园" },
      { id: "ev-demo", title: "周六 Demo Day", at: T_DEC06, place: "主会场" },
      { id: "ev-reading", title: "ApoB 与血糖读书会", at: T_DEC04, place: "共学空间" },
      { id: "ev-nov", title: "十一月清迈开营夜谈", at: T_NOV28, place: "露台" },
    ],
    drafts: [
      {
        id: "arc:deck-1",
        format: "article",
        title: "90 天血糖与 ApoB 核心结论",
        lead: "整合清迈共学组 90 天连续血糖与季度 ApoB 对照实测，拆解餐后回落斜率与饮食顺序实验。",
        plainText:
          "在年度常规体检里，空腹血糖往往在正常区间停留多年，但连续两周佩戴 CGM 后会发现餐后回落速度已经出现明显分化。\n\n共学组对比了不同饮食顺序下的餐后两小时回落斜率：先摄入蔬菜纤维与优质蛋白、最后摄入碳水时，峰值显著变缓且回落更快。\n\n心血管维度上，季度追踪 ApoB 能直接反映颗粒总数，避免单看 LDL-C 漏掉小而密颗粒偏高的人群。\n\n经过 90 天共居实测，最易坚持的三项习惯是：睡前 3 小时停止进食、餐后散步 20 分钟，以及每季度固定复盘一次曲线。",
        eventId: "ev-longevity",
        fromRefs: ["arc:deck-1"],
        mediaCount: 4,
        updatedAt: T_DEC08,
        assetCids: ["cid-deck1-s1", "cid-deck1-s2", "cid-deck1-s3", "cid-deck1-s4"],
        assets: [
          {
            cid: "cid-deck1-s1",
            name: "空腹指标为何滞后.jpg",
            mime: "image/jpeg",
            size: 320_000,
            width: 1280,
            height: 720,
            origin: "archive",
            fromRef: "arc:deck-1",
            source: { kind: "url", url: slide1Url },
          },
          {
            cid: "cid-deck1-s2",
            name: "餐后两小时回落斜率对照.jpg",
            mime: "image/jpeg",
            size: 320_000,
            width: 1280,
            height: 720,
            origin: "archive",
            fromRef: "arc:deck-1",
            source: { kind: "url", url: slide2Url },
          },
          {
            cid: "cid-deck1-s3",
            name: "季度ApoB参考阈值.jpg",
            mime: "image/jpeg",
            size: 320_000,
            width: 1280,
            height: 720,
            origin: "archive",
            fromRef: "arc:deck-1",
            source: { kind: "url", url: slide3Url },
          },
          {
            cid: "cid-deck1-s4",
            name: "清迈共学组90天实测清单.jpg",
            mime: "image/jpeg",
            size: 320_000,
            width: 1280,
            height: 720,
            origin: "archive",
            fromRef: "arc:deck-1",
            source: { kind: "url", url: slide4Url },
          },
        ],
        deckSections: [
          {
            slide: 1,
            t: 0,
            timeMs: 0,
            text: "空腹指标为何滞后 3–5 年：年度体检空腹值看似正常，连续血糖已现餐后分化。",
            paragraphs: [
              "空腹指标为何滞后 3–5 年：年度体检空腹值看似正常，连续血糖已现餐后分化。",
              "当胰岛素早期代偿加倍工作时，清晨空腹值看似稳定，真正的负荷隐藏在餐后 60 至 120 分钟的曲线面积里。",
            ],
            imageCid: "cid-deck1-s1",
            imageMime: "image/jpeg",
          },
          {
            slide: 2,
            t: 135000,
            timeMs: 135000,
            text: "餐后两小时回落斜率对照：共学组对比了不同饮食顺序下的餐后两小时回落斜率，先摄入蔬菜纤维与优质蛋白、最后摄入碳水时，峰值显著变缓且回落更快。",
            paragraphs: [
              "餐后两小时回落斜率对照：共学组对比了不同饮食顺序下的餐后两小时回落斜率，先摄入蔬菜纤维与优质蛋白、最后摄入碳水时，峰值显著变缓且回落更快。",
              "配合餐后 20 分钟轻松步行，超过八成参与者的双峰波动在一周内明显收窄。",
            ],
            imageCid: "cid-deck1-s2",
            imageMime: "image/jpeg",
          },
          {
            slide: 3,
            t: 310000,
            timeMs: 310000,
            text: "季度 ApoB 参考阈值：心血管维度上，季度追踪 ApoB 能直接反映致动脉粥样硬化颗粒总数，避免单看 LDL-C 漏掉小而密颗粒偏高的人群。",
            paragraphs: [
              "季度 ApoB 参考阈值：心血管维度上，季度追踪 ApoB 能直接反映致动脉粥样硬化颗粒总数，避免单看 LDL-C 漏掉小而密颗粒偏高的人群。",
              "按季度同实验室复测，能把睡眠波动与短期饮食噪音滤除，看清长期干预方向。",
            ],
            imageCid: "cid-deck1-s3",
            imageMime: "image/jpeg",
          },
          {
            slide: 4,
            t: 485000,
            timeMs: 485000,
            text: "清迈共学组 90 天实测清单：经过 90 天共居实测，最易坚持的三项习惯是睡前 3 小时停止进食、餐后散步 20 分钟，以及每季度固定复盘一次曲线。",
            paragraphs: [
              "清迈共学组 90 天实测清单：经过 90 天共居实测，最易坚持的三项习惯是睡前 3 小时停止进食、餐后散步 20 分钟，以及每季度固定复盘一次曲线。",
            ],
            imageCid: "cid-deck1-s4",
            imageMime: "image/jpeg",
          },
        ],
      },
    ],
    posted: [
      {
        key: "note-dec-weekly",
        at: T_DEC06,
        title: "ZuChiangMai 十二月共居周记：长寿、AI 与清迈日常",
        excerpt: "汇总本周长寿圆桌核心结论、周六 Demo Day 7 组社区作品展示与共学笔记。",
        eventId: "ev-demo",
        fromRefs: ["arc:p5", "arc:p6", "arc:deck-1"],
        receipts: [
          { platform: "substack", url: "https://zuchiangmai.substack.com/p/dec-week1" },
          { platform: "x-article", url: "https://x.com/zuchiangmai/status/1866000001" },
          { platform: "linkedin", url: "https://www.linkedin.com/posts/zuchiangmai_week1" },
        ],
      },
      {
        key: "note-reading",
        at: T_DEC04,
        title: "ApoB 与连续血糖读书会现场精选",
        excerpt: "记录 90 天样本趋势与低成本饮食顺序实验。",
        eventId: "ev-reading",
        fromRefs: ["arc:p7", "arc:audio-1"],
        receipts: [
          { platform: "x", url: "https://x.com/zuchiangmai/status/1865000002" },
        ],
      },
    ],
    materials,
  };
}
