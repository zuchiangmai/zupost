# PRD · ZuPost 跨平台内容发布扩展与母稿协同方案

- **仓库**：`zupost`（协同 `pol/market/post`、`pol/packages/contract`、`pol/packages/svc-agent`）
- **状态**：待 Lo 拍板
- **版本范围**：v1 聚焦图文长文（`article`）与短帖组图（`short`）；预留视频（`video`）、播客音频（`audio`）及服务器常驻沙盒（`svc-agent`）标准接口。

---

## 1. 背景与要解决的真实问题

线下分享或圆桌活动结束后，社区追求在 **2 小时内**将 `ZuTalk` 录音、`Archive` 幻灯片与现场照片整理为高质量图文稿并分发到多平台（同时供社区官方号传播与讲者本人账号展业）。当前纯服务端路线卡在三道现实障碍：

1. **平台接口封闭或高价严审**：微信公众号（对个人号与未认证号报 `48001` 封死草稿接口，对认证号强绑固定服务器出口 IP `40164`）、小红书、Substack 均无普适的开放长文发布接口；X 官方接口按量高价计费且必须提前由号主完成开发者 OAuth 绑定。
2. **普通网页剪贴板无法图文同贴**：X Articles（Draft.js）粘贴富文本 HTML 时强制剥除全部 `<img>` 标签；微信公众号（ProseMirror）粘贴跨域 `blob:` 必裂、粘贴大图 `base64` 必卡死、粘贴外部图链触发防盗链拦截，导致运营只能人工逐张存图贴图。
3. **跨平台体裁与审查尺度冲突**：同一篇长寿健康/前沿科技长稿原样直发 X 与 Substack 完全合规，但直发小红书与微信公众号会因医疗功效词、《广告法》极限词、外链或配图尾页二维码触发机器限流（仅自己可见）或退回。

### 产品目标（Goals）

- **零配置绑定城邦工作台**：安装 Chrome 扩展后，打开 `zuchiangmai.com/post`（及白名单友城域名）`0ms` 自动握手就绪，免输绑定码、免配 API 密钥、免催号主做后台 OAuth 授权。
- **一稿多态变形与一键填草稿箱**：一份 `Pol` 母稿自动变形成标准长文（X Articles / Substack）、微信内联样式加文末脚注（公众号）、`4:5` 幻灯片组图加短标题摘要（小红书），在 `10` 秒内自动将标题、封面与全部段落配图填入各平台官方草稿箱。
- **母稿原貌主权 + 国内端独立合规筛**：原始母稿 100% 保留专业术语与外链；仅针对小红书与公众号生成独立合规副本（高危词标红、客观科普口吻改写、配图二维码尾页剔除）。
- **面向未来的可扩展架构**：内核不缝合私有接口逆向与请求头篡改，用单一顺序填稿管道配合可组合能力积木；从第 1 天预留大文件流（`AssetRef.stream`）、音视频载荷（`video / audio`）及服务器常驻沙盒（`svc-agent`）同构任务接口。

### 明确不做（Non-Goals）

- **绝不自动点击最终「公开发布 / 群发」按钮**：所有自动化严格停在各平台草稿箱就绪态，最终发布点击必须由真人确认，杜绝误发事故与平台封号风控。
- **v1 不处理大体积视频与播客音频流**：仅在协议层预留 `video` / `audio` 与 `stream` 接口，不在 v1 引入扩展本地 IndexedDB 视频缓存库。
- **不替代服务端定时排期（`svc-social`）**：合上电脑后的夜间定时发帖与纯手机端短帖继续走 `Pol` 现有的 `svc-social` 服务端接口。
- **不在扩展内造第二个编辑器**：扩展右上角图标不提供弹窗写作框，所有编辑、预览、微调与回执查看唯一收敛在 `zuchiangmai.com/post`。

---

## 2. 锁定术语表（Locked Glossary）

| 规范英文术语 | 中文名称 | 对应代码符号 | 单一定位说明（禁止混用同义词） |
|---|---|---|---|
| **Manuscript** | 母稿 | `PostDraft` / `LoroDoc` | `Pol Post` 内的原始图文主文档，保留 100% 原始表达与外链 |
| **Channel** | 分发渠道 | `ChannelId` | 受控小写标识符（如 `x-article`、`wechat-mp`、`substack`、`rednote`） |
| **Channel Override** | 单端覆盖副本 | `ChannelOverride` | 仅作用于某一渠道的短标题、合规改写正文或剔除图列表，绝不反向覆盖母稿 |
| **Publish Job** | 发布任务单 | `PublishJob` | 发往扩展的标准任务结构，网页手点（`web`）与沙盒推送（`agent`）共用同一格式 |
| **Publish Work** | 内容载荷 | `PublishWork` | 判别联合类型：`article`、`short`、`video`（v2）、`audio`（v2） |
| **Asset Reference** | 素材句柄 | `AssetRef` | 以 `Pol` 内容哈希 `cid` 为主键的媒体引用（支持 `inline`、`url`、`stream`） |
| **Composer Runner** | 顺序填稿内核 | `SequentialRunner` | 扩展后台按顺序打开并聚焦目标写稿页执行填稿的单一调度器 |
| **Capability Brick** | 能力积木 | `src/core/bricks/*` | 供各渠道按需选用的原子函数（变形、传图、编辑器写入、节流风控） |
| **Composer Adapter** | 渠道适配器 | `ComposerAdapter` | 单个渠道的声明配置与积木编排文件（约 80–120 行） |
| **Compliance Shield** | 发前合规筛 | `ComplianceReport` | 针对国内渠道执行的本地词表扫描、AI 科普改写与图片二维码筛查 |
| **Escape Hatch** | 逃生舱 | `Retry` + `Copy` | 某渠道遇网页改版超时时，原地提供的单端重试与一键剪贴板手工粘贴兜底 |
| **Receipt** | 外部发布回执 | `ExternalReceipt` | 真人点发布后扩展捕获并自动回写进 `post/note` 签名记录的正式帖子 URL |

---

## 3. 用户角色与核心交互流程（UI/UX 规范）

### 3.1 两类核心用户

1. **讲者与内容创作者（如 `alice`）**：分享结束后在自己电脑 Chrome 打开认领后的活动母稿，浏览器平时已登录个人 X、个人订阅号或 Substack，希望点两次按钮就把图文塞进自己的各平台草稿箱。
2. **社区专职运营（如 `bob`）**：在运营电脑 Chrome 登录社区官方账号（已在公众号后台被加为「长期运营者」，免打扰主管理员微信），需要在单场活动后快速完成多端合规微调、草稿推送与传播回执归档。

### 3.2 渐进式交互与数据流转（3 步递进图）

**阶段一：打开页面零操作绑定与账号归属校验**
```mermaid
flowchart LR
  U["1. 用户打开 zuchiangmai.com/post"] --> W["2. 网页经 externally_connectable<br/>0ms 探测本地 zupost 扩展"]
  W --> C["3. 扩展只读检查各平台登录态<br/>返回当前登录名 (@zuchiangmai 等)<br/>若与当前城邦主体不符则标黄警示"]
```

**阶段二：单端变形预览、合规过筛与单队列填草稿**
```mermaid
flowchart LR
  U["1. 用户勾选渠道并审阅变形预览<br/>(小红书改 20 字短标题 / 一键合规改写)"] --> W["2. 生成同构 PublishJob<br/>经长连接 Port 内存直传图文"]
  W --> C["3. 扩展创建 ZuChiangMai Drafts 标签组<br/>按序打开写稿页调能力积木填入图文<br/>(每端约 3 秒 · 单端报错原地出 Copy 逃生舱)"]
```

**阶段三：真人终审发布与正式链接自动回填**
```mermaid
flowchart LR
  U["1. 用户点开已就绪的草稿标签页<br/>核对排版配图后亲手点「发布/扫码群发」"] --> W["2. 扩展监听到写稿页跳转为正式帖子 URL<br/>自动回传 {draftId, channel, url}"]
  W --> C["3. Pol Post 自动签名写入 post/note 回执<br/>供个人主页展示与 Echo 追踪互动"]
```

### 3.3 界面布局与 5 条防翻车 UX 准则

采用 **`Paper & Ink Civic`** 官方主题与 **Apple HIG 英文先行**文案规范（双语按需映射），采用 **左母稿主画布 + 右侧可收起 `Distribute` 一体栏**（平时写稿可收起右栏保持 100% 纯净单栏；点右上角 `Distribute` 展开右栏，上半部为渠道勾选清单，下半部为当前点击渠道的变形预览与单端覆盖编辑区）：

1. **拒绝黑盒盲推（所见即所得变形预览 + 单端局部覆盖）**：点击右侧清单中的 `RedNote`，下方立即展示抽出的 `4:5` 幻灯片缩略条、`20` 字短标题独立输入框（带字数计数 `19/20`，支持勾选剔除二维码尾图）及 `#话题` 摘要；点击 `WeChat` 立即展示内联样式与文末参考资料脚注预览。修改单端覆盖框绝不污染左侧原始母稿。
2. **账号错配强告警（Account Mismatch）**：左上角当前发布主体选为 `ZuChiangMai` 时，若扩展检测到浏览器当前登录的是个人号 `@ada_personal`，该行直接以琥珀色标出 `Account mismatch` 与 `[Switch ↗]`，拦截串号事故。
3. **平时 100% 休眠隐身（防小红书/抖音扫出插件 DOM 风控）**：绝不在任何第三方社交网站注入常驻 Content Script 或悬浮按钮（规避开源插件被小红书弹窗警告「请关闭风险插件」的通病）；仅在用户点击 `Push Drafts` 的数秒内对新建写稿页执行一次性注入。
4. **标签组折叠收纳（防铺满浏览器）**：一次推送 3–5 个平台时，扩展调用 `chrome.tabs.group` 将所有新建写稿页收拢进名为 `ZuChiangMai Drafts` 的彩色标签组，保持用户浏览器整洁。
5. **单端独立容错与原地逃生舱（零 F12 报错）**：某一平台因网页改版或滑块验证码超时，绝不阻塞其余已勾选平台，且重推时自动跳过已就绪平台防刷出重复草稿；失败行直接说人话（`Couldn’t upload slides.`）并原地并排提供 **`[Retry]` + `[Copy]`**，运营 10 秒手工粘贴即可兜底按时出稿。

---

## 4. 系统架构：单一填稿管道 + 四类可组合能力积木

### 4.1 为什么采用「单一写稿页管道 + 能力积木」而非缝合双引擎

放弃 `Wechatsync` 的后台私有 HTTP 接口逆向与 `declarativeNetRequest` 全局改请求头路线（避免污染用户正常打开的网页，也无需为小红书 `X-s` 或 X 动态交易签名持续逆向抓包）。全平台统一走 **「打开官方网页写稿台 → 按需调用 4 类原子能力积木填稿」**：

```mermaid
flowchart TB
  subgraph Pol["Pol 工作台与常驻沙盒"]
    WEB["zuchiangmai.com/post (WebPortSource)"]
    SAND["svc-agent 常驻沙盒 (AgentOutboxSource · v2)"]
  end

  subgraph Core["zupost 核心管道 (单一顺序内核)"]
    GATE["白名单鉴权网关 (externally_connectable + 签名校验)"]
    QUEUE["SequentialRunner (单队列顺序聚焦 + 标签组管理 + 幂等表)"]
    ASSET["AssetResolver (v1: inline/url 内存转 File | v2: stream 分块流)"]
    REC["ReceiptWatcher (捕获正式发布 URL 回写 Pol)"]
    GATE --> QUEUE --> ASSET --> REC
  end

  subgraph Bricks["四类共享原子能力积木 (src/core/bricks/)"]
    B1["1. 变形积木 (transform)<br/>标准HTML · 微信内联style+脚注 · 4:5组图摘要 · 串推切分"]
    B2["2. 传图积木 (media)<br/>文件框DataTransfer · 倒序按段粘贴 · 微信页内同源换链"]
    B3["3. 写入积木 (editor)<br/>合成富文本Paste · 微信原生__MP_Editor_JSAPI__ · 受控框填值"]
    B4["4. 风控积木 (pacing)<br/>扫码掉线接力 · 500ms串行节流 · 频控码一票熔断"]
  end

  subgraph Adapters["各渠道薄适配器 (src/adapters/* · 每端 ~100 行)"]
    AX["x-article.ts"]
    AW["wechat-mp.ts"]
    AS["substack.ts"]
    AR["rednote.ts"]
  end

  WEB & SAND --> GATE
  QUEUE --> Adapters
  Adapters --> B1 & B2 & B3 & B4
```

### 4.2 浏览器扩展权限极小化清单（Manifest V3）

- `permissions`: `["tabs", "tabGroups", "scripting", "storage", "cookies", "notifications"]`
  - **不申请** `<all_urls>`、**不申请** `debugger`（无浏览器顶部黄条警告）、**不申请** `declarativeNetRequest`（不篡改任何网页请求头）、**不读写**操作系统全局剪贴板。
- `host_permissions`: 仅限已接入创作者后台精确域名（`https://x.com/*`、`https://mp.weixin.qq.com/*`、`https://*.substack.com/*`、`https://creator.xiaohongshu.com/*`）。
- `externally_connectable.matches`: `["https://zuchiangmai.com/*", "https://*.zuzalu.ink/*", "http://127.0.0.1:*/*"]`。

### 4.3 与 `Pol` 主仓库的两处精确契约对齐

1. **放宽 `post/note` 回执渠道枚举**：将 `pol/market/post/src/units.ts` 中 `ReceiptBody.platform` 从固定 6 平台枚举升级为校验 `/^[a-z][a-z0-9-]{0,31}$/` 的 `ChannelId`，`receipts` 上限由 `10` 扩至 `30`，`postNotesUnit` `version` 升至 `3`（旧记录 100% 兼容）。
2. **按画幅比例跨渠道共享无损裁切图**：`MediaAttachment` 支持按 `AspectSlot`（`1:1`、`4:5`、`16:9`、`9:16`、`2.35:1`）索引裁切变体——用户在 `Post` 裁一次 `4:5` 图，Instagram 与小红书自动共用同一 `CID`。

---

## 5. 首批四大渠道适配器规格与专项排雷

| 渠道 (`ChannelId`) | 选用的能力积木组合 | 关键实现路径与专项防坑规则 |
|---|---|---|
| **`x-article`**<br/>(X 长文) | 标准 HTML + 封面文件框 + 合成 Paste 正文 + **倒序按段贴图** | 1. 首图（优先 `16:9`）经 `DataTransfer` 喂入封面 `<input type="file">`；<br/>2. 向 Draft.js 正文框派发内存 `ClipboardEvent('paste', text/html)` 一次性生成 `0..N-1` 个 `div[data-block="true"]`；<br/>3. **按 `blockIndex` 从大到小倒序定位段落末尾**，逐张构造单图 `DataTransfer(File)` 派发合成 `paste` 并等待 `<img>` 挂载，保证上方未插段落索引零漂移。 |
| **`wechat-mp`**<br/>(微信公众号) | 微信行内 `style` 编译器 + 外链转脚注 + 扫码动态 `token` 接力 + **页内同源 `500ms` 串行换链** + **`__MP_Editor_JSAPI__` 原生写入** + **`200013` 一票熔断** | 1. **突破 `48001` 限制**：不走官方 Open API，个人订阅号与企业认证号通吃；<br/>2. **扫码接力**：打开 `mp.weixin.qq.com` 检测 URL 是否含有效 `?token=`，掉线则停在扫码页，用户扫完自动提取新 `token` 继续填稿；<br/>3. **页内同源换链（零裂图、零改头）**：在已打开的微信标签页同源上下文中，将每张本地 `JPEG` 串行（**强制每张间隔 `>= 500ms`**）上传至该号素材接口换取 `https://mmbiz.qpic.cn/...` 永久链接，首图同步进入最近图片库；<br/>4. **防正文空白（规避开源 #250 事故）**：将替换好 `mmbiz` 图链且带内联 `style` 的 HTML 优先通过微信编辑器原生 `window.__MP_Editor_JSAPI__.invoke({ apiName: "mp_editor_set_content" })` 写入并校验字数非空，首条外链自动填入「原文链接」；<br/>5. **铁律熔断与分权**：一旦接口返回 `200013`（`freq control`）或 `200003` **立即停止一切请求并禁止自动重试**；社区公众号后台将专职运营加为「长期运营者」，日常扫码与群发二次确认零打扰主管理员微信。 |
| **`rednote`**<br/>(小红书图文) | 抽 `4:5` 组图 + `20` 字短标题 + 千字纯文本摘要 + 多文件框一次直塞 | 打开 `creator.xiaohongshu.com/publish/publish` 切至「上传图文」，将过滤掉二维码尾页后的全部 `4:5` 幻灯片/配图一次性装入单个 `DataTransfer` 喂给 `<input type="file" multiple>`，填入 `<= 20` 字覆盖短标题、分段摘要与 `#话题`。 |
| **`substack`**<br/>(Substack 专栏) | 标准 HTML + 受控框填标题与 Subtitle + ProseMirror 图文注入 | 打开专栏后台 `/publish/post`，填入 Title 与 Subtitle（`lead`），向 ProseMirror 注入语义 HTML 并按段落位置插入高清配图。 |

---

## 6. 国内平台（小红书 / 公众号）三道发前防审查护栏

针对长寿健康、临床指标与社区活动内容，在**保持母稿 100% 原始表达不阉割**的前提下，勾选 `rednote` 或 `wechat-mp` 时自动在前端运行三道发前护栏，结果仅写入 `overrides[channel]`：

1. **第一道 · 本地 `0ms` 分平台高危词树扫描（`src/core/compliance.ts`）**
   - **医疗功效与身份红线**：`治疗`、`治愈`、`根治`、`降血糖`、`降血压`、`抗癌`、`逆转衰老`、`处方`、`诊所接诊`（非公立三甲认证号严禁诊疗断言）；
   - **《广告法》极限词**：`第一`、`最好`、`最强`、`顶级`、`首个`、`极致`、`100%`；
   - **站外导流词与谐音暗语**（小红书最高危）：`微信`、`公众号`、`二维码`、`私信领`、`购买`、`http://`、`https://` 及平台重点打击的 `加V`、`卫星`、`薇信` 等变体暗语；
   - **涉敏金融词**：`加密货币`、`USDT`、`Token`、`去中心化`。
   - 命中词在右侧预览面板即时高亮计数，阻止带雷盲推。
2. **第二道 · 一键「客观文献科普口吻」改写 + 标准免责尾注（调用城邦 `svc.ai`）**
   - 点击单端预览区的 `Adapt Copy`，由 `svc.ai` 将诊疗承诺句式改写为客观循证观察/个人生活方式记录（如「餐后血糖曲线与代谢指标的日常观察记录」），自动剥离国内副本中的站外报名链接，并在健康类文末自动追加合规免责声明（*「注：本文仅作前沿文献与个人生活方式交流参考，不构成任何医疗诊断或治疗建议。」*）。
3. **第三道 · 配图二维码与外链尾页自动筛查（防后台图片 OCR 幽灵限流）**
   - 结合 `Pol` 幻灯片已提取的 `slideTexts` 与 Chromium 原生 `new BarcodeDetector({ formats: ["qr_code"] })` 扫描配图：一旦检出某张 PPT 尾页或海报含二维码或外部网址，在小红书/公众号预览图条上标出琥珀色 `QR / Link` 标签并支持一键从该渠道剔除该图。

---

## 7. 母稿人机协同与服务器常驻沙盒（`svc-agent`）打通设计

### 7.1 母稿协同编辑：100% 复用万星级宽松开源方案（零自造锁）

`Pol Post` 编辑器已基于 `@tiptap/react`（ProseMirror）。针对服务器常驻沙盒 Agent 在后台自动补现场新图、润色初稿且绝不冲掉人类已改文字的需求，不自造任何「段落锁」，也不引入闭源收费的 `@tiptap-pro`（\$249/月）或 `GPL-3.0` 传染协议包，直接组合以下成熟宽松开源底座：

1. **多端与沙盒实时无损同步底座**：使用 `Tiptap` 官方开源 `@tiptap/extension-collaboration` 绑定 **[`yjs/yjs`](https://github.com/yjs/yjs)（`23.2k ⭐`，MIT）** 或工作区上游规范首选的 **[`loro-dev/loro`](https://github.com/loro-dev/loro) + `loro-prosemirror`（`6.3k ⭐`，MIT）**。将活动工作母稿从纯单机 `local("post/draft")` 升级为同步 CRDT 文档，服务器沙盒作为无头节点读取快照并提交增量分支，字符级自动合并不丢字。
2. **AI 修订建议与红绿对比交互**：直接复用 **[`vercel/chatbot`](https://github.com/vercel/chatbot) `lib/editor/{suggestions.tsx, diff.js}`（`21.1k ⭐`，Apache-2.0）** 的原生 ProseMirror 方案：
   - 沙盒 Agent 的改句与补图建议**先不直接篡改正文节点**，而是生成结构化建议锚定在对应块上，前端通过 ProseMirror 原生 **`Decoration.inline`（高亮区间）+ `Decoration.widget`（悬浮 `Accept / Reject` 按钮）** 渲染；
   - 用户点击 `Accept` 时才执行单步 `tr.replaceWith` 落入文档，点击 `Reject` 直接移除装饰层，人类正在输入的光标与历史栈全程零干扰。

### 7.2 扩展与服务器常驻沙盒的安全联动边界

- **同构任务信箱（Signed Outbox）**：未来 `svc-agent` 常驻沙盒自动整稿或预生成各端合规副本后，向城邦信箱投递带授权签名的 `PublishJob`（`origin: "agent"`）；运营电脑开着浏览器时，`zupost` 经出站 `WSS` 收到任务单并本地验签通过后，可在后台提前备好草稿箱并弹桌面通知请真人审阅点发布。
- **三条客户端硬护栏**：① 拒绝透传裸 `CDP`（`chrome.debugger`），仅解析严格校验的 `PublishJob` 数据结构；② 严禁对微信公众号下发后台定时爬阅读量任务（防触发 `200003 / 200013` 连累主号）；③ 无论 `origin` 是 `web` 还是 `agent`，终点永远停在草稿箱。

---

## 8. 分阶段里程碑与验收标准

| 里程碑 | 仓库与模块范围 | 核心交付物 | 验收门槛 |
|---|---|---|---|
| **M1 · 独立建仓、契约解锁与海外双端跑通** | `zupost` 核心 + `pol` (`contract`, `post/units.ts`, `post` Distribute 栏) | 1. `pol` 放宽 `ChannelId` 回执与画幅变体槽；<br/>2. `zupost` WXT 单队列内核、标签组收纳、逃生舱与 URL 回执回写；<br/>3. **`x-article`**（倒序贴图）+ **`substack`** 适配器。 | 含标题、封面与 4 张段落配图的长文，在 `zuchiangmai.com/post` 点一次按钮 `10s` 内完整落入 X Articles 与 Substack 草稿箱，点发布后正式链接自动写回 `Pol`。 |
| **M2 · 公众号、小红书与国内三道合规筛** | `zupost` (`wechat-mp`, `rednote`, `compliance`) + `pol/market/post` 单端覆盖预览 UI | 1. **`wechat-mp`**（扫码接力、`500ms` 同源换 `mmbiz` 链、内联样式+脚注、`__MP_Editor_JSAPI__`、`200013` 熔断）；<br/>2. **`rednote`**（`4:5` 组图多文件直塞 + `20` 字短标题）；<br/>3. 本地词表标红 + `svc.ai` 科普改写 + `BarcodeDetector` 二维码尾图剔除。 | 同一篇含外链、临床术语与二维码尾页的长寿圆桌母稿，母稿原样发 X，国内副本零裂图、零外链违规落入公众号（个人号/企业号均通）与小红书草稿箱。 |
| **M3 · 母稿协同建议与常驻沙盒信箱** | `pol/market/post` (Tiptap 协同) + `pol/packages/svc-agent` + `zupost` WSS 客户端 | 1. 活动母稿接入 `Yjs / Loro` 同步 + `Decoration` 悬浮 `Accept/Reject` 建议层；<br/>2. `svc-agent` 签名任务信箱唤醒 `zupost` 自动备草稿与桌面通知。 | 新照片入 `Archive` 后，沙盒自动向母稿挂出补图建议且不覆盖人正改的段落；授权后沙盒可推送 `PublishJob` 唤醒本机扩展备齐多端草稿。 |
| **M4 · 大文件流与音视频全格式扩展** | `zupost` (`AssetRef.stream`, `video/audio` 适配器) + `pol/market/podcast` | 实现 `AssetRef` 的 `stream` 分块流读取器；新增微信视频号、YouTube、B站视频适配器与小宇宙播客单集适配器。 | `100MB+` 访谈视频与 `Podcasts` 剪辑成片可零内存溢出填入视频号与小宇宙草稿台，核心 `SequentialRunner` 零重构。 |
