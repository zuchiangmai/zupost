# AGENTS.md — zupost

`zupost` 是与 `pol`（`zuchiangmai.com` 及友城节点）绑定的跨平台内容分发浏览器扩展仓库（基于 WXT 与 Manifest V3），负责将 `Pol Post` 母稿自动变形并填入 X Articles、微信公众号、Substack、小红书等官方创作者草稿箱。总体需求与架构契约以 [docs/PRD.md](docs/PRD.md) 为准。

## 红线与不变量

- **草稿终点铁律（物理禁点公开发布）**：所有平台适配器只负责将标题、排版正文与媒体填入目标平台草稿箱或未发布编辑页，代码中严禁编写自动点击最终公开发布或群发按钮的逻辑，发布动作必须由真人确认完成。
- **本机凭据零外泄与最小权限**：严禁申请 `<all_urls>`、`debugger` 或全局 `declarativeNetRequest` 请求头篡改权限；严禁向任何服务器回传浏览器 Cookie、Session Token 或原始网页 HTML；严禁在社交平台日常浏览页面挂载常驻悬浮球或篡改浏览器全局原型。
- **域名白名单硬鉴权**：`externally_connectable` 仅放行显式登记的城邦域名（`https://zuchiangmai.com/*`、`https://*.zuzalu.ink/*` 及本地开发 `http://127.0.0.1:*/*`）；来自服务端 `svc-agent` 的任务单必须校验授权签名且仅接受固定枚举动作，绝不执行动态脚本字符串。
- **公众号防风控红线**：微信页内同源传图强制串行且单张间隔 `>= 500ms`；一旦收到 `200013`（`freq control`）或 `200003` 立即熔断退出，严禁自动重试或后台定时轮询公众号私域数据。
- **隐私、文案与零注释门禁**：严禁写入宿主机绝对路径、真实姓名、私人账号或 AI 署名（示例统一使用 `alice`、`bob` 与 `ZuChiangMai`）；用户可见界面文案以 Apple HIG 英文为基准；全部 `.ts` / `.tsx` 源码与测试保持零 `//`、`/* */` 注释及零 `as any` / `as unknown` / `as never` 类型逃逸。

## 目录结构

```text
docs/PRD.md             完整产品需求、交互规范、平台排雷与分期路线图
src/contracts/          与 Pol 前端及 svc-agent 共享的强类型任务与适配器契约
src/core/               单队列顺序执行器、素材解析器、页面注入原子积木与合规预检词树
src/adapters/           各平台独立薄适配器（x-article、wechat-mp、substack、rednote）
scripts/check-gates.ts  零注释与零类型逃逸 AST/静态门禁
test/                   契约校验、合规词树与平台变形纯函数测试
```

## 验证门禁

```sh
npm run verify
```
