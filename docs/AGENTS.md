# 添加和配置 Agent（v0.3.0）

1. 在 **Agent 互联 → 添加 Agent** 搜索工具。把要交接工作的两个成员放进同一组。检测结果只说明本机存在相关命令或目录。
2. 开启 **自动加载上下文**，核对成员、范围和即将修改的文件，再保存互联组。只允许某些项目参与时选「指定目录」，每行填一个项目根目录的绝对路径。
3. 按 **连接检查** 的提示完成首次信任或授权，重启客户端，在同一项目新建会话。直接问「上次的决定是什么」，无需另写检索命令。下方列出了仍需手动处理的客户端。

**从旧版升级**时，在「Agent 互联」选择原有组，点击「重新配置」并核对文件。若 Zed 或 goose 已手动添加名为 `coagent` 的服务，请先确认用途并处理重名，CoAgent 会保留原配置。

**三个开关分别控制读取和写入。** 自动加载会在会话启动或首轮提问时提供同组其他成员的记忆摘录。持续同步决定哪些新提问和回复写回 CoAgent。导入已有记忆只读取下表六个客户端能识别的本地历史。仅同步提问的客户端也能读取同组其他成员的回复。

![添加 Agent 窗口，使用临时目录演示](directory.png)

## 6 个可导入历史的客户端

| 客户端 | 如何接入和验证 |
| --- | --- |
| [Cursor](https://cursor.com/docs/agent/hooks) | 在 Hooks 设置中检查 CoAgent，重开本地单根工作区并新建会话。可同步提问和回复。启动事件异步返回，首轮可能来不及加载。部分 CLI 不发送全部事件。也可按 [MCP 指南](https://cursor.com/docs/context/mcp) 主动查找记忆。 |
| [OpenCode](https://opencode.ai/docs/plugins/) | 允许 CoAgent 在用户配置目录的 `plugins/coagent.js` 写入插件，重启 OpenCode 本地服务。可同步提问和回复。可选 [MCP 配置](https://opencode.ai/docs/mcp-servers/) 供主动调用工具。 |
| [Codex](https://learn.chatgpt.com/docs/hooks) | 在 `/hooks` 或设置中审核 CoAgent 钩子，再新建会话。可同步提问和最终回复。 |
| [Claude Code](https://code.claude.com/docs/en/hooks) | 重新打开客户端，用 `/hooks` 检查。可同步提问和最终回复，导入时也会检查能确认项目归属的[自动记忆](https://code.claude.com/docs/en/memory)。 |
| [Antigravity](https://antigravity.google/docs/hooks/) | 需支持会话钩子的版本。重新打开工作区并新建会话。结束事件可提供提问，回复依赖兼容日志。 |
| [DeepSeek Harness](https://deepseek-harness.github.io/deepseek-harness/reference/cookbook/extension-cookbook) | 按「连接检查」提示为对应配置安装匹配的 `dsh-hooks-codex` 插件并带补丁启动。回复依赖兼容日志。 |

**Cursor 历史需要单独确认。** 勾选「导入已有记忆」后，在 **连接检查 → Cursor → 绑定历史目录**，确认 `~/.cursor/projects` 下的目录实际属于哪个项目，填入该项目的绝对路径，保存绑定。CoAgent 只读取绑定目录下兼容的 `agent-transcripts` 文本。切勿根据连字符自行猜测目录。解除绑定会清除该目录导入的索引，保留实时钩子记录。关闭历史导入会清除绑定，再开启时需要重新确认。

## 13 个通过钩子或插件自动加载的客户端

这些客户端由 CoAgent 配置会话钩子或首轮插件，**自动加载无需复制 MCP 配置**。允许执行本地命令后才会生效。表中回写能力指开启「持续同步」后的可见文本，不含接入前的历史。

| 客户端 | 可回写 | 适用范围和首次操作 |
| --- | --- | --- |
| [Gemini CLI](https://geminicli.com/docs/hooks/reference/) | 提问、回复 | 需仍有权限的账号。启用钩子，重开会话用 `/hooks` 核对。 |
| [GitHub Copilot](https://docs.github.com/en/copilot/reference/hooks-reference) | 提问 | 面向读取 `~/.copilot/hooks/` 的本地会话，Windows 需 PowerShell 7。允许沙箱访问 CoAgent，重开会话。云端作业不在此范围。 |
| [Cline CLI](https://docs.cline.bot/customization/plugins) | 提问、回复 | 重启支持插件的 CLI。首轮运行前加载，回合结束后回写。VS Code、JetBrains 扩展另用下方 MCP 步骤。 |
| [Kiro](https://kiro.dev/docs/hooks/) | 提问 | IDE 需选「指定目录」，在工作区根目录生成 `.kiro/hooks/coagent.json`。CLI V3 也可用项目钩子，其他共享范围使用用户级钩子。 |
| [TRAE 中国版](https://docs.trae.cn/ide_hook-configuration-reference) | 提问、回复 | 在 [Hook 设置](https://docs.trae.cn/ide_automate-actions-with-hooks)中启用全局钩子，打开本地单根工作区。 |
| [Kimi Code CLI](https://www.kimi.com/code/docs/en/kimi-code-cli/customization/hooks.html) | 提问、回复 | 在支持钩子的新版 CLI 打开本地项目，排除 Web 版和远程工作区。 |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/) | 提问、回复 | 需支持命令参数数组的版本。检查 `/hooks` 并新建会话。 |
| [Qoder CLI](https://docs.qoder.com/cli/hooks) | 提问、回复 | 需支持命令参数数组的版本，确认已加载用户级配置并新建会话。 |
| [CodeBuddy IDE](https://www.codebuddy.ai/docs/ide/Features/hooks) | 提问 | 检查 Hook 设置。若未生效，查看项目设置是否覆盖了用户配置。 |
| [Devin Local](https://docs.devin.ai/cli/extensibility/hooks/lifecycle-hooks) | 提问 | 重启本地会话，检查 `/hooks`。与 TRAE 一样，应避免再导入 Claude 的同名钩子。 |
| [Amp CLI](https://ampcode.com/docs/customize/plugins) | 提问、回复 | 重启本地 CLI 或运行 `thread: reload configuration`，在项目中提问时加载。 |
| [Mistral Vibe Code CLI](https://docs.mistral.ai/vibe/code/cli/hooks) | 提问、回复 | 在新版 CLI 检查 `/hooks`，限主会话。Windows 需 PowerShell。 |
| [OpenHands Agent Canvas](https://docs.openhands.dev/openhands/usage/customization/hooks) | 提问 | 限本机后端。选「指定目录」并填写实际的 Working folder，确认 `.openhands/hooks.json` 后新建会话。 |

## 3 个由模型决定是否检索的客户端

开启「自动加载上下文」后，CoAgent 会添加首轮检索提示。模型是否调用工具取决于客户端权限、工作目录和模型行为。三者均不自动回写对话或导入历史。

| 客户端 | CoAgent 会做什么 | 用户首次需要做什么 |
| --- | --- | --- |
| [Zed Agent](https://zed.dev/docs/ai/instructions) | 注册 MCP 服务，更新 Zed 个人指令。 | 使用 Zed 内置 Agent 并允许调用工具。 |
| [goose](https://goose-docs.ai/docs/guides/context-engineering/using-goosehints/) | 注册本地 MCP 扩展，更新个人 `.goosehints`。 | 启用 Developer 扩展，从项目目录启动。 |
| [JetBrains AI Assistant](https://www.jetbrains.com/help/ai-assistant/configure-project-rules.html) | 只在「指定目录」生成 `.aiassistant/rules/coagent.md` 检索规则。 | 按下方步骤添加 MCP，并将该项目规则设为 Always。 |

## 补充配置 MCP 和自定义工具

自定义客户端需手动注册 MCP，调用工具时才能读写记忆，无法自动加载、同步对话或导入历史。以下步骤也适用于 JetBrains，或希望额外提供搜索、笔记及留言工具的成员。已有自动注册的服务时请勿重复添加。

1. 未收录的工具可用 **添加 Agent → 自定义 MCP**，输入唯一名称，保存互联组。客户端需要能启动本机 stdio 服务。每个成员使用自己的配置。
2. 在 **连接检查** 对应成员下打开 **MCP 配置**。客户端能从项目目录启动服务时，可让 CoAgent 按工作目录匹配。若启动目录不稳定，可在生成配置时指定项目绝对路径。**固定了项目路径的服务只应在该项目中启用**，否则切换项目后可能仍会访问原项目的记忆。
3. 按下表配置本地服务器，建议命名为 `coagent`。生成内容中的 `command` 是程序路径，`args` 是按顺序传入的参数。保留原有服务器条目和参数边界，不要把本机路径或个人配置提交到仓库。
4. 在客户端检查启动命令、按需授权并打开新会话。输入「请调用 coagent_peers，告诉我互联组名称和可联系的同伴」。确认结果与 CoAgent 中的组一致，再进行写入。

### 手动配置参考

名称链接指向厂商的 MCP 配置文档。具体入口受客户端版本、系统、账号和管理员策略影响。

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

## 验证跨客户端交接

**自动加载。** 在 A 的项目里完成一轮对话，先确认「共享记忆」中有一条易辨认的记录。再从 B 的同一项目新建会话，询问该记录。检查「连接检查」的实际回调和时间。「已返回上下文」表示 CoAgent 已向客户端返回摘录，不能保证模型采纳。预览只检查本地索引。

**MCP 工具。** 若两端都启用了 MCP，可以单独验证读写和留言。

在同一项目里，先请助手 A 调用 `coagent_remember` 保存一条无敏感信息的决策，例如「演示版将导出格式定为 CSV」。再请助手 B 调用 `coagent_search` 搜索「导出格式」。如果能查到刚才的决策，就说明 B 可以读取 A 写入的记忆。交换角色再试一次，就能验证反向交接。

需要定向沟通时，先用 `coagent_peers` 取到同伴标识，再用 `coagent_send` 留言。接收方调用 `coagent_inbox` 可查看留言并标记送达。排队成功只说明已保存，接收方可能还没读到。客户端可能为工具名加上服务器前缀。

## 常见问题

- **服务器已连接但找不到记忆。** 检查双方是否属于同一互联组、组是否暂停、工作目录是否指向同一项目。远程开发、容器和云端运行环境未必能访问本机程序或本机数据库。
- **切换目录后仍看到旧项目。** 检查是否使用了固定项目路径或「全局共享」。更换安装目录后，也需在受影响的客户端更新程序路径。
- **如何停止共享。** 先在 CoAgent 暂停互联组或移出该成员，再删除客户端中手动配置的服务器。客户端可以自行启动 stdio 子进程，关闭 CoAgent 窗口不会移除这些配置。
- **隐私边界。** 自动加载的摘录和 MCP 查询结果会进入助手上下文，可能随请求发给该助手使用的模型服务。不要在共享记忆或留言中写入密钥和完整私密对话。
- **哪些配置不能提交。** 生成的项目钩子可能包含程序和用户目录的绝对路径。提交代码前请检查项目中的配置、规则及备份，避免把本机路径和共享设置带给其他人。

**验证范围。** 已用真实 Codex、Claude Code、OpenCode 1.19.6 和 Qwen Code 0.31.0 CLI 配合本地模拟模型验证关键交接。Cline 测到官方运行时加载插件、首轮上下文和问答回写，Amp 测到真实 CLI 加载插件和注册事件。其他适配以官方协议、模拟事件、配置文件或本地进程测试为依据，尚未覆盖全部客户端版本。请以上述项目交接结果为准。

[Roo Code 已于 2026 年 5 月 15 日停止服务](https://github.com/RooCodeInc/Roo-Code)，[Continue 官方仓库已停止维护](https://github.com/continuedev/continue)。两者未列为当前预设。
