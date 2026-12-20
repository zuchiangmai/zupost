# AGENTS.md — zupost

`zupost`（远端 `zuchiangmai/zupost`）是独立的多平台内容发布浏览器扩展产品（基于 WXT + Manifest V3 + `Tiptap + Loro`），与 `zuchiangmai.com`（`pol` 及友城节点）**仅在身份（`did:zu` / 发布主体权限）与数据（`Archive` / `Vault` 素材库、`ZuTalk` 金句、`Replay` 回放、`Recap` 回顾稿、`Article` 文章、`Loro` 协同母稿、发布回执 `post/note`）两层打通**，充分发挥浏览器扩展的独立工作台（Studio Tab）、原生侧边栏（`chrome.sidePanel`）、本地免 OAuth 登录态复用与跨平台富媒体填稿能力。总体需求与架构契约以 [docs/PRD.md](docs/PRD.md) 为准。

## 版本边界与红线不变量

- **v1 海外全矩阵优先、v2 国内与音视频接口预留**：v1 完整实现海外长文与短帖/组图全平台（X 长文 `x-article`、X 帖子与串推 `x`、Substack 专栏与 Notes、Medium、LinkedIn 帖子/PDF 轮播与长文、Threads、Bluesky、Instagram 组图、Reddit、Farcaster）；微信公众号与小红书（含国内敏感词合规钩子 `PreflightHook`）及百兆音视频流（`AssetRef.stream`、`VideoWork / AudioWork`）在 v1 只保留干净接口，不写入 v1 界面与运行负担。
- **与 `zuchiangmai.com` 松耦合边界**：不在 `pol` 仓库堆砌第三方平台发布逻辑；`zupost` 仅通过标准身份会话与数据读取/回写接口访问城邦素材库、`Loro` 母稿同步与 `post/note` 发布回执。
- **草稿终点铁律（物理禁点公开发布）**：所有平台适配器只负责将标题、排版正文、串推分段与媒体填入目标平台草稿箱或待发布编辑框，严禁自动点击最终公开发布按钮，最终发布必须由真人确认点击。
- **本机凭据零外泄与最小权限**：严禁申请 `<all_urls>`、`debugger` 或全局 `declarativeNetRequest` 请求头篡改权限；严禁向任何服务器上传浏览器 Cookie 或 Session Token；严禁在第三方社交页面挂载常驻悬浮球污染用户正常浏览。
- **隐私、文案与零注释门禁**：严禁写入宿主机绝对路径、真实姓名、私人账号或 AI 署名（示例统一使用 `alice`、`bob` 与 `ZuChiangMai`）；用户可见界面文案以 Apple HIG 英文为基准；全部 `.ts` / `.tsx` 源码与测试保持零 `//`、`/* */` 注释及零 `as any` / `as unknown` / `as never` 类型逃逸。

## 目录结构

```text
docs/PRD.md             完整产品需求、zuchiangmai 数据身份桥、海外平台矩阵与扩展双形态 UX
src/contracts/          身份会话、城邦素材库项、Loro 母稿游标、多平台任务单与适配器强类型契约
src/core/               单队列顺序执行器、侧边栏/工作台状态、可插拔预检钩子与四类原子填稿积木
src/adapters/           海外平台薄适配器（x-article、x、substack、medium、linkedin、threads、bsky、instagram、reddit 等）
scripts/check-gates.ts  零注释与零类型逃逸静态门禁
test/                   契约校验与平台变形纯函数测试
```

## 验证门禁

```sh
npm run verify:static
npm test
```
