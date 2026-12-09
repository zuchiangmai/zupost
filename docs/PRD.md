# PRD · ZuPost 独立多平台发布扩展（与 zuchiangmai.com 身份及素材库打通）

- **远端仓库**：`zuchiangmai/zupost`
- **产品定位**：独立的多平台内容创作与分发 Chrome 浏览器扩展（基于 `WXT` + Manifest V3 + `Tiptap + Loro`），充分发挥扩展的**独立工作台（Studio Tab）**、**浏览器原生侧边栏（`chrome.sidePanel`）**、**本地免 OAuth 会话复用**与**标签组跨平台富媒体注入**能力；与 `zuchiangmai.com`（`pol`）**仅做「身份」与「数据」两层松耦合打通**。
- **版本范围**：
  - **v1 全量实现海外平台矩阵**：X 长文（`x-article`）、X 短帖与多条串推（`x`）、Substack 专栏与 Notes（`substack` / `substack-note`）、Medium（`medium`）、LinkedIn 动态/PDF 幻灯片轮播与长文（`linkedin` / `linkedin-article`）、Threads（`threads`）、Bluesky（`bsky`）、Instagram 组图（`instagram`）、Reddit（`reddit`）、Farcaster（`farcaster`）。
  - **v2 预留扩展接口（v1 暂不实现）**：国内平台（微信公众号 `wechat-mp`、小红书 `rednote` 及可插拔合规审查钩子 `PreflightHook`）与大体积音视频流（`AssetRef.stream`、`VideoWork / AudioWork`）。

---

## 1. 架构边界：为什么「插件独立承载发布能力，与 zuchiangmai.com 仅打通数据与身份」

1. **避免把第三方社交平台耦合进城邦核心（`pol`）**：海外 10+ 平台的网页写稿台 DOM 选择器、串推切分、PDF/多图上传节奏变化极快。将其完全收敛在独立仓库 `zuchiangmai/zupost` 中，可按浏览器扩展节奏随时独立热修发版，不污染 `pol` 核心代码。
2. **彻底吃透浏览器扩展原生能力（免 API 费、免配开发者密钥、随处伴随）**：
   - 无需协调者在大使馆配 X / LinkedIn 昂贵开发者密钥，也无需讲者走繁琐 OAuth 授权，直接在本机复用浏览器已登录的各平台会话（Cookie 100% 留在本机，绝不上传服务器）；
   - 提供 **`Studio` 全屏工作台标签页**（一次编排 6–10 个海外平台）+ **`chrome.sidePanel` 原生常驻侧边栏**（停在 `x.com`、`substack.com`、`linkedin.com` 或任意资料网页旁直接抽调 `zuchiangmai.com` 素材库填稿，或右键摘录网页图文入母稿）。
3. **与 `zuchiangmai.com` 只保留三条清晰的数据/身份契约**：
   - **身份桥（Identity）**：复用 `zuchiangmai.com` 的 `did:zu` 登录态与主体授权（官方号 `ZuChiangMai` / 委托号 `Delegated` / 个人号 `Personal`），校验浏览器当前登录的社交 `@handle` 防串号；
   - **素材与母稿桥（Data Read & Loro Sync）**：直读 `zuchiangmai.com` 的 **`Archive`（公共活动馆）** 与 **`Vault`（私人数据舱）** 四大素材库（`Photos` 照片、`Decks` 讲者幻灯片拆页、`ZuTalk` 时间戳金句、`Notes` 纪要），并通过 **`Loro`** 双向同步协同母稿与 `svc-agent` 常驻沙盒建议；
   - **回执桥（Receipt Writeback）**：真人在各海外平台点完发布跳转正式链接瞬间，扩展自动捕获 URL 签回 `zuchiangmai.com` 的 `post/note`，自动点亮活动页、个人 `Garden` 作品集与 `Echo` 互动追踪。

```mermaid
flowchart LR
  subgraph City["zuchiangmai.com (仅提供身份与数据接口)"]
    ID["1. 身份与主体权限<br/>did:zu · 官方号/委托号/个人号"]
    LIB["2. 城邦素材库<br/>Archive 公共馆 + Vault 私人舱<br/>Photos · Decks · ZuTalk 金句 · Notes"]
    LORO["3. Loro 母稿同步 & svc-agent 沙盒<br/>增量快照同步 · 游标补图/润色建议"]
    REC["4. post/note 发布回执归档<br/>回流活动页 · Garden · Echo"]
  end

  subgraph Ext["ZuPost 浏览器扩展 (zuchiangmai/zupost · WXT MV3)"]
    UI["双原生交互形态<br/>① Studio 全屏三栏工作台<br/>② Chrome Side Panel 伴随侧边栏"]
    ENG["Tiptap + Loro 编辑与一稿多态引擎<br/>长文 (Full Essay) + 伴生串推/轮播 (Thread & Carousel)"]
    RUN["SequentialRunner 单标签组执行器<br/>本地登录号防串号校验 · 顺序注入图文 · 原地 Retry/Copy"]
  end

  subgraph Overseas["v1 海外全平台写稿台 (停在草稿态待真人点发布)"]
    LONG["长文：X Articles · Substack · Medium · LinkedIn Article"]
    SHORT["短帖/串推/组图：X Thread · LinkedIn PDF Carousel · Threads · Bluesky · Instagram · Reddit · Farcaster"]
  end

  ID & LIB <--> UI
  LORO <--> ENG
  UI --> ENG --> RUN --> LONG & SHORT
  LONG & SHORT -->|"捕获正式发布 URL"| REC
```

---

## 2. 功能需求全集（PRD 模块清单）

### 模块一：直连 `zuchiangmai.com` 素材库（随时可见、可搜、可拖入）
- **R1.1 双素材池与活动过滤**：在扩展 Studio 左栏及 Chrome Side Panel 内直接切换 `Archive`（公共馆）与 `Vault`（私人舱），按具体活动（如 *Longevity Roundtable*）、专题或关键词筛选。
- **R1.2 四类素材即取即用**：
  - **`Photos`（现场照片与图表）**：支持 `16:9` / `4:5` / `1:1` 裁切变体按 `CID` 跨平台自动匹配；
  - **`Decks`（讲者 PDF/PPT 幻灯片）**：既可拆页插入长文，**也可直接导出整套精选页作为 LinkedIn 原生 PDF 轮播文档或 Instagram `4:5` 轮播组图**；
  - **`ZuTalk Quotes`（录音时间戳金句）**：按发言人与时间列出金句，一键作为引用块插入长文，或变成 X / Threads / Bluesky 串推开篇金句与声波配图；
  - **`Notes`（活动纪要）**：一键调取同场活动纪要作为母稿底稿。
- **R1.3 网页随手摘录（利用扩展 `contextMenus` 能力）**：在任意外部网页选中引文或图片右键 `Save to ZuPost Draft`，直接进入当前母稿参考池。

### 模块二：`Tiptap + Loro` 母稿协同与「一稿双轨派生」
- **R2.1 `Tiptap + Loro` 单一状态树**：使用 `loro-crdt` + `loro-prosemirror`（`LoroSyncPlugin` + `LoroUndoPlugin`）。`doc.getMap("doc")` 存母稿，`doc.getMap("overrides")` 存各海外渠道定制副本与 `baseFrontiers`，`doc.getList("suggestions")` 存 `svc-agent` 常驻沙盒挂出的补图/润色建议（以原生 ProseMirror `Decoration` 展示 **`Accept` / `Dismiss`**，绝不覆盖人写文字）。
- **R2.2 海外「长文 + 伴生串推/轮播」双轨自动派生（English Creator Suite 核心工作流）**：
  - 一篇完整图文母稿自动喂给**长文轨**（`X Articles`、`Substack`、`Medium`、`LinkedIn Article`）；
  - 同时自动提取核心论点与图表生成**社媒传播轨**（`X Thread` 多条串推、`Bluesky` / `Threads` 串推、`LinkedIn` PDF 幻灯片帖子、`Instagram` `4:5` 组图、`Substack Note` 引流短帖、`Reddit` 社区帖）；
  - 每个渠道默认标为 **`Synced`（随母稿联动）**，手动微调某端开头 Hook 或单换一张 `Archive` 幻灯片后变为 **`Customized`**（支持一键 **`Reset`** 恢复联动）。

### 模块三：利用扩展能力的四项关键机制
- **R3.1 双形态协同（`Studio Tab` + `Chrome Side Panel`）**：
  - 批量多平台分发用 **Studio 全屏工作台**；
  - 用户已经在逛 `x.com`、`substack.com`、`linkedin.com` 或 `zuchiangmai.com` 时，点右上角图标呼出 **Chrome 原生 `Side Panel`**，无需离开当前网页即可浏览城邦素材库、查看各端投递进度或一键填充当前标签页（`Fill Current Tab`）。
- **R3.2 本地登录号实时探测与防串号拦截**：扩展本地只读检查各海外平台当前登录状态与 `@handle`；若当前切换为 `ZuChiangMai` 官方身份，但 Chrome 里 Instagram 或 X 登录的是 `@alice` 个人号，直接标出 **`Account Mismatch`** 拦截误发。
- **R3.3 单标签组顺序注入与原地逃生舱**：点 `Prepare Drafts` 后，扩展把新建的海外写稿页收拢进名为 `ZuPost` 的彩色 Chrome 标签组，按序填入富文本、串推分段与高清图片/PDF（如 X 长文倒序按块贴图防丢图、X/Threads/Bluesky 自动点 `+` 展开多楼层串推并挂图）；全部停在草稿或待发框；单端若因网页改版超时，不阻塞其余平台，原地提供 **`Retry`** + **`Copy`**。
- **R3.4 自动抓回执回写城邦**：真人在打开的标签页亲手点 `Publish / Post` 后，扩展监听正式帖子 URL 并自动写回 `zuchiangmai.com`，关联原活动与素材引用链。

### 模块四：v2 预留接口（国内平台与音视频流，v1 零界面负担）
- **R4.1 国内平台与可插拔预检钩子（`PreflightHook`）**：`ComposerAdapter` 保留 `region: "overseas" | "domestic"`，`PreflightHook` 预留发前检查插槽——v1 仅挂载长度/画幅/串号检查，v2 接入 `wechat-mp` 与 `rednote` 时直接插入敏感词改写、二维码图过滤与微信 `500ms` 同源换链积木，核心架构零改动。
- **R4.2 百兆音视频分块流（`AssetRef.stream`）**：`PublishWork` 预留 `VideoWork` 与 `AudioWork`，v2 对接 YouTube、Spotify for Creators 及国内视频号/小宇宙。

---

## 3. v1 海外全平台适配器规格矩阵

| 渠道 (`ChannelId`) | 体裁分类 | 目标写稿入口 | 选用的扩展能力积木与注入方式 |
|---|---|---|---|
| **`x-article`** | 长文 (`article`) | `x.com/compose/articles` | `16:9` 封面 `DataTransfer` 喂入文件框 + Draft.js 纯文本 HTML 粘贴建块 + **按 `blockIndex` 倒序逐段合成粘贴配图**（零索引漂移）。 |
| **`substack`** | 长文 (`article`) | `*.substack.com/publish/post` | 受控框填 Title / Subtitle + ProseMirror 注入语义 HTML 与高清段落图。 |
| **`medium`** | 长文 (`article`) | `medium.com/new-story` | 注入 Title / Subtitle 与语义段落 HTML + 按段上传原图。 |
| **`linkedin-article`** | 长文 (`article`) | `linkedin.com/post/new` | 上传 `16:9` 封面横幅 + Headline + ProseMirror 正文与图表。 |
| **`x`** | 短帖 / 串推 (`short`) | `x.com/compose/post` | 首楼填入 Hook 与配图，多楼层自动触发添加下一条串推框（`Add post`）逐层填入文字与最多 4 图/楼（免除 X API 费用）。 |
| **`linkedin`** | 动态 / 轮播 (`short`) | `linkedin.com/feed` | 支持普通多图帖，或**直接将 `Archive` 里的讲者 `Deck` PDF 通过 `DataTransfer` 喂给 LinkedIn 文档上传框生成原生左右滑动轮播帖**。 |
| **`threads`** | 短帖 / 串推 (`short`) | `threads.net` | 自动展开多楼层串推编辑器，按层注入 `<= 500` 字文本与 `4:5` 配图。 |
| **`bsky`** | 短帖 / 串推 (`short`) | `bsky.app` | 按 `300` 字切分串推楼层，逐层注入文本、图片及无障碍 `alt` 描述。 |
| **`instagram`** | 组图 (`short`) | `instagram.com` | 调起网页版新建帖子弹窗，一次性喂入最多 10 张 `4:5` / `1:1` 裁切图并填入 Caption 与 Hashtags。 |
| **`reddit`** | 社区帖 (`short` / `article`) | `reddit.com/submit` | 预选目标 Subreddit（如 `r/longevity`），填入标题、富文本正文或多图 Gallery。 |
| **`substack-note` / `farcaster`** | 短帖 (`short`) | `substack.com/notes` · `warpcast.com` | 注入引流金句短帖与精选图表，与已发布长文互相导流。 |

---

## 4. 分阶段里程碑

| 里程碑 | 交付重点 | 验收门槛 |
|---|---|---|
| **M1 · 数据身份桥 + 扩展双形态骨架 + 四大主力海外端** | 1. 打通 `zuchiangmai.com` `did:zu` 身份与 `Archive / Vault` 素材库直读；<br/>2. WXT 扩展 `Studio` 三栏工作台 + `chrome.sidePanel` 伴随侧边栏 + `Tiptap + Loro` 母稿同步；<br/>3. 跑通 **`x-article`**、**`x`（含串推）**、**`substack`**、**`linkedin`（含 PDF 轮播）** + URL 回执回写 `Pol`。 | 从 `zuchiangmai.com` 活动选幻灯片与 `ZuTalk` 金句成稿，一键在 `ZuPost` 标签组填好 X 长文、X 串推、Substack 与 LinkedIn 轮播草稿，发布后回执自动出现在城邦 `Garden`。 |
| **M2 · 海外全矩阵补齐（11 渠道全通）与网页摘录** | 补齐 **`medium`**、**`linkedin-article`**、**`threads`**、**`bsky`**、**`instagram`**、**`reddit`**、**`substack-note`**、**`farcaster`** 适配器 + 右键网页摘录素材入稿。 | 一篇圆桌母稿可同时自动派生海外 4 大长文平台 + 7 大社媒串推/组图平台草稿，单端报错原地 `Retry / Copy` 不阻塞全局。 |
| **M3 · 常驻沙盒 `svc-agent` 自动整稿建议与信箱唤醒** | `svc-agent` 监听新素材入库向 `LoroDoc` 挂出游标补图/改句建议（`Accept / Dismiss`），并支持签名 `PublishJob` 唤醒扩展提前备草稿。 | 活动结束后沙盒自动配好初稿与多端串推草案，运营打开 Studio 核对点一次即可备齐全部海外草稿。 |
| **M4（v2）· 国内平台（公众号 / 小红书 + 合规钩子）与音视频流** | 插入 `PreflightHook` 国内合规模块、上架 `wechat-mp` 与 `rednote` 适配器；解锁 `AssetRef.stream` 视频/播客分发。 | 核心 `SequentialRunner` 与 `Studio / Side Panel` 零架构返工接入国内双端与音视频平台。 |
