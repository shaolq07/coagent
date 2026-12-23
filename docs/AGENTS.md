# 添加和配置 Agent

进入 **Agent 互联 → 添加 Agent**。在「Agent 目录」里搜索名称，点「添加」。新成员会加入当前草稿。核对勾选、共享范围和自动同步开关，保存互联组才会生效。已添加的成员显示在主页，可以分别勾选。

![添加 Agent 窗口，使用临时目录演示](directory.png)

## 专用接入

| 客户端 | 如何接入和验证 |
| --- | --- |
| [Cursor](https://cursor.com/docs/agent/hooks) | 启用同步或自动加载并保存后，在 Cursor 的 Hooks 设置中检查 CoAgent，重开本地单根工作区并新建会话。启动事件异步返回，首轮可能来不及加载。部分 CLI 不发送全部事件。也可按 [MCP 指南](https://cursor.com/docs/context/mcp) 主动查找记忆。 |
| [OpenCode](https://opencode.ai/docs/plugins/) | 允许 CoAgent 在用户配置目录的 `plugins/coagent.js` 写入本地服务插件，重启 OpenCode 的本地服务后提问。诊断时查看「连接检查」的最近回调。可选 [MCP 配置](https://opencode.ai/docs/mcp-servers/) 只用于主动调用工具。 |
| Codex、Claude Code、Antigravity、DeepSeek Harness | 已在主页预置。详见 [支持范围与首次授权](../README.md#支持范围)。 |

**Cursor 历史需要单独确认。** 勾选「导入已有记忆」后，在 **连接检查 → Cursor → 绑定历史目录**，确认 `~/.cursor/projects` 下的目录实际属于哪个项目，填入该项目的绝对路径，保存绑定。CoAgent 只读取绑定目录下兼容的 `agent-transcripts` 文本。切勿根据连字符自行猜测目录。解除绑定会清除该目录导入的索引，保留实时钩子记录。关闭历史导入会清除绑定，再开启时需要重新确认。

## 更多 MCP 客户端

如果你想在其他编辑器里接着一个项目做，先把该客户端和已有的 Agent 放进同一互联组。下面 16 个预设通过本机标准输入输出（stdio）接入 CoAgent。配置成功后，助手可以主动查询共享进展、记录决策、给同伴留言。**仅添加预设不会导入该客户端的聊天历史，也不会在新会话中自动加载记忆。**

## 第一次配置 MCP

1. 在 CoAgent 的客户端目录里添加目标客户端，选好互联组和共享范围并保存。未自动识别的客户端也可手动添加。检测结果只表示本机存在相关命令或配置路径。
2. 在 **连接检查** 对应成员下打开 **MCP 配置**。客户端能从项目目录启动服务时，可让 CoAgent 按工作目录匹配。若启动目录不稳定，可在生成配置时指定项目绝对路径。**固定了项目路径的服务只应在该项目中启用**，否则切换项目后可能仍会访问原项目的记忆。
3. 按下表配置本地服务器，建议命名为 `coagent`。生成内容中的 `command` 是程序路径，`args` 是按顺序传入的参数。保留原有服务器条目和参数边界，不要把本机路径或个人配置提交到仓库。
4. 在客户端检查启动命令、按需授权并打开新会话。输入「请调用 coagent_peers，告诉我互联组名称和可联系的同伴」。确认结果与 CoAgent 中的组一致，再进行写入。

## 各客户端的配置入口

名称链接指向厂商的配置文档。下表依据公开文档整理，实际可用性受客户端版本、系统、账号及管理员策略影响。未逐一进行真机联调。

| 客户端 | 配置位置和注意事项 |
| --- | --- |
| [Gemini CLI](https://geminicli.com/docs/tools/mcp-server/) | 将 `mcpServers` 合并到 `~/.gemini/settings.json`，用 `/mcp` 查看。适用于仍有权限的企业或旧版 API 用户。个人免费、Google AI Pro 和 Ultra 用户请按 [Google 的迁移说明](https://github.com/google-gemini/gemini-cli#gemini-cli) 使用 Antigravity。 |
| [GitHub Copilot（VS Code）](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) 和 [Copilot CLI](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference) | 在 VS Code 执行 `MCP: Add Server`，选择 stdio 和 Copilot Global。CLI 可用 `/mcp add`。两端可共用 `~/.copilot/mcp-config.json`，CoAgent 将其视为同一个成员。直接编辑时应在 `mcpServers.coagent` 设置 `type` 为 `stdio`，填写 `command`、`args` 和所需的 `tools` 列表。 |
| [Cline](https://docs.cline.bot/mcp/mcp-overview) | 在扩展中打开 MCP Servers → Configure → Configure MCP Servers，合并 JSON。CLI 默认读取 `~/.cline/data/settings/cline_mcp_settings.json`。 |
| [Kiro](https://kiro.dev/docs/mcp/) | 在项目的 [`.kiro/settings/mcp.json`](https://kiro.dev/docs/mcp/configuration/) 合并 JSON。保存后在 MCP Servers 面板检查连接。 |
| [TRAE IDE](https://docs.trae.cn/ide_add-mcp-servers) | 项目配置位于 `.trae/mcp.json`。选择本地任务，确认 `command` 路径不含空格。若路径有空格，可先把 CoAgent 放到无空格路径再生成配置。 |
| [Kimi Code CLI](https://www.kimi.com/code/docs/en/kimi-code-cli/customization/mcp.html) | 合并到仓库根目录的 `.kimi-code/mcp.json`。确认工作区可信后用 `/mcp` 查看，必要时执行 `/reload`。 |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/mcp/) | 合并到项目的 `.qwen/settings.json`。在交互会话核对命令并批准服务器，再用 `/mcp` 查看。 |
| [Qoder CLI](https://docs.qoder.com/cli/mcp-reference) | 合并到当前项目本机使用的 `.qoder/settings.local.json`。在受信任的目录中启动 Qoder CLI。 |
| [CodeBuddy IDE](https://www.codebuddy.ai/docs/ide/User-guide/MCP) | 从 Configure MCP 打开 `~/.codebuddy/mcp.json`，合并条目。用户配置可跨项目生效，注意核对工作目录。 |
| [Devin Local（Windsurf）](https://docs.devin.ai/desktop/devin-local/customizations) | 在 Local 3.6 及更新版本中，合并到项目的 [`.devin/mcp_config.local.json`](https://docs.devin.ai/cli/extensibility/mcp/configuration)。该预设面向本机 Devin Local 会话。 |
| [JetBrains AI Assistant](https://www.jetbrains.com/help/ai-assistant/mcp.html) | 打开 Settings → Tools → AI Assistant → Model Context Protocol，添加 STDIO 服务器，粘贴 JSON 并指定工作目录和当前项目，点击 Apply。 |
| [Zed Agent](https://zed.dev/docs/ai/mcp) | 在 Settings → AI → MCP Servers 选择 Add Server → Add Local Server。分别填写命令和参数。手动编辑时将服务器对象放在 `context_servers.coagent`。 |
| [goose](https://goose-docs.ai/docs/getting-started/using-extensions/) | 在 Extensions 中选择 Add custom extension，类型选 Standard IO。把命令和参数按顺序放入 Command，路径有空格时分别加引号。CLI 可使用 `goose configure`。 |
| [Amp](https://ampcode.com/docs/customize/mcp) | 编辑项目的 `.amp/settings.json`，在顶层键 `"amp.mcpServers"` 下添加名为 `coagent` 的对象。核对工作区的授权请求后启用。 |
| [Mistral Vibe Code CLI](https://docs.mistral.ai/vibe/code/cli/mcp-servers) | 在 [`~/.vibe/config.toml`](https://docs.mistral.ai/vibe/code/cli/configuration) 新增 `[[mcp_servers]]` 表，设置 `name = "coagent"`、`transport = "stdio"`，以 TOML 格式填写 `command` 和 `args`。 |
| [OpenHands Agent Canvas](https://docs.openhands.dev/openhands/usage/settings/mcp-settings) | 仅用于可直接运行本机命令的后端。在 Customize → MCP Servers 中添加 STDIO 服务器，Command Arguments 每行一个参数。测试连接、保存后开启新会话。 |

## 添加未收录的工具

选择 **添加 Agent → 自定义 MCP**，输入便于辨认的唯一名称。自定义成员必须支持启动本机 stdio 服务。保存组并复制该身份的配置。在接受 `mcpServers` 的客户端合并 JSON，使用表单的客户端则单独填写 `command` 和 `args`。不要把同一份配置复制给两个不同成员。

## 验证跨客户端交接

在同一项目里，先请助手 A 调用 `coagent_remember` 保存一条无敏感信息的决策，例如「演示版将导出格式定为 CSV」。再请助手 B 调用 `coagent_search` 搜索「导出格式」。如果能查到刚才的决策，就说明 B 可以读取 A 写入的记忆。交换角色再试一次，就能验证反向交接。

需要定向沟通时，先用 `coagent_peers` 取到同伴标识，再用 `coagent_send` 留言。接收方调用 `coagent_inbox` 可查看留言并标记送达。排队成功只说明已保存，接收方可能还没读到。客户端可能为工具名加上服务器前缀。

## 常见问题

- **服务器已连接但找不到记忆。** 检查双方是否属于同一互联组、组是否暂停、工作目录是否指向同一项目。远程开发、容器和云端运行环境未必能访问本机程序或本机数据库。
- **切换目录后仍看到旧项目。** 检查是否使用了固定项目路径或「全局共享」。更换安装目录后，也需在受影响的客户端更新程序路径。
- **如何停止共享。** 先在 CoAgent 暂停互联组或移出该成员，再删除客户端中手动配置的服务器。客户端可以自行启动 stdio 子进程，关闭 CoAgent 窗口不会移除这些配置。
- **隐私边界。** MCP 查询结果会进入发起调用的助手上下文，可能随请求发给该助手使用的模型服务。不要在共享记忆或留言中写入密钥和完整私密对话。

[Roo Code 已于 2026 年 5 月 15 日停止服务](https://github.com/RooCodeInc/Roo-Code)，[Continue 官方仓库已停止维护](https://github.com/continuedev/continue)。两者未列为当前预设。
