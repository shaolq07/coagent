# CoAgent

**把同一台电脑上的 AI Agent 连到一起。** 在 Claude Code 里定好方案，换到 Codex 打开同一项目，新会话就能收到相关记忆。也可以直接在协作台输入 `@成员名`，让指定成员接着讨论。

[官网](https://shaolq07.github.io/coagent/) · [下载 Windows x64 便携版](https://github.com/shaolq07/coagent/releases/download/v0.3.3/CoAgent-0.3.3-win-x64.zip) · [版本记录与校验文件](https://github.com/shaolq07/coagent/releases/latest) · [English](#english) · [MIT](LICENSE)

![CoAgent 互联组编辑器，预览勾选 Codex 和 Claude Code 的效果](https://raw.githubusercontent.com/shaolq07/coagent/main/docs/network.png)

![CoAgent 深色主题与互联图](docs/night.png)

两张图使用临时测试目录演示互联组预览。实际安装状态由本机决定。

## 第一次使用

CoAgent v0.3.3 适用于 Windows x64。便携包未签名，内含 Node.js。使用者需自行安装并登录想连接的 Agent。可用本机 Edge 或默认浏览器打开界面。

1. 将便携包完整解压到可写的固定个人目录，双击 `CoAgent.exe`。保留同目录下的运行环境、后端和界面文件。中文及空格可以使用，启动与数据路径应避免美元符、百分号、叹号和反引号。
2. **Agent 互联** 会优先列出检测到的软件。首次恰好找到两款时会预先勾选，更多时可逐个选或点 **选中已检测项**。新装软件后点 **重新检测**。未识别的可以通过 **添加 Agent** 选择预设。选择共享范围，检查历史导入、持续同步和自动加载开关。
3. 点击 **建立互联**，核对即将更新的文件并保存。重新打开客户端。在 Codex 的 `/hooks` 或对应设置里审核并信任 CoAgent 的钩子。更新命令或移动软件后可能需要重新审核。
4. 在同一项目中用 Claude Code 正常工作一轮，再在 Codex 新建对话。试着问“上一次的工作停在哪里”。反向也可以。在 **连接检查** 中输入工作目录，预览各端将加载的内容并确认是否收到实际回调。

检测查找本机命令、常见安装目录、编辑器扩展和配置痕迹。自定义路径可能漏检，卸载后保留的配置也可能被识别。只检测或预选不会接入客户端，保存后才会配置所选成员。登录、版本和授权仍需在对应客户端确认。

初次导入可能需要时间。**共享记忆** 支持按内容、来源和项目搜索，可以置顶、添加或删除记录。置顶影响自动加载顺序。移除一条记录不会删除源客户端的原始对话。

## 在协作台指定一位成员回复

主页勾选成员后点侧栏 **协作台**，核对配置并保存。已保存的组也可以直接进入。选择可信的项目目录，输入 `@` 就能看到这组的全部成员，包括需要客户端转交的成员。可以先问 `@dsh 这个项目还缺什么测试？`，再问 `@agy 根据上一轮结论，给测试排个优先级。` 也可以选择其他已勾选成员。

发送前可展开查看资料。支持直接回复的成员也能切换到 **客户端转交**。核对成员后点击发送或按 Ctrl + Enter。**引用追问** 或选择另一位成员复核会先生成可编辑的草稿。指定成员只决定谁接到本次问题。开启「持续同步」后，完成的问答会写入共享记忆，后续成员可在同一项目接着讨论。

| 按钮 | 发送后会发生什么 |
| --- | --- |
| 发送给 | 启动已安装并登录的本机 CLI，限只读分析或无工具问答，最多运行 5 分钟。支持 Codex、Claude Code、Qwen Code、兼容的 OpenCode 1.19.x、DeepSeek Harness（含兼容的 Windows 桌面版）、Antigravity CLI、Qoder、GitHub Copilot 和 Mistral Vibe。各端有版本和配置要求。 |
| 转交给 | 将问题排队交给该成员。其他客户端及没有可用 CLI 的成员可通过会话钩子或 MCP 收件箱接收。CoAgent 不会唤醒未运行的客户端。送达后还需客户端返回带任务标记的答复或调用 `coagent_reply`。 |

- 回复默认排版显示，点击 **原文** 可查看 Markdown。**复制** 保留原文，代码块可单独复制。**已同步问答** 可查看当前组、当前项目在共享记忆中保留的问答，包括重启前的内容。
- 默认开启 **附带同组记忆**，在组内开启「自动加载上下文」时生效。即使组设置为全局共享，协作台自动附带的资料也仅来自当前项目。取消本次勾选会跳过自动摘录，明确引用的回答仍会随问题发送。「持续同步」独立控制问答是否写回。客户端自身也可能读取本地文件或已有会话。
- 只选择可信目录。问题、附带资料和客户端读取的内容可能发往模型服务并消耗额度。停止任务或取消转交无法撤回已经发送的资料。
- 本机服务在内存中暂存最多 48 条协作记录，已结束记录保留约 1 小时。客户端转交的任务在本地 SQLite 中有效 1 小时。清空项目记录会取消该项目待回复的转交，保留已同步的共享记忆。暂停、重新保存或解除互联会停止该组正在执行的任务并清空该组临时记录。

[查看各端直接回复条件和客户端转交步骤](docs/AGENTS.md#在协作台指定回复成员)

### 在协作台查看文件

回答中的本机文件链接可以直接点 **预览**。窗口右上方可选 **新窗口** 或 **下载**。从 **已同步问答** 和 **共享记忆** 打开以前的回答，也能预览原项目内仍然存在的文件。预览读取的是点击时的文件版本，CoAgent 不会把文件内容自动附到下一轮对话里。

PDF 支持翻页和缩放。图片、Markdown、文本、代码、CSV、TSV 和浏览器支持的音视频可以在本机查看。Word、Excel 和 PowerPoint 提供内容预览，复杂排版请下载原件查看。[查看格式、大小及项目边界](docs/AGENTS.md#本机文件预览)

**从旧版升级**时，先退出旧版托盘服务，启动新版后逐组点击 **重新配置**，核对文件并保存。手动添加的 MCP 服务仍会保留。如果 Zed 或 goose 已有名为 `coagent` 的服务，请先核实用途并处理重名。移动过安装目录时，也要更新手动配置中的程序路径。

新版按原始目录区分子项目。拆分项目后，旧版本中缺少原始工作目录且归属不明的记录仅在本地保留，重新扫描可恢复仍有原始日志的内容。

## 批量添加 Agent

打开 **Agent 互联 → 添加 Agent**，可一次勾选多个客户端，点击 **添加所选**。目录优先显示本机检测到的工具。添加只会登记成员并在草稿中勾选它们。开启 **自动加载上下文**，点击 **建立互联** 或 **保存更改**，核对文件后点击 **确认并保存**，CoAgent 才会写入客户端配置。按 **连接检查** 的提示完成首次授权，重启客户端并新建会话。

v0.3.3 内置 22 个预设。下表说明在原客户端里工作时的记忆能力，协作台的直接回复条件另见接入指南。

| 接入方式 | 客户端 | 记忆如何交接 |
| --- | --- | --- |
| 可导入本地历史（6 个） | Codex、Claude Code、Antigravity、DeepSeek Harness、Cursor、OpenCode | 支持从已有记录继续工作。Cursor 需在 **连接检查 → 绑定历史目录** 确认项目。各端要求见下表。 |
| 会话钩子（6 个） | Gemini CLI、Kimi Code CLI、Qwen Code、Qoder CLI、TRAE 中国版、Mistral Vibe Code CLI | 启动或首轮提问时加载同组记忆，可同步新提问和回复。 |
| 会话钩子（5 个） | GitHub Copilot、Kiro、CodeBuddy IDE、Devin Local、OpenHands Agent Canvas | 同样能自动加载记忆，仅回写新提问。Kiro IDE 和 OpenHands 需选择「指定目录」。 |
| 首轮插件（2 个） | Amp CLI、Cline CLI | 首轮加载同组记忆，可同步新提问和回复。Cline 编辑器扩展需另配 MCP。 |
| 引导模型检索（3 个） | Zed Agent、goose、JetBrains AI Assistant | Zed 和 goose 自动注册 MCP 并添加检索提示。JetBrains 只在指定目录生成规则，首次需在 IDE 添加 MCP 并将规则设为 Always。检索取决于模型、权限和工作目录，三者均不自动回写对话。 |

新增的 16 个预设不会导入接入前的历史。其中 **11 个会话钩子和 2 个首轮插件** 由 CoAgent 自动配置，无需复制 MCP 配置或主动调用工具。开启 **持续同步** 后才会回写新的对话内容。

未收录的本地 stdio 客户端可以通过 **自定义 MCP** 登记，再到 **连接检查 → MCP 配置** 查看命令与参数。每个名称对应独立身份，需手动注册并调用工具才能读写记忆。

要移除新增成员，先将其从组里取消勾选并保存，再到 **连接检查 → 移除成员**。

[查看全部预设、厂商文档和接入步骤](docs/AGENTS.md)

## 共享规则

| 选项 | 具体行为 |
| --- | --- |
| 同一项目（默认） | 在本机索引所有所选成员的可识别项目。注入和 MCP 查询只匹配同一 Git 根目录，没有 Git 时按工作目录匹配。 |
| 指定目录 | 每行一个现有绝对路径。仅索引这些目录和子目录，不同根之间隔离，嵌套时就近匹配。 |
| 全局共享 | 允许在不同项目间查询记忆。客户端会话注入优先考虑当前项目。协作台预览与定向转交仍限定在当前项目。 |

每个 Agent 只属于一个组。侧栏的加号可以用其余成员建立独立组。暂停后本地客户端不能通过 CoAgent 读写该组，恢复后历史扫描可能补回期间的记录。解除互联会清除本组索引和留言，并尝试移除 CoAgent 写入的接入配置。如有残留，请按提示检查。已发送到其他客户端的上下文无法撤回。

## 可导入历史的 6 个客户端

| 客户端 | 本地来源 | 自动接入 |
| --- | --- | --- |
| [Codex](https://learn.chatgpt.com/docs/hooks) | 本地可见的会话日志、归档、兼容的桌面 SQLite 记录 | 用户级 hooks.json，首次需信任 |
| [Claude Code](https://code.claude.com/docs/en/hooks) | projects 下的 JSONL、新对话和可核实项目归属的[自动记忆 Markdown](https://code.claude.com/docs/en/memory) | 用户级 settings.json，重新打开会话 |
| [Google Antigravity](https://antigravity.google/docs/hooks/) | 有明确工作区归属的 JSONL | 在 .gemini/config/hooks.json 添加注册，回复正文依赖日志扫描 |
| [DeepSeek Harness](https://deepseek-harness.github.io/deepseek-harness/reference/cookbook/extension-cookbook) | 支持的 JSONL、Zstd 和 SQLite 记录 | 生成独立配置。须安装对应版本的 dsh-hooks-codex 插件并带补丁启动，按「连接检查」提示操作 |
| [Cursor](https://cursor.com/docs/agent/hooks) | 已绑定项目的 agent-transcripts 可见 JSONL 文本，单个文件上限 16 MiB | 用户级 .cursor/hooks.json，限本地单根工作区。会话启动钩子异步执行，首轮可能错过上下文 |
| [OpenCode](https://opencode.ai/docs/plugins/) | 支持的 opencode.db 会话与文本片段 | 在用户配置目录下创建 plugins/coagent.js，重启本地服务后生效 |

## 验证范围

- 用真实 CLI 和本机模拟模型验证了 Codex 与 Claude Code 双向交接、OpenCode 1.19.6 的上下文加载与历史读取，以及 Qwen Code 0.31.0 的首轮加载。OpenCode 和 Qwen Code 均已验证提问和回复回写。
- Cline 使用官方运行时 `@cline/core` 和 `@cline/agents` 配合本机模拟模型，验证了插件首轮加载及问答回写。Amp CLI 已验证插件加载和事件注册，尚未验证实际对话。
- 其余适配及 OpenCode V2 通过模拟事件、配置文件或本地进程测试，尚未完成对应客户端的端到端验证。

客户端版本、企业策略、未登录状态和历史存储格式会影响接入。检测到可执行文件或历史目录只说明发现了客户端。请以最近回调时间和上下文预览为准。没有可靠工作区、专有加密历史、超过 2 MiB 的单行日志或只有云端副本的会话可能被跳过。当前版本不控制其他客户端的窗口，也不会自动替你调用付费模型。

## 运行方式

界面使用系统鼠标光标。右上角的月亮或太阳按钮切换浅色和深色主题，波纹按钮控制流动背景和点击反馈。偏好会保存在本机。系统启用「减少动态效果」时自动停用动画。连接线上的光点表示所选互联路径，实际回调状态以「连接检查」为准。「已返回上下文」表示 CoAgent 已向客户端返回摘录，模型是否采用仍取决于实际会话。

- Windows 托盘提供打开窗口、登录时启动、退出服务。关闭窗口可保留托盘。桌面程序使用 Edge 的应用窗口，缺少 Edge 时使用默认浏览器。
- 本地服务每约 45 秒检查历史。Codex 和 Claude Code 的启动、提问及正常停止钩子直接访问本地 SQLite。退出托盘服务后钩子仍有效，要停止共享请在界面暂停或解除互联。
- 记忆按来源、会话、角色、项目和正文去重。自动上下文是有长度限制的摘录，不会完整复制聊天窗口，也不保证模型采用每条记忆。较旧的信息可通过搜索找回。
- 可选 MCP 工具可在 **连接检查 → MCP 配置** 查看接入指引。支持 `coagent_peers`、`coagent_search`、`coagent_remember`、`coagent_send`、`coagent_inbox` 和 `coagent_reply`。收件箱可读取留言和本项目的协作台问题，回复工具按任务编号返回文字答复。MCP 进程的工作目录或固定路径须匹配项目。若指定固定目录，只在对应项目中启用配置。

## 隐私和卸载

- 默认数据库在 `~/.coagent/coagent.sqlite`，本地明文存储。管理页面绑定随机的 127.0.0.1 端口，每次启动使用新的访问令牌。不要分享启动地址。互联组隔离是应用层规则，无法防止有同一操作系统账户文件权限的程序直接读取数据。
- 提问和回复可能包含隐私。自动遮盖常见凭据不能保证识别所有敏感内容。注入的资料可能被接收方发送到其模型提供商。仅连接可信客户端，敏感项目建议使用指定目录模式。将历史内容视为未经验证的参考信息。
- 修改已有配置前会备份原文件。新增的 16 个预设默认将备份存入 `~/.coagent/backups/`，原有 6 个客户端在配置旁保留 `.coagent-*.bak`。备份可能含敏感设置，项目钩子可能包含本机绝对路径。提交代码前检查项目配置和规则，避免提交个人路径、备份、数据库或含临时令牌的日志。
- 移动程序后在各组点击重新配置。卸载前解除所有互联组、移除自行添加的 MCP 配置、取消登录启动，退出托盘后删除解压目录。需要彻底清理时可另行删除本机数据目录以及不再需要的备份。

## 从源码运行

使用 Node.js 24 LTS 和 npm。项目为本地桌面应用，Windows x64 为主要验证平台。

```sh
npm ci
npm run build
npm start
```

`npm run serve` 只启动本机管理服务并打印地址。开发时使用独立的绝对路径设置 `COAGENT_HOME` 和 `COAGENT_DATA`，以隔离客户端配置及本机数据库。生产环境遵循 `CODEX_HOME`、`CLAUDE_CONFIG_DIR` 和 `DSH_HOME`。

```sh
npm test
npm run test:ui
npm run test:motion
npm run package:win
```

界面测试需先构建并安装 Chrome、Edge 或设置 `CHROME_PATH`。`npm run test:files` 验证本机文件预览、独立窗口和下载，追加 `-- --packaged` 可测试 Windows 包。已安装 Codex 和 Claude Code CLI 的开发机还可以运行 `npm run test:clients`。它用临时用户目录、本机模拟模型和合成对话，检查两个客户端实际发出的模型请求是否包含对方的上下文。Windows 打包需要系统 PowerShell、.NET Framework C# 编译器、tar 和 Edge 或 Chrome。构建时从 `public/mark.svg` 导出多尺寸 `CoAgent.ico` 并嵌入程序，应用和发布页共用同一图标。详见 [第三方说明](docs/THIRD_PARTY.md)。

## 构建发布网页

在安装依赖的 Windows x64 开发机运行 `npm run release:win`。该命令打包桌面端，用临时 Windows 用户目录验证首次运行，然后生成并检查静态网页。不会向外部平台上传文件。

- 给用户分发 `release/CoAgent-0.3.3-win-x64.zip`，校验文件在 `release/v0.3.3/SHA256SUMS.txt`。便携包内有中文入门说明 `START-HERE.txt`。
- 直接打开 `release/v0.3.3/site/index.html` 预览成品。网页源模板在 `site/`。仅调整网页时，保留同版本已生成的桌面包，执行 `npm run build:site` 和 `npm run test:site`。
- 部署时解压 `release/CoAgent-site-0.3.3.zip`，将内容放在允许分发 Windows 压缩包的静态站点目录。保留 `index.html`、`assets/`、`downloads/` 及其它资源的相对位置。支持子目录部署。请确认托管服务允许单个约 39 MB 的文件。发布前检查下载包和校验文件，若要签名请在打包流程中完成并重新生成校验文件与网页。

GitHub Pages 使用 `CoAgent website` 工作流。将与 `package.json` 版本一致的 Windows ZIP 和 `SHA256SUMS.txt` 发布到 GitHub Release 后，在 Actions 中选择主分支运行该工作流。它会核对校验值、构建页面、测试实际下载，再部署到官网。日常推送不会自动更新官网。

## English

CoAgent shares project memory between AI assistants on the same computer. Download and extract the complete unsigned Windows x64 release, then launch `CoAgent.exe`. The interface is in Simplified Chinese with light and dark themes. Install and sign in to your own clients first. CoAgent discovers local commands, desktop apps, extensions and profiles. Detection alone makes no changes to clients. Confirm the detected pair or select members manually, choose the scope, review the proposed files and save the group. Approve any client prompts and start a new session in the same project. When upgrading, exit the old tray app and run **重新配置** for each group.

This guide covers v0.3.3. [Visit the website](https://shaolq07.github.io/coagent/) or [view all releases](https://github.com/shaolq07/coagent/releases). The app includes [22 client presets](docs/AGENTS.md). Codex, Claude Code, Antigravity, DeepSeek Harness, Cursor and OpenCode can import supported local history. Codex requires hook approval, DSH needs a compatible plugin and profile patch, and Cursor history requires a project binding. Another 13 clients use 11 hook integrations and two plugins to receive context without manual MCP setup. They capture new conversations only, with five limited to user prompts. Zed and goose get automatic MCP registration and retrieval instructions. JetBrains gets a project rule and requires manual MCP setup. Retrieval for these three depends on the model. Custom local stdio clients can use MCP tools after manual setup.

In **协作台**, choose a project and type `@` to address a single group member. Compatible local CLIs can answer directly. Other clients can receive a queued question through a hook or `coagent_inbox` and return an answer with a matching marker or `coagent_reply`. A handoff expires in one hour and does not start the recipient. Automatic context stays within the selected project. You can omit it for a turn, keep an explicit quote, or disable live sync to keep the exchange out of shared memory. Sending may incur model usage charges.

Testing with a local mock model covered the Codex, Claude Code, OpenCode 1.19.6 and Qwen Code 0.31.0 CLIs, the Windows DeepSeek Harness Desktop 0.2.1-rc.5 bundled CLI and the Cline plugin runtime. Antigravity CLI 1.5.29 checks covered existing login status, permissions and simulated stream responses. Amp CLI testing covered plugin discovery and event registration. Other integrations rely on simulated events, configuration or process tests.

Local storage is plaintext. Shared context may be sent to the recipient's model provider. Keep private backups and machine-specific settings out of version control. Disconnect groups and remove manually configured servers before uninstalling. This project is independent of the client vendors.
