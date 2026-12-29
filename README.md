# 时窗 · Site Grants

在这台 Mac 已登录的 Chrome 中，按网站和时长向本机 MCP 客户端授权。无需把登录状态迁到其他浏览器。授权默认关闭，扩展内没有逐步确认框。

## 首次使用

1. 在日常 Chrome 的地址栏输入 `chrome://extensions/`。开启**开发者模式**，点**加载已解压的扩展程序**。在文件选择框按 ⇧⌘G，粘贴 `~/Dev/chrome-site-grants/extension`，选择这个文件夹。只在一个 Chrome 个人资料里安装。请保留此目录。
2. 在工具栏的拼图菜单里固定**时窗**。打开待操作的 HTTPS 网站，再点时窗。右上角应显示「主机在线」。初次安装后若离线，点「重连」。
3. 选择「浏览与搜索」或「浏览与加购」，再选 24、48、72 小时、1 周、2 周或 1 个月。按钮会预告到期时间。点击后按 Chrome 提示确认所选网站权限。授权可以提前撤销，也可重新选择时长覆盖旧授权。
4. 在 Claude Code 新会话中使用 `site-grants`。在支持本地对话的 ChatGPT 桌面端或 Codex 中选择「时窗 · Site Grants」。若使用中的客户端未发现插件，请重开客户端，见 [ChatGPT 接入](docs/CHATGPT.md)。

首次检查可以说「只用时窗的 site_status 检查授权和连接，再用 site_tabs 列出可操作标签。先不要读网页。」

### 淘宝

在淘宝首页打开时窗，展开「同时授权其他购物网站」。按需要勾选 `s.taobao.com`（搜索）、`item.taobao.com` 和 `detail.tmall.com`（商品）、`cart.taobao.com`（核对购物车）。只对勾选的商品域名开放选规格和加购。选择「浏览与加购」后可以一次确认这一组域名。别的子域名不会自动获得授权。

查价和库存仍遵守本机 `price` 规则。加购前先核对购物车、商品编号、规格与数量。版本 0.1 只能读取当前数量，不能修改数量。缺少可辨识规格、数量不明、遮挡或页面变化时可能无法加购。点击成功仅表示派发了点击事件，需另行检查购物车。对同一商品，60 秒内拦截重复尝试。遇到登录、滑块、验证或明确拒绝时停止，交由用户处理。

**实测范围**　使用隔离的 Chrome for Testing 和离线仿真页面。测试配置预授予了 `.test` 域名权限。真实 Chrome 的权限框、淘宝线上 DOM 和实际购物车结果需要另行验证。[审查与验证记录](docs/REVIEW.md)

## 有效期和信任范围

- 授权精确到 HTTPS 主机名和标准端口，覆盖该域名下所有普通标签页，包括之后新开的标签。每次调用都核对本机时间和 Chrome 权限。1 周和 2 周分别为 168、336 小时。1 个月按本地日历推算，月底取下月最后一天。Chrome 休眠可能延迟清理，过期后工具立即拒绝。
- 扩展只有弹窗可以发放或更新授权。Chrome 站点权限、扩展限时授权、MCP 客户端确认各自独立。时窗不会修改官方 Claude 扩展，不能取消客户端、组织或网站自己的限制。隐身窗口不可用。
- 授权由这台 Mac 同一系统用户下能访问私有套接字的**所有本地进程共享**，没有按会话或模型隔离。只在可信的个人设备和项目中使用。Claude Code 的 8 项具名工具免询问规则持续生效，时窗对页面的访问仍逐次核查有效期。不要在不可信项目里运行同名 MCP 服务。关闭客户端免询问的命令见下方。
- Chrome [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) 只接受指定扩展 ID。本机目录权限 0700、Unix 套接字 0600。没有监听 TCP 或自动开启远程隧道。扩展保存域名、范围、令牌、时间及短期防重复记录。页面快照仅保留在内存，最多五分钟。
- 工具不导出 Cookie 或登录资料。**可见页面文本会作为工具结果进入所选模型的会话**，过滤不能保证遮住每项个人信息。请勿授权敏感网站。只在你信任的网站操作，普通链接和网站自己的脚本也可能有副作用。撤销无法收回已发出的请求或已发送给客户端的内容。

## 工具

| 名称 | 用途 |
| --- | --- |
| `site_status`、`site_tabs` | 查询连接、有效授权及其标签页 |
| `site_read` | 读取当前视口摘要、链接、商品规格和单次快照 |
| `site_scroll` | 上下滚动，之后重新读取 |
| `site_search`、`site_follow` | 依据快照搜索、打开已识别链接 |
| `site_variant`、`site_add_to_cart` | 仅在已授权的商品页选择规格或尝试一次加购 |

操作时先读取对应标签，每次导航、选规格、滚动、续期后都需要重读。没有通用脚本、任意点击、输入凭据、下单或支付工具。若权限或页面不满足条件，请勿自动重试。

## 本机部署与检查

此项目支持 macOS、Node.js 22+ 与 Chrome。初次部署执行以下命令。在本机已经注册过的项目上，无需重复添加 MCP 或插件。

```sh
cd ~/Dev/chrome-site-grants
npm ci --ignore-scripts
npm run install:host
claude mcp add --scope user --transport stdio site-grants -- "$(command -v node)" "$PWD/src/mcp.mjs"
node scripts/chatgpt-package.mjs
codex plugin marketplace add "$PWD/dist/chatgpt"
codex plugin add site-grants@site-grants-local
```

[Claude Code 的工具权限规则](https://code.claude.com/docs/en/permissions) 可用 `node scripts/claude-tools.mjs --enable` 仅登记上述八个工具。此命令要求现有的标准 JSON 用户设置和已注册的本地 MCP。不会授予域名，也不会改动其他工具。`--check` 只打印匹配数量，`--remove` 移除这八项。

```sh
npm run doctor
node scripts/check-plugin.mjs
npm test
npm run test:browser
```

`registered` 表示 Chrome 已登记本机桥，`connected` 表示扩展已连接。检查程序不会读取网页。测试使用临时独立配置，可用 `CHROMIUM` 指定 Chrome for Testing 的可执行文件。更新扩展代码后，在 Chrome 扩展页点「重新加载」并复查授权。移动源码或更新 Node 后需重新运行主机安装。更新客户端副本时，重新构建并更新本地插件。

## 停用和卸载

可先在时窗弹窗中选择「全部撤销」并确认，随后在 Chrome 扩展管理页移除时窗。下面命令仅用于移除相关客户端和主机。若另有 Claude 规则文件 `~/.claude/rules/taobao-browser.md`，请一并检查其中的时窗偏好。

```sh
cd ~/Dev/chrome-site-grants
node scripts/claude-tools.mjs --remove
claude mcp remove site-grants -s user
codex plugin remove site-grants@site-grants-local
codex plugin marketplace remove site-grants-local
node scripts/install-host.mjs --remove
```
