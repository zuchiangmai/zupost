import type { CityBridgeBundle, CityMaterialItem } from "../contracts/composer.ts";

function xmlEsc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

type PhotoSceneKind =
  | "roundtable"
  | "whiteboard"
  | "tea"
  | "qa"
  | "demostage"
  | "group"
  | "projection"
  | "rooftop";

function sceneSvgDataUrl(scene: PhotoSceneKind): string {
  let art = "";
  if (scene === "roundtable") {
    art = `
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#e8f1eb"/><stop offset="100%" stop-color="#c9dfd1"/></linearGradient>
      </defs>
      <rect width="960" height="640" fill="url(#sky)"/>
      <circle cx="810" cy="110" r="68" fill="#f7d88b" opacity="0.85"/>
      <path d="M0 390 Q240 330 480 375 T960 355 L960 640 L0 640 Z" fill="#6b967b"/>
      <path d="M0 445 Q300 415 960 435 L960 640 L0 640 Z" fill="#49725a"/>
      <ellipse cx="480" cy="495" rx="280" ry="74" fill="#c79563" stroke="#9e6d3f" stroke-width="6"/>
      <circle cx="310" cy="415" r="32" fill="#2c4a63"/><rect x="278" y="450" width="64" height="58" rx="18" fill="#3a6687"/>
      <circle cx="480" cy="392" r="34" fill="#8b4b32"/><rect x="446" y="429" width="68" height="60" rx="18" fill="#b46344"/>
      <circle cx="650" cy="415" r="32" fill="#2d5a4c"/><rect x="618" y="450" width="64" height="58" rx="18" fill="#3f7c69"/>
      <rect x="425" y="472" width="110" height="32" rx="6" fill="#fbfaf7"/>
    `;
  } else if (scene === "whiteboard") {
    art = `
      <rect width="960" height="640" fill="#efeae0"/>
      <rect x="86" y="68" width="788" height="464" rx="18" fill="#ffffff" stroke="#cfc7b8" stroke-width="8"/>
      <line x1="150" y1="450" x2="790" y2="450" stroke="#9aa5b1" stroke-width="4"/>
      <line x1="150" y1="140" x2="150" y2="450" stroke="#9aa5b1" stroke-width="4"/>
      <path d="M155 415 C240 410, 275 180, 355 185 C435 190, 490 365, 595 390 C680 410, 730 412, 785 415" fill="none" stroke="#c8643c" stroke-width="8" stroke-dasharray="14 10"/>
      <path d="M155 420 C245 415, 290 295, 375 300 C460 305, 520 398, 635 412 C705 420, 745 420, 785 420" fill="none" stroke="#225c8c" stroke-width="10"/>
      <circle cx="375" cy="300" r="11" fill="#225c8c"/>
      <circle cx="355" cy="185" r="11" fill="#c8643c"/>
      <rect x="560" y="135" width="210" height="86" rx="12" fill="#f3f6f9" stroke="#d5e1ec" stroke-width="2"/>
      <line x1="582" y1="166" x2="632" y2="166" stroke="#225c8c" stroke-width="8"/>
      <line x1="582" y1="196" x2="632" y2="196" stroke="#c8643c" stroke-width="6" stroke-dasharray="8 6"/>
    `;
  } else if (scene === "tea") {
    art = `
      <defs>
        <linearGradient id="warm" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f5e6d3"/><stop offset="100%" stop-color="#dfb995"/></linearGradient>
      </defs>
      <rect width="960" height="640" fill="url(#warm)"/>
      <circle cx="190" cy="140" r="110" fill="#7aa384" opacity="0.45"/>
      <circle cx="820" cy="170" r="130" fill="#6b9475" opacity="0.4"/>
      <rect x="110" y="370" width="740" height="210" rx="28" fill="#a87449"/>
      <ellipse cx="330" cy="435" rx="68" ry="38" fill="#fbfaf7"/><ellipse cx="330" cy="435" rx="50" ry="26" fill="#7c9a6d"/>
      <ellipse cx="520" cy="455" rx="58" ry="32" fill="#fbfaf7"/><ellipse cx="520" cy="455" rx="42" ry="21" fill="#b87339"/>
      <rect x="645" y="395" width="115" height="90" rx="16" fill="#375a6c"/>
    `;
  } else if (scene === "qa") {
    art = `
      <defs>
        <linearGradient id="hall" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#283c52"/><stop offset="100%" stop-color="#1a2736"/></linearGradient>
      </defs>
      <rect width="960" height="640" fill="url(#hall)"/>
      <circle cx="290" cy="150" r="95" fill="#f3cf8a" opacity="0.22"/>
      <circle cx="680" cy="140" r="110" fill="#7db3d8" opacity="0.2"/>
      <rect x="130" y="130" width="420" height="250" rx="16" fill="#f7f5ef"/>
      <rect x="166" y="176" width="220" height="20" rx="6" fill="#225c8c"/>
      <rect x="166" y="216" width="320" height="14" rx="5" fill="#99a6b3"/>
      <rect x="166" y="246" width="280" height="14" rx="5" fill="#99a6b3"/>
      <rect x="166" y="292" width="160" height="52" rx="10" fill="#e1ecf5"/>
      <circle cx="690" cy="330" r="44" fill="#d9a27e"/>
      <rect x="634" y="382" width="112" height="140" rx="26" fill="#3e729a"/>
      <circle cx="230" cy="520" r="38" fill="#334b63"/><circle cx="380" cy="530" r="40" fill="#39536d"/><circle cx="530" cy="522" r="38" fill="#334b63"/>
    `;
  } else if (scene === "demostage") {
    art = `
      <defs>
        <linearGradient id="st" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#dce7f0"/><stop offset="100%" stop-color="#b9cfe0"/></linearGradient>
      </defs>
      <rect width="960" height="640" fill="url(#st)"/>
      <rect x="140" y="76" width="680" height="368" rx="20" fill="#182430" stroke="#364c61" stroke-width="8"/>
      <rect x="190" y="124" width="260" height="180" rx="12" fill="#274968"/>
      <circle cx="320" cy="214" r="54" fill="#5da9dd"/>
      <rect x="486" y="124" width="280" height="32" rx="8" fill="#eef4f8"/>
      <rect x="486" y="178" width="230" height="18" rx="6" fill="#7f96ab"/>
      <rect x="486" y="212" width="250" height="18" rx="6" fill="#7f96ab"/>
      <rect x="486" y="268" width="144" height="44" rx="22" fill="#469b68"/>
      <rect x="80" y="486" width="800" height="154" rx="18" fill="#556d82"/>
    `;
  } else if (scene === "group") {
    art = `
      <defs>
        <linearGradient id="park" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#d7ecdf"/><stop offset="100%" stop-color="#9ec4ab"/></linearGradient>
      </defs>
      <rect width="960" height="640" fill="url(#park)"/>
      <circle cx="170" cy="170" r="130" fill="#5f9171"/><circle cx="790" cy="160" r="145" fill="#528264"/>
      <rect x="0" y="440" width="960" height="200" fill="#6b9679"/>
      <circle cx="240" cy="340" r="36" fill="#e0ac86"/><rect x="198" y="382" width="84" height="130" rx="22" fill="#2c5f8a"/>
      <circle cx="360" cy="325" r="38" fill="#d39b74"/><rect x="316" y="370" width="88" height="142" rx="22" fill="#c26341"/>
      <circle cx="485" cy="316" r="40" fill="#e5b38f"/><rect x="439" y="362" width="92" height="150" rx="24" fill="#2b6b58"/>
      <circle cx="610" cy="328" r="38" fill="#cfa07d"/><rect x="566" y="372" width="88" height="140" rx="22" fill="#4c5c8a"/>
      <circle cx="730" cy="342" r="36" fill="#dfb08c"/><rect x="688" y="384" width="84" height="128" rx="22" fill="#8b6343"/>
    `;
  } else if (scene === "projection") {
    art = `
      <rect width="960" height="640" fill="#f2ece1"/>
      <rect x="110" y="78" width="740" height="440" rx="16" fill="#1e2933"/>
      <rect x="170" y="330" width="84" height="130" rx="8" fill="#4f8fc0"/>
      <rect x="292" y="260" width="84" height="200" rx="8" fill="#5aa897"/>
      <rect x="414" y="210" width="84" height="250" rx="8" fill="#e29d52"/>
      <rect x="536" y="164" width="84" height="296" rx="8" fill="#53a66f"/>
      <rect x="658" y="138" width="84" height="322" rx="8" fill="#77b6ea"/>
      <line x1="150" y1="462" x2="774" y2="462" stroke="#536677" stroke-width="4"/>
    `;
  } else {
    art = `
      <defs>
        <linearGradient id="night" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#19283d"/><stop offset="100%" stop-color="#2e4968"/></linearGradient>
      </defs>
      <rect width="960" height="640" fill="url(#night)"/>
      <circle cx="770" cy="118" r="46" fill="#fbe39e"/>
      <circle cx="210" cy="160" r="16" fill="#f7c873"/><circle cx="370" cy="182" r="16" fill="#f7c873"/><circle cx="530" cy="174" r="16" fill="#f7c873"/><circle cx="680" cy="192" r="16" fill="#f7c873"/>
      <path d="M130 130 Q450 220 820 155" fill="none" stroke="#877355" stroke-width="3"/>
      <path d="M0 410 L210 330 L430 390 L690 305 L960 385 L960 640 L0 640 Z" fill="#131f2e"/>
      <rect x="80" y="470" width="800" height="170" rx="14" fill="#23364a"/>
    `;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">${art}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const T_DEC08 = new Date("2026-12-08T14:20:00Z").getTime();
const T_DEC08_MORNING = new Date("2026-12-08T10:15:00Z").getTime();
const T_DEC06 = new Date("2026-12-06T15:00:00Z").getTime();
const T_DEC04 = new Date("2026-12-04T16:00:00Z").getTime();
const T_NOV28 = new Date("2026-11-28T19:30:00Z").getTime();

function makePhoto(
  id: string,
  title: string,
  eventId: string,
  eventTitle: string,
  at: number,
  scene: PhotoSceneKind,
  excerpt: string,
): CityMaterialItem {
  const url = sceneSvgDataUrl(scene);
  return {
    id,
    ref: `arc:${id}`,
    pool: "archive",
    kind: "image",
    title,
    eventId,
    eventTitle,
    at,
    authorName: "ZuChiangMai",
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
    makePhoto("p1", "圆桌现场全景", "ev-longevity", "长寿圆桌交流", T_DEC08, "roundtable", "清迈长寿圆桌开场全景，记录参与者围绕连续血糖与 ApoB 展开讨论。"),
    makePhoto("p2", "嘉宾板书曲线", "ev-longevity", "长寿圆桌交流", T_DEC08, "whiteboard", "餐后两小时血糖回落斜率对照板书。"),
    {
      id: "deck-1",
      ref: "arc:deck-1",
      pool: "archive",
      kind: "deck",
      workKind: "replay",
      creator: [{ name: "Dr. Lin", role: "Speaker" }],
      title: "90 天血糖与 ApoB 圆桌现场回放",
      eventId: "ev-longevity",
      eventTitle: "长寿圆桌交流",
      at: T_DEC08,
      authorName: "Dr. Lin",
      deckPages: 4,
      excerpt: "现场投影 4 页课件与圆桌原声记录，包含餐后两小时回落斜率与季度 ApoB 对照图表。",
      inlineQuotes: [
        {
          speaker: "Dr. Lin",
          timeMs: 135000,
          timeLabel: "02:15",
          text: "餐后两小时回落斜率，比年度空腹体检更早预警代谢偏移。",
          marked: true,
        },
        {
          speaker: "Dr. Lin",
          timeMs: 310000,
          timeLabel: "05:10",
          text: "季度追踪 ApoB 直接反映致动脉粥样硬化颗粒总数，避免单看 LDL-C 漏掉高风险人群。",
          marked: true,
        },
      ],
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
      docAsset: {
        cid: "cid-deck1-replay-pdf",
        name: "90天血糖与ApoB-回放课件.pdf",
        mime: "application/pdf",
        size: 1_280_000,
        origin: "archive",
        fromRef: "arc:deck-1",
        source: { kind: "url", url: "https://zuchiangmai.com/.well-known/pol-social/media/cid-deck1-replay-pdf.pdf" },
      },
    },
    {
      id: "recap-1",
      ref: "arc:recap-1",
      pool: "archive",
      kind: "text",
      workKind: "recap",
      creator: [
        { name: "Dr. Lin", role: "Speaker" },
        { name: "Alice", role: "Editor" },
      ],
      title: "90 天血糖与 ApoB 核心结论",
      eventId: "ev-longevity",
      eventTitle: "长寿圆桌交流",
      at: T_DEC08,
      authorName: "Alice",
      deckPages: 4,
      excerpt: "整合清迈共学组 90 天连续血糖与季度 ApoB 对照实测，拆解餐后回落斜率与饮食顺序实验。",
      docAsset: {
        cid: "cid-deck1-recap-pdf",
        name: "90天血糖与ApoB-回顾稿课件.pdf",
        mime: "application/pdf",
        size: 1_280_000,
        origin: "archive",
        fromRef: "arc:recap-1",
        source: { kind: "url", url: "https://zuchiangmai.com/.well-known/pol-social/media/cid-deck1-recap-pdf.pdf" },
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
      at: T_DEC08_MORNING,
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
    makePhoto("p3", "中场茶歇交流", "ev-longevity", "长寿圆桌交流", T_DEC08_MORNING, "tea", "分组交流 CGM 佩戴体验与饮食顺序实验。"),
    makePhoto("p4", "现场问答互动", "ev-longevity", "长寿圆桌交流", T_DEC08_MORNING, "qa", "围绕季度检测周期与干预优先级展开提问。"),
    {
      id: "note-1",
      ref: "arc:note-1",
      pool: "archive",
      kind: "text",
      workKind: "text",
      title: "长寿圆桌共学行动清单",
      eventId: "ev-longevity",
      eventTitle: "长寿圆桌交流",
      at: T_DEC08_MORNING,
      authorName: "ZuChiangMai 共学组",
      excerpt: "每周固定复盘一次 CGM 曲线与进食顺序实验结果，季度统一复测 ApoB。",
    },
    makePhoto("p5", "Demo Day 开场路演", "ev-demo", "周六 Demo Day", T_DEC06, "demostage", "7 组开源硬件与社区协作小工具现场演示。"),
    makePhoto("p6", "Demo Day 现场合影", "ev-demo", "周六 Demo Day", T_DEC06, "group", "全部路演团队与社区成员合影。"),
    makePhoto("p7", "读书会数据投影", "ev-reading", "ApoB 与血糖读书会", T_DEC04, "projection", "90 天共学匿名样本趋势投影。"),
    {
      id: "article-1",
      ref: "arc:article-1",
      pool: "archive",
      kind: "text",
      workKind: "article",
      creator: [{ name: "Alice", role: "Author" }],
      title: "季度生物标志物基线：为何单次抽检容易误判",
      eventId: "ev-reading",
      eventTitle: "ApoB 与血糖读书会",
      at: T_DEC04,
      authorName: "Alice",
      excerpt: "以同一实验室季度曲线替代单点数值焦虑，结合两周饮食顺序对照找出可持续干预项。",
    },
    makePhoto("p8", "开营露台夜谈", "ev-nov", "十一月清迈开营夜谈", T_NOV28, "rooftop", "清迈共居开营首晚露台圆桌。"),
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
      aiAvailable: true,
      expectedHandles: {
        substack: "zuchiangmai",
        "x-article": "@zuchiangmai",
        x: "@zuchiangmai",
        "x-long": "@zuchiangmai",
        linkedin: "ZuChiangMai",
        "linkedin-article": "ZuChiangMai",
        bsky: "zuchiangmai.bsky.social",
        farcaster: "zuchiangmai",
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
          bsky: "zuchiangmai.bsky.social",
        },
      },
      {
        id: "entity:longevity",
        kind: "city",
        name: "Longevity",
        expectedHandles: {
          "x-article": "@Zuzalulongevity",
          x: "@Zuzalulongevity",
          "x-long": "@Zuzalulongevity",
          substack: "zulongevity",
        },
      },
      {
        id: "me:alex",
        kind: "me",
        name: "Alex",
        expectedHandles: {
          x: "@alex_zcm",
          linkedin: "Alex",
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
        id: "event-story",
        edition: "story",
        workKind: "recap",
        creator: [
          { name: "Alice", role: "Speaker" },
          { name: "Bob", role: "Editor" },
        ],
        pairedDraftId: "event-manuscript",
        origin: "draft",
        owner: "city",
        entityId: "city:zuchiangmai",
        format: "article",
        title: "Demo Day 的七个现场实验",
        lead: "从离线字幕到局域网文件分享，七组居民用现场演示检验自己的想法。",
        plainText: "断网之后，工具还能做什么？\\n\\n第一组把设备切到飞行模式，字幕仍然跟得上台上的发言。\\n\\n把网络关掉，再试一次。",
        eventId: "ev-demo",
        fromRefs: ["arc:p5", "arc:p6"],
        assetCids: ["cid-p5", "cid-p6"],
        assets: materials.flatMap((m) => m.eventId === "ev-demo" && m.asset ? [m.asset] : []),
        articleBlocks: [
          { kind: "heading", level: 2, text: "断网之后，工具还能做什么？" },
          { kind: "paragraph", text: "第一组把设备切到飞行模式，字幕仍然跟得上台上的发言。", marks: [[13, 25, "bold"]] },
          { kind: "image", assetCids: ["cid-p5"], caption: "开场演示", width: "wide" },
          { kind: "quote", text: "把网络关掉，再试一次。", cite: "演示者", timeLabel: "02:16" },
          { kind: "image", assetCids: ["cid-p6"], caption: "七组参与者", width: "column" },
        ],
        mediaCount: 2,
        updatedAt: T_DEC06,
      },
      {
        id: "event-manuscript",
        edition: "manuscript",
        workKind: "recap",
        creator: [
          { name: "Alice", role: "Speaker" },
          { name: "Bob", role: "Editor" },
        ],
        pairedDraftId: "event-story",
        origin: "draft",
        owner: "city",
        entityId: "city:zuchiangmai",
        format: "article",
        title: "七组原型如何在离线环境下工作",
        lead: "Demo Day 演讲整理，按演示顺序记录方法与限制。",
        plainText: "演示一：离线字幕\\n\\n演示者关闭网络并重复输入，让观众比较两次输出。\\n\\n现场测试证明字幕可以继续显示，准确率仍须单独评估。",
        articleBlocks: [
          { kind: "heading", level: 2, text: "演示一：离线字幕" },
          { kind: "paragraph", text: "演示者关闭网络并重复输入，让观众比较两次输出。", timeLabel: "02:16" },
          { kind: "paragraph", text: "现场测试证明字幕可以继续显示，准确率仍须单独评估。" },
        ],
        eventId: "ev-demo",
        fromRefs: ["arc:p5"],
        mediaCount: 0,
        updatedAt: T_DEC06,
      },
      {
        id: "draft-longevity-essay",
        origin: "draft",
        owner: "city",
        entityId: "city:zuchiangmai",
        format: "article",
        workKind: "article",
        creator: [{ name: "Alice", role: "Author" }],
        title: "清迈长寿圆桌复盘：连续血糖斜率与季度 ApoB 实测",
        lead: "汇总 90 天社区共学样本：为什么餐后两小时回落斜率比单次空腹血糖更能提前发现代谢漂移。",
        plainText:
          "在年度常规体检里，空腹血糖往往在正常区间停留多年，但连续两周佩戴 CGM 后会发现餐后回落速度已经出现明显分化。\n\n共学组对比了不同饮食顺序下的餐后两小时回落斜率：先摄入蔬菜纤维与优质蛋白、最后摄入碳水时，峰值显著变缓且回落更快。\n\n心血管维度上，季度追踪 ApoB 能直接反映颗粒总数，避免单看 LDL-C 漏掉小而密颗粒偏高的人群。",
        eventId: "ev-longevity",
        fromRefs: ["arc:p1", "arc:p2", "arc:audio-1"],
        mediaCount: 2,
        updatedAt: T_DEC08,
      },
      {
        id: "draft-demoday-thread",
        origin: "draft",
        owner: "city",
        entityId: "city:zuchiangmai",
        format: "short",
        title: "",
        lead: "",
        plainText:
          "周六清迈主会场 Demo Day 刚结束，7 组居民把过去两周共居做出的开源硬件与本地优先小工具搬上了台。\n\n印象最深的三组：离线多语种字幕盒、个人季度血检趋势对比器，以及零服务器局域网文件投递。",
        eventId: "ev-demo",
        fromRefs: ["arc:p5", "arc:p6"],
        mediaCount: 2,
        updatedAt: T_DEC06,
      },
      {
        id: "deck-1-recap",
        origin: "archive-deck",
        format: "article",
        workKind: "recap",
        creator: [
          { name: "Dr. Lin", role: "Speaker" },
          { name: "Alice", role: "Editor" },
        ],
        title: "90 天血糖与 ApoB 核心结论",
        lead: "整合清迈共学组 90 天连续血糖与季度 ApoB 对照实测，拆解餐后回落斜率与饮食顺序实验。",
        plainText:
          "在年度常规体检里，空腹血糖往往在正常区间停留多年，但连续两周佩戴 CGM 后会发现餐后回落速度已经出现明显分化。\n\n共学组对比了不同饮食顺序下的餐后两小时回落斜率：先摄入蔬菜纤维与优质蛋白、最后摄入碳水时，峰值显著变缓且回落更快。\n\n心血管维度上，季度追踪 ApoB 能直接反映颗粒总数，避免单看 LDL-C 漏掉小而密颗粒偏高的人群。\n\n经过 90 天共居实测，最易坚持的三项习惯是：睡前 3 小时停止进食、餐后散步 20 分钟，以及每季度固定复盘一次曲线。",
        eventId: "ev-longevity",
        fromRefs: ["arc:recap-1"],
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
            fromRef: "arc:recap-1",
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
            fromRef: "arc:recap-1",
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
            fromRef: "arc:recap-1",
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
            fromRef: "arc:recap-1",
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
        articleLangs: ["zh-Hans", "en"],
        deckArticles: {
          "zh-Hans": [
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
              text: "餐后两小时回落斜率对照：先摄入蔬菜纤维与优质蛋白、最后摄入碳水时，峰值显著变缓且回落更快。",
              paragraphs: [
                "餐后两小时回落斜率对照：先摄入蔬菜纤维与优质蛋白、最后摄入碳水时，峰值显著变缓且回落更快。",
                "配合餐后 20 分钟轻松步行，超过八成参与者的双峰波动在一周内明显收窄。",
              ],
              imageCid: "cid-deck1-s2",
              imageMime: "image/jpeg",
            },
            {
              slide: 3,
              t: 310000,
              timeMs: 310000,
              text: "季度 ApoB 参考阈值：季度追踪 ApoB 能直接反映致动脉粥样硬化颗粒总数，避免单看 LDL-C 漏掉小而密颗粒偏高的人群。",
              paragraphs: [
                "季度 ApoB 参考阈值：季度追踪 ApoB 能直接反映致动脉粥样硬化颗粒总数，避免单看 LDL-C 漏掉小而密颗粒偏高的人群。",
              ],
              imageCid: "cid-deck1-s3",
              imageMime: "image/jpeg",
            },
            {
              slide: 4,
              t: 485000,
              timeMs: 485000,
              text: "清迈共学组 90 天实测清单：睡前 3 小时停止进食、餐后散步 20 分钟，以及每季度固定复盘一次曲线。",
              paragraphs: [
                "清迈共学组 90 天实测清单：睡前 3 小时停止进食、餐后散步 20 分钟，以及每季度固定复盘一次曲线。",
              ],
              imageCid: "cid-deck1-s4",
              imageMime: "image/jpeg",
            },
          ],
          en: [
            {
              slide: 1,
              t: 0,
              timeMs: 0,
              text: "Why Fasting Glucose Lags 3–5 Years: Annual fasting tests stay flat while post-meal CGM curves already diverge.",
              paragraphs: [
                "Why Fasting Glucose Lags 3–5 Years: Annual fasting tests stay flat while post-meal CGM curves already diverge.",
                "Early insulin compensation keeps morning fasting readings calm while real metabolic load hides in the 60–120 minute post-meal slope.",
              ],
              imageCid: "cid-deck1-s1",
              imageMime: "image/jpeg",
            },
            {
              slide: 2,
              t: 135000,
              timeMs: 135000,
              text: "Two-Hour Recovery Slope Comparison: Eating fiber and protein before starch flattens peaks and speeds recovery.",
              paragraphs: [
                "Two-Hour Recovery Slope Comparison: Eating fiber and protein before starch flattens peaks and speeds recovery.",
              ],
              imageCid: "cid-deck1-s2",
              imageMime: "image/jpeg",
            },
            {
              slide: 3,
              t: 310000,
              timeMs: 310000,
              text: "Quarterly ApoB Thresholds: Tracking ApoB directly counts atherogenic particles beyond single LDL-C snapshots.",
              paragraphs: [
                "Quarterly ApoB Thresholds: Tracking ApoB directly counts atherogenic particles beyond single LDL-C snapshots.",
              ],
              imageCid: "cid-deck1-s3",
              imageMime: "image/jpeg",
            },
            {
              slide: 4,
              t: 485000,
              timeMs: 485000,
              text: "90-Day Cohort Checklist: Stop eating 3 hours before sleep, walk 20 minutes post-meal, and review curves quarterly.",
              paragraphs: [
                "90-Day Cohort Checklist: Stop eating 3 hours before sleep, walk 20 minutes post-meal, and review curves quarterly.",
              ],
              imageCid: "cid-deck1-s4",
              imageMime: "image/jpeg",
            },
          ],
        },
      },
      {
        id: "article-1-draft",
        origin: "archive-deck",
        format: "article",
        workKind: "article",
        creator: [{ name: "Alice", role: "Author" }],
        title: "季度生物标志物基线：为何单次抽检容易误判",
        lead: "以同一实验室季度曲线替代单点数值焦虑，结合两周饮食顺序对照找出可持续干预项。",
        plainText:
          "单点体检受前夜睡眠与水分状态影响极大，很难区分短期噪音与长期代谢趋势。\n\n把季度血检与两周连续血糖曲线放在同一时间轴上对照，更容易找到真正可持续的生活习惯改动。",
        eventId: "ev-reading",
        fromRefs: ["arc:article-1"],
        assets: materials.flatMap((m) => m.id === "p7" && m.asset ? [m.asset] : []),
        articleBlocks: [
          { kind: "heading", level: 2, text: "为什么单点数值会制造假警报" },
          { kind: "paragraph", text: "单点体检受前夜睡眠与水分状态影响极大，很难区分短期噪音与长期代谢趋势。" },
          { kind: "image", assetCids: ["cid-p7"] },
          { kind: "paragraph", text: "把季度血检与两周连续血糖曲线放在同一时间轴上对照，更容易找到真正可持续的生活习惯改动。" },
        ],
        mediaCount: 1,
        updatedAt: T_DEC04,
      },
    ],
    posted: [
      {
        key: "note-dec-weekly",
        at: T_DEC06,
        title: "ZuChiangMai 十二月共居周记：长寿、AI 与清迈日常",
        excerpt: "汇总本周长寿圆桌核心结论、周六 Demo Day 7 组社区作品展示与共学回顾稿。",
        eventId: "ev-demo",
        fromRefs: ["arc:p5", "arc:p6", "arc:deck-1"],
        receipts: [
          { platform: "substack", url: "https://zuchiangmai.substack.com/p/dec-week1", owner: "city", handle: "zuchiangmai" },
          { platform: "x-article", url: "https://x.com/zuchiangmai/status/1866000001", owner: "city", handle: "zuchiangmai" },
          { platform: "linkedin", url: "https://www.linkedin.com/posts/zuchiangmai_week1", owner: "city", handle: "ZuChiangMai" },
        ],
        echo: {
          totalViews: 18420,
          totalEng: 642,
          replyCount: 47,
          consensus: "读者集中询问了 90 天连续血糖共学组的进食顺序协议，以及周六 Demo Day 离线字幕盒的开源固件地址。",
          platforms: [
            { platform: "substack", url: "https://zuchiangmai.substack.com/p/dec-week1", handle: "zuchiangmai", views: 4280, eng: 186, replies: 19 },
            { platform: "x-article", url: "https://x.com/zuchiangmai/status/1866000001", handle: "@zuchiangmai", views: 11240, eng: 364, replies: 21 },
            { platform: "linkedin", url: "https://www.linkedin.com/posts/zuchiangmai_week1", handle: "ZuChiangMai", views: 2900, eng: 92, replies: 7 },
          ],
        },
      },
      {
        key: "note-reading",
        at: T_DEC04,
        title: "ApoB 与连续血糖读书会现场精选",
        excerpt: "记录 90 天样本趋势与低成本饮食顺序实验。",
        eventId: "ev-reading",
        fromRefs: ["arc:p7", "arc:audio-1"],
        receipts: [
          { platform: "x", url: "https://x.com/zuchiangmai/status/1865000002", owner: "city", handle: "zuchiangmai" },
        ],
        echo: {
          totalViews: 5390,
          totalEng: 214,
          replyCount: 16,
          consensus: "评论区多位临床研究者补充了 ApoB 与餐后甘油三酯联测的实验室采样间隔建议。",
          platforms: [
            { platform: "x", url: "https://x.com/zuchiangmai/status/1865000002", handle: "@zuchiangmai", views: 5390, eng: 214, replies: 16 },
          ],
        },
      },
      {
        key: "note-longevity-sleep",
        at: T_DEC08,
        title: "Sleep & Cognitive Performance: Sleep Week Takeaways",
        excerpt: "神经递质、脑电同步与睡眠记忆巩固三层机制综述。",
        eventId: "ev-longevity",
        fromRefs: ["arc:deck-1", "arc:p1"],
        receipts: [
          { platform: "x-article", url: "https://x.com/Zuzalulongevity/article/1867000088", owner: "city", handle: "Zuzalulongevity" },
        ],
        echo: {
          totalViews: 9150,
          totalEng: 388,
          replyCount: 29,
          platforms: [
            { platform: "x-article", url: "https://x.com/Zuzalulongevity/article/1867000088", handle: "@Zuzalulongevity", views: 9150, eng: 388, replies: 29 },
          ],
        },
      },
      {
        key: "note-personal-hi",
        at: T_NOV28,
        title: "清迈共居首周随记",
        excerpt: "个人账号记录第一周露台夜谈与晨间散步。",
        receipts: [
          { platform: "x", url: "https://x.com/alex_zcm/status/1860000099", owner: "me", handle: "alex_zcm" },
        ],
      },
    ],
    materials,
    schedulableAccounts: [
      {
        platform: "x",
        id: "city-x",
        owner: "city",
        handle: "zuchiangmai",
        name: "ZuChiangMai",
        entityIds: ["city:zuchiangmai"],
      },
      {
        platform: "bsky",
        id: "city-bsky",
        owner: "city",
        handle: "zuchiangmai.bsky.social",
        name: "ZuChiangMai",
        entityIds: ["city:zuchiangmai"],
      },
      {
        platform: "farcaster",
        id: "city-fc",
        owner: "city",
        handle: "zuchiangmai",
        name: "ZuChiangMai",
        entityIds: ["city:zuchiangmai"],
      },
      {
        platform: "x",
        id: "me-x",
        owner: "me",
        handle: "alex_zcm",
        name: "Alex",
        entityIds: ["me:alex"],
      },
    ],
  };
}
