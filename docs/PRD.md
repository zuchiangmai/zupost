# PRD · ZuPost 跨平台内容发布扩展与 Tiptap + Loro 母稿协同架构

- **远端仓库**：`zuchiangmai/zupost`（协同 `pol/market/post`、`pol/packages/contract`、`pol/packages/svc-agent`）
- **锁定选型**：母稿编辑器 **`Tiptap` (`@tiptap/react`) + `Loro` (`loro-crdt` + `loro-prosemirror`)**；扩展构建框架 **`WXT` (Manifest V3 + Vite)**
- **版本范围**：v1 落地长文图文（`article`）与短帖组图（`short`）；协议层预留大体积视频（`video`）、播客音频（`audio`）及服务器常驻沙盒（`svc-agent`）签名任务接口。

---

## 1. 背景与真实痛点

活动或圆桌结束后，社区希望在 **2 小时内**将 `ZuTalk` 录音、`Archive` 幻灯片与现场照片整理为图文稿并分发到多平台（同时服务社区官方号与讲者个人号）。纯服务端发布卡在三处：

1. **平台无开放长文接口或高价严审**：微信公众号（个人号与未认证号调草稿接口报 `48001`，认证号强绑固定出口 IP `40164`）、小红书、Substack 均无普适开放长文接口；X 官方接口按量计费且需号主提前做开发者 OAuth 授权。
2. **网页富文本粘贴丢图裂图**：X Articles（Draft.js）粘贴 HTML 时强制剥除全部 `<img>`；微信公众号（ProseMirror）粘贴跨域 `blob:` 必裂、大图 `base64` 卡死、外部图链触发防盗链，迫使人工逐张传图。
3. **跨平台体裁与审查尺度冲突**：同一篇长寿临床或前沿科技长稿直发 X 与 Substack 完全正常，但直发小红书与公众号会因医疗功效词、《广告法》极限词、外链或尾页二维码触发机器限流或退回。

### 产品目标（Goals）与明确不做（Non-Goals）

- **目标**：① 打开 `zuchiangmai.com/post` `0ms` 自动握手绑定，零绑定码、零 API 密钥；② 母稿通过 `Tiptap + Loro` 实时协同，按渠道自动变形成长文、微信行内样式加脚注、小红书 `4:5` 组图加 `20` 字短标题，`10` 秒内填入各端官方草稿箱；③ 母稿 100% 保留原文与外链，仅对国内渠道生成独立合规副本。
- **不做**：① **绝不自动点击最终「公开发布 / 群发」按钮**（永远停在草稿箱待真人终审点击）；② **不在扩展图标弹窗内造第二个编辑器**；③ **v1 不在扩展内搬运百兆音视频流**（仅预留 `stream` 与 `video/audio` 接口）；④ **不替代 `Pol` 现有的 `svc-social` 服务端定时短帖排期**。

### 全量功能需求矩阵（与 `zuchiangmai.com` 素材库及既有 `Post` 工作台打通）

1. **上游城邦素材库直连（不可在分发时割裂隐藏）**：
   - **双素材池 + 活动/专题筛选**：随时调取 `Archive`（公共活动馆）与 `Vault`（私人数据舱），按具体活动（`Events`）、专题或关键词过滤；
   - **四类素材即取即用**：① `Photos`（现场照片，一次裁切 `16:9 / 4:5 / 1:1` 按 `CID` 跨端复用）；② `Decks`（讲者 PDF/PPT 自动拆页与章节提取，既可转长文初稿，也可在小红书等单端定制中直接勾选页码作 `4:5` 组图）；③ `ZuTalk Audio`（发言人时间戳金句引用与声波海报卡）；④ `Notes & Drafts`（活动纪要与草稿库）；并预留 `Archive` 视频与 `Podcasts` 单集可见入口（v2 填稿）。
2. **母稿与沙盒协同（`Tiptap + Loro`）**：长文 `Article` 与短帖 `Thread` 同源互转；`LoroDoc` 跨设备同步与独立撤销；后台 `svc-agent` 新图/转写建议以高亮条（`Accept / Dismiss`）挂出，零覆盖人写段落。
3. **身份主体与双通道账号编排**：保留 `Pol Post` 既有 `Studio / Schedule / Inbox / Sent` 与三类身份（`ZuChiangMai` 官方号、`Delegated` 委托号、`Mine` 个人号）；服务端已绑 OAuth 渠道继续走 `svc-social` 直发与合盖定时，无接口/免绑密钥渠道（X 长文、公众号含个人号、小红书、Substack）走 `ZuPost` `0ms` 握手与浏览器实际登录号防串号比对。
4. **单端变形、定制与国内防审查**：默认 `Synced` 随母稿联动，改标题/文案或从素材库单独换图后变 `Customized`（支持 `Reset`）；国内端独立跑敏感词标红、`svc.ai` 科普口吻改写加免责尾注、二维码尾图识别剔除。
5. **顺序填草稿箱与逃生舱**：新建写稿页收进 `ZuChiangMai` 标签组按序注入；平时在社交站 100% 休眠零悬浮球；微信串行 `>= 500ms` 换 `mmbiz` 链并遇 `200013 / 200003` 一票熔断；单端报错不阻塞全局，原地给 `Retry + Copy`。
6. **回执捕获与生态回流**：真人点发布跳转正式 URL 后自动回写 `post/note`（v3 任意 `ChannelId`），自动挂回活动页、`Garden` 主页与 `Echo / Inbox`。

---

## 2. 锁定技术架构（`Tiptap + Loro` + `zupost` 单一顺序内核）

### 2.1 三层端到端系统架构图

```mermaid
flowchart TB
  subgraph Layer1["第一层 · 母稿协同与变形层 (pol/market/post · Tiptap + Loro)"]
    LDOC["LoroDoc 单一状态树<br/>map('doc'): 母稿富文本树 | map('overrides'): 单端覆盖副本 | list('suggestions'): AI 修订建议"]
    TIP["Tiptap 编辑器 + loro-prosemirror<br/>LoroSyncPlugin · LoroUndoPlugin · Decoration 悬浮 Accept/Dismiss"]
    AGENT["svc-agent 服务器常驻沙盒<br/>Node 无头加载 Loro 快照 · Loro Cursor 锚定补图/改句建议 · 绝不覆盖人改段落"]
    COMP["前端预检与变形器<br/>Synced 默认联动 / Customized 独立覆盖 · 本地 0ms 高危词树 · BarcodeDetector 扫二维码图"]
    AGENT <-->|"Loro 增量二进制同步"| LDOC
    LDOC <--> TIP
    LDOC --> COMP
  end

  subgraph Layer2["第二层 · 同构任务桥接层 (@zupost/contracts)"]
    PORT["WebPortSource (origin: 'web')<br/>externally_connectable 域名白名单长连接内存直传"]
    OUTBOX["AgentOutboxSource (origin: 'agent' · v2 接口)<br/>出站 WSS 拉取 did:zu 签名 PublishJob + 桌面通知"]
    COMP --> PORT
    AGENT -.->|"签名任务单"| OUTBOX
  end

  subgraph Layer3["第三层 · 浏览器扩展执行内核 (zuchiangmai/zupost · WXT MV3)"]
    RUNNER["SequentialRunner 单队列调度器<br/>Chrome 标签组收纳 (ZuChiangMai) · (draftId, channel, cid) 幂等防重 · ReceiptWatcher 回执捕获"]
    BRICKS["四类原子能力积木 (src/core/bricks/)<br/>1. transform 变形 | 2. media 传图 | 3. editor 写入 | 4. pacing 节流熔断"]
    ADAPT["薄渠道适配器 (src/adapters/* · 每端 ~100 行)<br/>x-article.ts · wechat-mp.ts · rednote.ts · substack.ts"]
    PORT & OUTBOX --> RUNNER --> ADAPT --> BRICKS
  end
```

### 2.2 为什么锁定 `Tiptap + Loro`（替代自造段落锁与双 CRDT 摇摆）

1. **统一工作区 CRDT 底座**：选用 [`loro-dev/loro`](https://github.com/loro-dev/loro)（MIT，Rust/WASM）与官方绑定 [`loro-prosemirror`](https://github.com/loro-dev/loro-prosemirror)（MIT），不引入 `Yjs` 双套状态同步，也不触碰闭源收费的 `@tiptap-pro`（\$249/月）或 `GPL-3.0` 包。
2. **`LoroDoc` 内部三区结构**：
   - `doc.getMap("doc")`：由 `LoroSyncPlugin` 与 `LoroUndoPlugin` 托管的母稿树（`Mod-z` 仅撤销当前作者自己的操作，不误撤远端沙盒同步）；
   - `doc.getMap("overrides")`：按 `ChannelId` 存放各渠道覆盖字段与 `baseFrontiers`（`doc.oplogFrontiers()`），确定性驱动 UI 的 **`Synced`（默认随母稿联动）** 与 **`Customized`（单端独立定制 + 一键 `Reset` 恢复联动）** 状态机；
   - `doc.getList("suggestions")`：常驻沙盒 `svc-agent` 自动补现场新图或润色文字时，用 `Loro` 稳定游标（`Cursor`）写入建议项，前端用原生 ProseMirror `Decoration.inline` + `Decoration.widget`（参考 `vercel/chatbot` Apache-2.0 实现）渲染 `Accept / Dismiss`，点 `Accept` 才执行单步 `tr` 落入正文。

### 2.3 扩展最小权限与四大渠道适配器排雷规格

- **Manifest V3 极小权限**：仅声明 `tabs`、`tabGroups`、`scripting`、`storage`、`cookies`、`notifications` 及精确创作者域名；**零 `<all_urls>`、零 `debugger`、零 `declarativeNetRequest` 全局改请求头、零系统剪贴板污染、零社交网站常驻悬浮球**（规避小红书扫描插件 DOM 风控警告）。
- **四大首批渠道核心积木组合**：
  - **`x-article`（X 长文）**：封面 `16:9` `DataTransfer` 喂入文件框 → 正文派发纯文本结构 `ClipboardEvent('paste', text/html)` 生成 `0..N-1` 块 → **按 `blockIndex` 从大到小倒序定位段落末尾逐张合成粘贴配图**，彻底消除上方段落索引漂移。
  - **`wechat-mp`（微信公众号）**：支持个人订阅号与认证号（绕开官方 API `48001` 与固定 IP `40164`）；掉线停在扫码页待扫完提取 URL 动态 `?token=` 自动接力；在微信标签页同源上下文**串行间隔 `>= 500ms`** 上传本地 `JPEG` 换取 `https://mmbiz.qpic.cn/...` 永久图链；行内 `style` 编译加外链转文末脚注后调原生 **`window.__MP_Editor_JSAPI__.invoke({ apiName: "mp_editor_set_content" })`** 写入并校验字数非空（规避开源正文空白 bug）；遇 **`200013`（`freq control`）或 `200003` 立即一票熔断禁重试**；后台绑定专职人员为「长期运营者」，日常扫码群发零打扰 `Lo` 的主管理员微信。
  - **`rednote`（小红书图文）**：过滤二维码尾页（`slideTexts` + Chromium `BarcodeDetector`）后，将全部 `4:5` 幻灯片/配图一次性装入单个 `DataTransfer` 喂入 `<input type="file" multiple>`，填入 `<= 20` 字短标题与合规改写摘要。
  - **`substack`（Substack 专栏）**：填入 Title 与 Subtitle（`lead`），向 ProseMirror 注入语义 HTML 与高清段落配图。

---

## 3. 英文多平台发布标杆研究与普通用户全流程 UI/UX 重设计

### 3.1 英文主流多平台产品的三条核心设计共识（及旧版 UX 病因）

对比 **Substack / Ghost**、**Buffer**（`Customize for each network`）、**Typefully**（跨平台编辑器 + `Realistic Preview`）与 **Publer / Postiz**：

1. **阶段分离（Substack / Ghost 法则）**：写作（`Write`）与多端分发包装（`Distribute`）是两种完全不同的注意力模式。旧版将「母稿编辑器 + 4 渠道清单 + 提交按钮 + 小红书窄预览」硬塞进同一屏右侧窄栏，既干扰写作，又让预览窄到无法审阅。
2. **默认联动、按需分叉、一键重置（Buffer / Typefully 法则）**：所有选中渠道默认处于 **`Synced`（随母稿自动变形联动）**——此时回母稿改错别字或换图，所有 `Synced` 渠道同步更新；仅当用户修改某渠道标题、点合规改写或剔除某张二维码图时，该渠道才变为 **`Customized`（单端定制）** 并随时可点 **`Reset`** 恢复联动。
3. **左改右看真预览 + 交接态闭环（Typefully / Publer 法则）**：绝不在界面上写「倒序贴图」「外链自动转脚注」等工程说明文字，而是直接给出各平台真实视觉预览（`Realistic Preview`）；且因浏览器扩展终点是打开各平台草稿箱，点击 `Prepare Drafts` 后必须切入清晰的**交接与逃生舱视图**（`Open Draft` / `Retry` + `Copy` / 发布后自动变 `Published · View Post`）。

### 3.2 普通用户行动全流程推演（5 步完整心智与异常分支）

```mermaid
flowchart LR
  S1["1. 纯净写稿 (Write)<br/>Substack 式单栏画布<br/>沙盒补图建议点 Accept/Dismiss"] --> S2["2. 切入分发 (Distribute)<br/>0ms 握手检测各端登录号<br/>顶栏渠道胶囊一眼看清异常"]
  S2 --> S3["3. 逐端微调与真预览<br/>X 保持 Synced 免改<br/>小红书剔二维码图+20字短标题<br/>微信串号点 Switch Account"]
  S3 --> S4["4. 顺序填草稿箱<br/>折叠进 ZuChiangMai 标签组<br/>单端失败不阻塞，原地 Retry/Copy"]
  S4 --> S5["5. 真人点发布与回执归档<br/>点 Open Draft 核对后亲手点发布<br/>扩展捕获正式 URL 自动签入 Pol"]
```

1. **第 1 步 · 专注定稿（`Write`）**：普通用户（讲者 `alice` 或运营 `bob`）从活动页进入 `zuchiangmai.com/post`，眼前只有干净的衬线体母稿纸张。若常驻沙盒刚从 `Archive` 配好新幻灯片，段间浮现柔和建议条，点 `Accept` 即落入正文；全程无任何平台报错或字数红字打扰。
2. **第 2 步 · 切入分发并识别账号/合规状态（点顶栏 `Distribute`）**：
   - *首次未装插件分支*：顶部提示安装 `ZuPost`，同时直接保留手工 `Copy` 按钮，绝不卡死。
   - *已装插件常态*：顶部横向排开渠道胶囊——`X Articles @zuchiangmai`（绿标 `Synced`，零操作即可发）、`RedNote @zuchiangmai`（蓝标 `Customized` 或待处理合规项）、`WeChat @alice_personal`（琥珀色 `Account` 警示：当前代表 `ZuChiangMai` 发布，但浏览器登的是个人号）。
3. **第 3 步 · 左改右看搞定差异渠道（`RedNote` / `WeChat`）**：
   - 点中 `RedNote`：左侧集中展示 `Short Title (19/20)`、`4:5` 幻灯片缩略格（第 4 张带二维码尾页已标 `QR Off` 剔除，不影响母稿）、点一下 `Adapt Copy` 将临床断言改为客观观察记录并附免责尾注；右侧同步渲染真实小红书手机卡片预览。
   - 点中 `WeChat`：点 `Switch Account` 在新标签页用运营者微信扫码后自动变绿；右侧预览直接看到行内排版与文末 `References [1]` 脚注。
4. **第 4 步 · 一键备齐草稿箱（点 `Prepare Drafts` → 进入 `Draft Delivery` 交接台）**：
   - 浏览器自动把新建的 3 个官方写稿页收进同一个 `ZuChiangMai` 标签组，按序填入图文。
   - 若某端因网页改版卡住（如 `Couldn’t upload figure 3.`），其余平台照常完成；失败行原地提供 **`Retry`** 与 **`Copy`**，10 秒手工粘贴即可兜底。
5. **第 5 步 · 真人终审发布与回执自动写回**：
   - 用户在交接台点 **`Open Draft`** 切到对应标签页，确认图文无误后亲手点平台原生「发布」。
   - 页面跳转到正式文章链接瞬间，扩展自动捕获 URL 传回 `Pol Post` 签入 `post/note`（`version: 3`），状态自动变为 **`Published · View Post`**。

---

## 4. 分阶段里程碑与验收标准

| 里程碑 | 仓库与模块 | 核心交付物 | 验收门槛 |
|---|---|---|---|
| **M1 · 契约解锁与海外双端跑通** | `zuchiangmai/zupost` 核心 + `pol` (`post/units.ts` v3, `Distribute` 工作台) | `ChannelId` 回执解锁、画幅裁切槽、WXT `SequentialRunner`、标签组收纳、回执捕获、**`x-article`**（倒序贴图）+ **`substack`** | 含标题、封面与 4 张配图的长文，点 `Prepare Drafts` `10s` 内落入 X Articles 与 Substack 草稿箱，点发布后正式链接自动写回 `Pol`。 |
| **M2 · 公众号、小红书与三道合规筛** | `zupost` (`wechat-mp`, `rednote`, `compliance`) + `pol/market/post` 单端覆盖与真预览 | **`wechat-mp`**（扫码接力、`500ms` 同源换 `mmbiz` 链、`__MP_Editor_JSAPI__`、`200013` 熔断）、**`rednote`**（`4:5` 多图直塞 + `20` 字标题）、词表 + `svc.ai` 改写 + 二维码图剔除 | 含外链、临床术语与二维码尾页的母稿，X 发完整原稿，公众号（个人号/认证号）与小红书零裂图、零违规词落入草稿箱。 |
| **M3 · `Tiptap + Loro` 协同与沙盒信箱** | `pol/market/post` (`loro-crdt`, `loro-prosemirror`) + `pol/packages/svc-agent` + `zupost` WSS | 母稿升级为 `LoroDoc` 同步 + `Decoration` 悬浮 `Accept/Dismiss` 建议层；`svc-agent` 签名 `PublishJob` 信箱唤醒扩展备草稿 | 新图入 `Archive` 后沙盒自动向母稿挂出补图建议且零覆盖人改文字；授权后沙盒可唤醒扩展备好草稿并弹通知待审。 |
| **M4 · 大文件流与音视频扩展** | `zupost` (`AssetRef.stream`, `video/audio` 适配器) + `pol/market/podcast` | 实现 `stream` 分块读取器；新增视频号、YouTube、B站与小宇宙播客适配器 | `100MB+` 视频与播客成片零内存溢出填入草稿台，`SequentialRunner` 内核零重构。 |
