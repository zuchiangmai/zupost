# PRD v2 · ZuPost 独立多平台发布扩展（对齐 Pol 素材库细节与普通用户全流程迭代版）

- **远端仓库**：`zuchiangmai/zupost`
- **产品定位**：独立的多平台内容创作与分发 Chrome 扩展（`WXT` + Manifest V3 + `Tiptap + Loro`），通过**全屏 `Studio` 工作台**与**Chrome 原生 `Side Panel` 伴随侧边栏**承载完整海外多平台分发体验；与 `zuchiangmai.com`（`pol`）**仅通过 `PolDataIdentityBridge` 打通身份（`did:zu` / 主体权限）与数据（`Archive` & `My Private` 素材库、`Loro` 母稿同步、统一 `post/note` 回执）**。
- **版本边界**：
  - **v1 海外全矩阵（11 渠道）**：长文轨（`x-article`、`substack`、`medium`、`linkedin-article`）+ 串推/轮播/社区轨（`x` 串推、`linkedin` PDF 轮播与动态、`threads`、`bsky`、`instagram`、`reddit`、`substack-note`、`farcaster`）。
  - **v2 接口预留（v1 暂不启用）**：国内平台（`wechat-mp`、`rednote` + `PreflightHook` 合规筛）与百兆流媒体（`AssetRef.stream`、`VideoWork / AudioWork`）。

---

## 1. 复盘既有 `pol/market/post`：必须完整继承的 5 项素材库交互细节

逐行审查 `pol/market/post/src/client/{article-reference.tsx, article-editor.tsx, crop-sheet.tsx}` 后，既有 `Post` 插件在**城邦素材库消费**上有 5 项极成熟的细节，之前独立原型漏掉了，必须在 `ZuPost` 的 `Studio` 左栏与 `Side Panel` 中 100% 继承：

1. **`Sources (N) | Drafts (M)` 双页签书架 + 三维过滤器（`Filter`）**：
   - 顶栏一键切换「素材库」与「草稿列表」（支持 `★ Pinned` 置顶过滤、复制草稿协作链接）；
   - 过滤器整合三个正交维度：**素材空间**（`City Archive` 公共档案馆 vs `My Private` 个人私有舱）、**活动（`Events`）**、**专题（`Collections`）**，以及 **`Credit author on Archive quotes`（自动署名开关 `autoCredit`）**；自动将相机原始文件名（`IMG_4021.JPG`）清洗为活动语境标题。
2. **五类素材自适应视图 + `Used` 已引用防重角标 + 批量勾选（`Select`）**：
   - 分类胶囊：`All | Photos | Decks | Audio | Notes`；切到 `Photos` 自动变为高密度双列缩略图墙（`ContactPhotoTile`）；
   - 凡已被当前母稿或任一单端副本引用过的素材（`usedRefs.has(item.ref)`），卡片右上角即时标出 **`Used`**，防止多图长文重复插图；
   - 点 `Select` 进入批量模式：勾选多张照片或多条笔记后，一键 **`Merge`（合并入长文）** 或 **`To Thread`（直接拆成多楼串推）**。
3. **书架内原地深读器（`SideReferenceReader`）——告别「盲插整份文件」**：
   - **点开 `Deck`（讲者 PDF/PPT）**：上方展示当前页画布与 `P1..P24` 胶片条，下方列出自动提取的章节与段落文字；支持① 单页渲染 `1600px` 高清图 **`+ Insert Slide`**、② 划选任意句子弹出 **`Quote / Insert`**、③ **`Use as LinkedIn / IG Carousel`（直接作为轮播帖文档）**、④ 底部一键 **`Convert Deck to Article`（整份 PPT 转结构化图文初稿，消灭空白画布恐惧）**。
   - **点开 `ZuTalk Audio`（现场录音）**：支持关键词搜转写与 **`Highlights`（仅看高光句）** 过滤；每条时间戳金句（如 `Dr. Lin · 14:22`）并排提供 **`Quote`（插入正文引用块）** 与 **`Quote Card`（一键生成带声波纹与发言人署名的 `4:5 / 1:1` 金句海报图，直接喂给 Instagram / X / LinkedIn）**。
4. **段落配图联动与按比例无损裁切（`CropSheet`）**：
   - 支持从书架直接拖拽（`DRAG_MATERIAL_MIME`）或双图并排成组（`Pair from Archive`）；裁切预设按画幅槽位（`16:9`、`4:5`、`1:1`、`1.91:1`、`9:16`）保存变体 `CID`，裁一次跨所有同比例海外渠道自动共享。

---

## 2. 既有 `pol/market/post` 与 `ZuPost` 没配合好的 5 处断层及修复契约

代码级核对 `pol/market/post/src/{studio.ts, pod-store.ts, units.ts, commands.ts}` 发现 5 处断层，若不对齐会导致运行时直接报错或丢草稿：

| 序号 | `pol` 现有代码断层（根因定位） | 对普通用户的实际破坏 | 跨仓精确修复方案（保持 `pol` 零第三方平台膨胀） |
|---|---|---|---|
| **断层 1** | **单篇回执误删草稿与回执碎片化**<br/>`studio.ts:2425-2446` 的 `recordManualPublish` 每次只写单条 receipt，且第 `2446` 行立即执行 **`removeDraftLocal(found.id)`**！ | 用户推了 6 个海外平台，先在 Substack 点发布，回执一写回就把母稿删了！后 5 个平台点发布时报 `Couldn’t find this draft.`，或在 `Garden` 刷出 6 条重复动态。 | 升级为幂等 **`upsertPublishedReceipt`**：同一 `draftId` 绑定唯一 `noteKey`；首个发布平台建 `post/note` 记录，后续平台向同一 `noteKey` 的 `receipts[]` 追加链接，全部目标发完或用户归档时才收起草稿。 |
| **断层 2** | **四处硬编码 6 平台枚举拦截新渠道**<br/>`units.ts:45`、`model.ts:10`、`pod-store.ts:55`、`commands.ts:111` 写死仅允许 `bsky/farcaster/x/ins/fb/threads`。 | `x-article`、`substack`、`medium`、`linkedin`、`reddit` 的发布回执写回 `pol` 时直接被 schema 校验拒绝。 | `pol` 数据契约将 `ReceiptBody.platform` 放宽为校验 `/^[a-z][a-z0-9-]{0,31}$/` 的 `ChannelId`，`receipts` 上限由 `10` 扩至 `30`（`postNotesUnit` `version: 3`），`variants` 支持按 `AspectSlot` 索引。 |
| **断层 3** | **跨域存储与非导出私钥隔离**<br/>`chrome-extension://` 与 `https://zuchiangmai.com` 不同源，无法直读 `My Private` 本地加密 OPFS 文件（`ctx.files.read`），更不能把居民 `did:zu` 私钥拷进 `chrome.storage`。 | 扩展切到 `My Private` 素材池读不出图，也无法自己在扩展后台给 `post/note` 签名。 | 私钥 100% 留在 `zuchiangmai.com` 域内：`pol` 提供轻量无界面的 `PolDataIdentityBridge`（经 `externally_connectable` Port 代理 `readBlobBytes` 与 `upsertPublishedReceipt` 签名；公共 `Archive` 与 `Loro` 增量可凭短期会话令牌直读）。 |
| **断层 4** | **单机草稿孤岛**<br/>`pod-store.ts:154` `DraftStore = local("post/draft")` 仅存单页 IndexedDB，不支持 `Loro`，城邦活动页也无唤醒扩展入口。 | 在城邦里由 PPT 生成的初稿，打开扩展看不到；两边各改各的产生冲突。 | 母稿统一存为 `LoroDoc` 二进制同步单元；在 `zuchiangmai.com` 的 `Events`、`Archive`、`ZuTalk` 与 `Post` 顶栏检测到扩展已安装时，显示一键 **`Open in ZuPost`** 深度带入当前活动过滤条件。 |
| **断层 5** | **派生串推与轮播丢失 `fromRef` 溯源链**<br/>`studio.ts:2422` 依赖媒体上的 `fromRef` 建立文章与活动素材的双向引用。 | 长文拆成 X 串推或 LinkedIn PDF 轮播后，活动页统计不到该帖引用了哪份讲者 PPT 或谁的录音。 | `AssetRef` 与 `ShortSegment` 全程携带 `fromRef` 与 `credit`，回写 `UpsertReceiptRequest.sourceRefs` 时完整归集进 `post/note.body.from`。 |

---

## 3. 模拟普通用户全流程：发现的 6 个真实卡点与 PRD v2 迭代

模拟一位非技术讲者或社区策展人 **`Alice`**（刚结束清迈 *Longevity Roundtable*，手里有 1 份 12 页 PDF 幻灯片、1 段 `ZuTalk` 录音和几张现场图，想发遍海外平台）走完全流程，针对暴露出的 6 个真实卡点完成迭代：

```mermaid
flowchart TB
  U0["卡点 1 · 冷启动配对繁琐？<br/>→ 解法：从 zuchiangmai.com 活动页点 Open in ZuPost<br/>0ms 免密继承身份并自动锁死该场活动素材池"] --> U1
  U1["卡点 2 · 面对空白编辑器不会写？<br/>→ 解法：在左栏点开 12 页 PDF Deck 一键 Convert to Article<br/>再点 ZuTalk 高光金句一键生成 4:5 Quote Card 海报"] --> U2
  U2["卡点 3 · 串推尾楼想挂长文正式链接，但长文还没发？<br/>→ 解法：提供两波智能接力开关 (Append canonical link)<br/>先点发布 Substack/X 长文，插件自动抓正式链接补进 5 大串推尾楼"] --> U3
  U3["卡点 4 · 缺平台必填子目标导致填稿失败？<br/>→ 解法：发前预检内联补齐 LinkedIn 个人/主页切换、<br/>Substack 专栏域名、Reddit 目标 r/社区、IG 缺图一键补金句卡"] --> U4
  U4["卡点 5 · 一次弹 8 个网页闪屏卡死电脑？<br/>→ 解法：点 Prepare Drafts 自动呼出右侧常驻 Chrome Side Panel<br/>后台收进 ZuPost 标签组以 concurrency=1 逐个静默填好，未登录平台提前拦截"] --> U5
  U5["卡点 6 · 逐个点发布后回执散乱或想夜间定时？<br/>→ 解法：每点完一端发布，全部自动归并进城邦同一条 post/note 记录；<br/>需合盖夜间定时发短帖时一键委托回城邦 svc-social 服务端队列"]
```

### 6 项普通用户流程迭代细则

1. **零登录冷启动与活动上下文直达**：绝不在扩展里弹恢复密钥或服务器地址输入框。浏览器已开过 `zuchiangmai.com` 即 `0ms` 自动认出身份；从城邦任意活动或 `ZuTalk` 点 `Open in ZuPost`，打开 `Studio` 时左栏已自动切好 `City Archive · Event: Longevity Roundtable`。
2. **「PPT 转初稿 + 录音转金句卡」双破冰器**：针对普通人怕空白页、Instagram 缺竖图的痛点，左栏点击讲者 Deck 可直接转图文初稿或整套挂为 LinkedIn PDF 轮播；点击 `ZuTalk` 金句可一键渲染 `4:5` 声波金句卡喂给 Instagram 与 X 首图。
3. **两波智能接力（`Canonical Link Relay`）**：海外创作者标准打法是「先发 Substack / X 长文拿正式链接，再发 X Thread / Bluesky / Threads / LinkedIn / Substack Note 在尾楼附长文链接导流」。开启 `Append canonical link from Substack` 后：
   - 第一波先备好长文草稿；
   - Alice 在 Substack 点下 `Publish` 的瞬间，插件捕获 `https://zuchiangmai.substack.com/p/...`，**自动把该正式链接填入其余串推尾楼并完成注入**！
4. **海外各平台必填子目标（`Subtarget`）发前内联补齐**：
   - `LinkedIn`：明确选择以 `Personal Profile` 还是所管理的 `ZuChiangMai Organization Page` 身份发帖；
   - `Reddit`：发前必填 `Subreddit`（如 `r/longevity`），避免跳到 `reddit.com/submit` 因未选社区无法落草稿；
   - `Substack`：多专栏作者显式绑定目标二级域名；
   - `Instagram`：纯文字帖勾选 IG 时，发前直接提示 `Needs 1 image` 并提供一键选用 `Archive` 首图或生成 `Quote Card`。
5. **常驻 `Chrome Side Panel` 指挥台 + 单并发静默标签组（杜绝闪屏风暴）**：
   - 点 `Prepare Drafts` 时自动呼出浏览器右侧原生 `Side Panel` 并锁定为全局指挥台，无论左侧切到哪个社交平台标签页，指挥台始终不动；
   - 每次分发独立成一轮，按账号而非平台记状态：同一平台可选多个账号，每个账号各开一个新标签页，需要切号时在该标签页内完成；
   - 浏览器在同一平台只有一个登录态，因此同平台的不同账号依次进行：前一个账号发布、跳过或关闭标签页后，才打开下一个账号的标签页；
   - 重试与跳过会关闭原标签页，新内容不沿用旧内容的标签页；`Side Panel` 只显示分发进度；
   - 新建标签页折叠进以内容标题命名的标签组并严格按 `concurrency = 1` 顺序后台填稿，未登录的平台在发前直接标 `Sign In` 拦截，绝不乱弹一堆无效登录页。
6. **统一回执归并与服务端定时分工**：
   - 多端发布链接全部聚合回 `zuchiangmai.com` 同一条 `post/note`（活动页与 `Garden` 显示干净的一帖多标：`Substack ↗ · X Article ↗ · LinkedIn ↗ · Bluesky ↗`）；
   - 需要半夜合盖定时发的纯短帖（已绑城邦 OAuth 的 X / Bluesky / Farcaster），提供 `Schedule on Server` 一键转交 `pol` 现有 `svc-social` 队列，职责清晰不重造轮子。

---

## 4. 四类不同形态素材（推文 / 文章 / 图文 / 视频）的统一解法

通过 `src/core/format-engine.ts` 将同一份 `Loro` 母稿与城邦素材库统一路由到四类载荷，避免多套内核缝合：

| 内容形态 | 契约载荷 | 处理管道与浏览器注入积木（直接复用 `MultiPost-Extension@5522ca0` + `baoyu-skills@bf1ff07`） |
|---|---|---|
| **长文（文章）** | `ArticleWork`（`Tiptap + Loro`） | 语义 HTML 粘贴 + **X 长文按 `blockIndex` 倒序逐段粘贴配图**（防 Draft.js 剥除 `<img>`）；Substack / Medium / LinkedIn Article 走标题框 + ProseMirror 富文本粘贴 + 封面文件框。 |
| **推文 / 串推** | `ShortPostWork`（`segments[]`） | 按平台字数上限自动切楼（`280` X / `300` Bluesky / `500` Threads），支持 Wave-1 长文正式链接自动回填尾楼；扩展逐楼自动点加楼按钮并挂 `<= 4` 图。 |
| **图文 / 轮播** | `ShortPostWork`（`media[]` / `deckPdf`） | 按画幅槽（`4:5` / `1:1` / `16:9`）优先取对应裁切变体 `CID`；支持 **`ZuTalk` 金句一键 Canvas 渲染 `4:5` 海报图**；LinkedIn 经 Shadow DOM（`#interop-outlet`）直接粘入讲者 `Deck` 原生 PDF 轮播，Instagram / Reddit 一次性多图 `DataTransfer` 塞入。 |
| **视频** | `VideoWork` + `AssetRef.stream` | `<= 15 MB` 社媒短视频直走 `File` 喂入 `<input type="file">`（X / Threads / Instagram / YouTube Studio 适配器已就位）；`100 MB+` 完整活动录像经预留的 `AssetRef.stream` 接口在 v2 接入分块流上传，`SequentialRunner` 与界面零重构。 |

## 5. 分阶段实施路线图

| 阶段 | 范围 | 核心交付与验收门槛 |
|---|---|---|
| **M1 · `Pol` 五处契约对齐 + 扩展双形态 + 四大海外主力端** | `pol`（`units.ts` v3 任意 `ChannelId`、`upsertPublishedReceipt` 不误删草稿、`PolDataIdentityBridge`、`Open in ZuPost` 按钮）+ `zupost`（`Studio` 完整继承 5 大素材库交互、`Side Panel`、`Tiptap + Loro`、**`x-article`**、**`x` 串推**、**`substack`**、**`linkedin` PDF 轮播**） | 从 `zuchiangmai.com` 活动页点 `Open in ZuPost`，把讲者 PPT 转长文并挑金句卡，开启长文链接接力，一键备好 Substack、X 长文、X 串推与 LinkedIn 轮播，全部发布后在城邦 `Garden` 聚合为同一条带 4 平台徽章与 `Archive` 溯源链的回执。 |
| **M2 · 海外 11 渠道全满贯** | `zupost` 补齐 **`medium`**、**`linkedin-article`**、**`threads`**、**`bsky`**、**`instagram`**、**`reddit`（含 Subreddit 选择）**、**`substack-note`**、**`farcaster`**。 | 11 个海外渠道全通，单并发静默填稿不闪屏，单端报错原地 `Retry / Copy` 兜底。 |
| **M3 · 常驻沙盒 `svc-agent` 协同建议与唤醒** | `svc-agent` 通过 `Loro` 稳定游标向母稿挂出新入库照片与串推润色建议（`Accept / Dismiss`），支持签名任务唤醒扩展备稿。 | 活动刚结束沙盒已在后台拼好图文初稿与双轨草案，人打开 `Studio` 审阅点一次即发遍海外。 |
| **M4（v2）· 国内平台（公众号 / 小红书 + `PreflightHook`）与音视频流** | 挂载国内敏感词/二维码图 `PreflightHook`，接入 `wechat-mp` 与 `rednote` 适配器；启用 `AssetRef.stream` 音视频上传。 | 核心架构、城邦数据桥与 `Studio / Side Panel` 零返工扩展至国内与音视频平台。 |
