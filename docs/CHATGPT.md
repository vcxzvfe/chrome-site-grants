# 在 ChatGPT 中使用时窗

推荐使用 **ChatGPT 桌面端的本地对话**。本机插件通过标准输入输出（stdio）连接这台 Mac 上的服务，沿用 Chrome 扩展的授权和到期时间。无需建立公网入口，也无需把浏览器登录信息导入其他浏览器。网页内容会作为工具结果交给当前对话处理，授权前请检查页面上是否有隐私信息。

| 入口 | 工具范围 | 额外要求 |
| --- | --- | --- |
| ChatGPT 桌面端本地插件 | 8 个工具，写入还需扩展内的购物授权 | 客户端支持本地插件，当前对话使用本地执行器 |
| ChatGPT 网页版可选隧道 | 只读，包含连接状态、已授权标签页和页面读取 | 具备专用个人隔离环境、平台隧道和 ChatGPT 自定义 MCP 的使用权限 |

## 桌面端

先按 [主说明](../README.md) 安装并连接 Chrome 扩展。生成本地插件目录时，脚本会将已安装的运行依赖和 MCP 服务复制到 `dist/chatgpt/`，记录本机的 Node 路径。请使用 Node.js 22 或更新版本。构建不会修改 ChatGPT 或 Codex 设置，也不会上传插件。

```sh
cd ~/Dev/chrome-site-grants
node scripts/chatgpt-package.mjs
node --test tests/chatgpt.test.mjs
```

要将该目录列为本机插件来源，运行以下命令。它会登记一个本地来源，供共用本地配置的 ChatGPT 桌面端和 Codex 查找。

```sh
codex plugin marketplace add "$PWD/dist/chatgpt"
```

1. 在 ChatGPT 桌面端刷新插件目录，必要时重启应用。从 **Site Grants · 本机** 选择 **时窗 · Site Grants** 并安装。若客户端没有本地来源入口，请先核对客户端版本及工作区策略。
2. 新建本地对话，通过 `@` 选择时窗，先发「只调用 site_status 检查扩展连接，不读网页」。
3. 打开一个无敏感信息的测试页，在 Chrome 扩展里选择授权时长和范围。再让时窗列出可用标签页并读取测试页。撤销后，同一标签页的读取应该失败。
4. 若 Codex 已单独配置了相同的 stdio 服务，避免在同一环境重复启用两套工具。Claude Code 可独立使用同一 Chrome 授权。

本地插件只在支持本地执行的对话中工作。更新服务后重新构建，并在插件目录中更新本地安装。客户端会缓存副本。卸载时先移除插件，再运行 `codex plugin marketplace remove site-grants-local`。这些操作不修改 Chrome 里的授权。可查阅 [本地插件目录](https://developers.openai.com/plugins/build/plugins#how-local-marketplaces-work) 和 [桌面专用插件说明](https://developers.openai.com/plugins/deploy/desktop-only)。

## 网页版的可选只读连接

网页端不能直接运行 Mac 上的 stdio 命令。OpenAI 提供 [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)，通过主动建立的出站连接传送工具调用。这个项目不会自动开隧道，也不提供公开 HTTP 端口。

**只在访问者严格限定为本人时使用。** 隧道背后是同一个 Chrome 账号，其他能调用该连接的人也可能看见你的已授权内容。不要向团队发布或共享。若无法隔离到个人、没有自定义 MCP 权限或不想把页面交给远程会话，请只用本地插件。网页版的实际可用范围以 [OpenAI 的套餐和工作区权限说明](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) 为准。

1. 从 [平台隧道设置](https://platform.openai.com/settings/organization/tunnels) 获取官方客户端及专用隧道 ID。创建隧道需要管理权限，运行客户端需要使用权限。只关联已隔离的目标工作区。
2. 按官方说明用本机密钥管理器提供 `CONTROL_PLANE_API_KEY`，不要写入命令行、仓库或对话。将非密钥的隧道 ID 放入环境变量 `TUNNEL_ID`。
3. 确认本机已安装官方 `tunnel-client`，首次配置时选一个未使用的配置名。保持下列最后一条命令在前台运行。

```sh
cd ~/Dev/chrome-site-grants
tunnel-client init --sample sample_mcp_stdio_local \
  --profile site-grants-read-only --tunnel-id "${TUNNEL_ID:?需要专用隧道 ID}" \
  --mcp-command "$PWD/scripts/chatgpt-read-only.sh"
tunnel-client doctor --profile site-grants-read-only --explain
tunnel-client run --profile site-grants-read-only
```

4. 在 [ChatGPT 插件页](https://chatgpt.com/plugins) 的加号菜单中选 **Add custom MCP server**，选择 **Tunnel** 和刚才的专用隧道。检查身份和访问范围后再创建。发现的工具应该只有 `site_status`、`site_tabs`、`site_read`。若出现其他工具，停止客户端并检查配置。创建和测试流程见 [官方连接指南](https://developers.openai.com/plugins/deploy/connect-chatgpt)。
5. 用完按 Ctrl+C 停止前台客户端。长期停用时，在平台移除连接并撤销对应密钥。停止隧道不会自动撤销 Chrome 站点授权。

只读入口会清理发送到 MCP 子进程的环境变量，并固定传入 `--read-only`。本地测试覆盖插件和只读入口的 MCP 握手与工具列表，不代表真实 ChatGPT 账号已连接。
