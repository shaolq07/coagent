# CoAgent

**v0.5.3 · 跨 Agent 无缝接续**

在 Codex 里定好方案，打开同一项目的 Claude Code，输入 **「继续」**。CoAgent 从本机已同步的对话中选出相关摘录，让另一位 Agent 知道你们做了什么决定、为什么这样选，以及下一步要做什么。

首次启动时，CoAgent 会自动检测并预选已安装的 Agent。核对成员、选好项目目录，点 **一键互联** 即可完成默认配置。以后安装新 Agent 时，CoAgent 会提醒你，由你决定是否加入。

[官网](https://shaolq07.github.io/coagent/) · [已发布版本与校验文件](https://github.com/shaolq07/coagent/releases) · [English](#english) · [MIT](LICENSE)

**[公开下载 v0.5.3](https://github.com/shaolq07/coagent/releases/tag/v0.5.3)** · [Windows x64](https://github.com/shaolq07/coagent/releases/download/v0.5.3/CoAgent-0.5.3-win-x64.zip) · [Mac 预览版（Apple 芯片）](https://github.com/shaolq07/coagent/releases/download/v0.5.3/CoAgent-0.5.3-macos-arm64.zip) · [Mac 预览版（Intel）](https://github.com/shaolq07/coagent/releases/download/v0.5.3/CoAgent-0.5.3-macos-x64.zip)

**从旧版升级前请先[备份数据](#从旧版升级)。** 从 v0.4.0 以前的版本升级时，首次启动会加密原数据库中的受保护字段，迁移后无法再用这些旧版读取。

![CoAgent 自动勾选 Codex、Claude Code、Antigravity 和 DeepSeek Harness，选好项目目录即可一键互联](docs/network.png)

![CoAgent 深色主题与互联图](docs/night.png)

两张图使用临时测试目录演示互联组预览。实际安装状态由本机决定。

## 第一次使用

两个平台的下载包均含 Node.js。请自行安装并登录想连接的 Agent。核对来源和 [SHA-256](https://github.com/shaolq07/coagent/releases/download/v0.5.3/SHA256SUMS.txt) 后，将整个 CoAgent 文件夹解压到固定的个人目录。程序尚未签名，系统可能阻止运行，请遵守设备安全策略。

| 平台 | 启动方式 |
| --- | --- |
| Windows x64 | 双击 `CoAgent.exe`，用 Edge 或默认浏览器打开。请保留同目录的运行环境、后端和界面文件。中文及空格可以使用，启动与数据路径应避免美元符、百分号、叹号和反引号。 |
| macOS 13.5 及以上 | Apple 芯片选 `arm64`，Intel 选 `x64`。双击 `CoAgent.command`，在默认浏览器使用，保持终端窗口打开。按 Control+C 停止服务。没有 Windows 托盘功能。两个架构均未经过 Developer ID 签名、公证或 Mac 实机测试。 |

1. 在 **Agent 互联** 核对预选的成员，保留至少两款想互联的客户端。只有配置痕迹的成员不会默认勾选。检测和预选不会改动客户端或共享对话。
2. 新组默认用 **指定目录**，选择一个不含敏感资料的项目。**持续同步** 和 **自动加载上下文** 默认开启。**导入已有记忆** 默认关闭。资料可能随提问发送给模型服务。旧组沿用原有设置。
3. 可先点 **查看配置** 预览改动。默认设置下，点击 **一键互联** 会直接写入配置。手动勾选未检测到的成员、导入历史、扩大共享范围或遇到配置警告时，需再核对并确认。按 **连接检查** 的提示完成首次授权并重启客户端。例如，Codex 可在 `/hooks` 或对应设置里审核 CoAgent 的钩子。更新命令或移动软件后可能需要重新审核。

**后来安装了新 Agent？** CoAgent 运行时会自动检测。看到 **新发现** 后，点击 **勾选新成员**，核对后点 **保存更改** 才会加入当前互联组。也可以选 **暂不加入**。没看到提示时，点 **重新检测** 或从 **添加 Agent** 里选择预设。

## 试一次跨 Agent 接续

在刚刚互联的空目录里打开 Codex，发送下面这句话。可以把代号换成随机数字。

> 我们在做代号「青鹭 27」的项目，首版只支持 CSV。下一步要写一句带代号和格式的发布公告。这轮只确认计划，不写文件。

等 Codex 回复，再在同一目录新建 Claude Code 会话，只输入 **继续**。检查公告中是否包含你刚才定的代号和 CSV。交换两个客户端，再换一个新代号，也可以验证反向接续。

若未接上，先在 **共享记忆** 中确认上一轮问答已同步，再到 **连接检查** 核对接收方最近一次回调、项目、记忆来源和条数。[查看各端支持情况](docs/AGENTS.md)

并行推进多个任务时，可在 **协作台** 选择目标成员，勾选 **本次附带同组记忆**，选取最近 30 段对话中的一段。可预览后发送。如果目标客户端支持并已开启自动加载，也可以点击 **下次在原客户端接续**。这项指定仅对同一项目中另一位成员的下一次新会话生效，24 小时过期，可以撤销。

自动接续优先保留最近一段实质对话的问答，按问题关键词从当前项目的近期记录补充线索，并尽量保留置顶内容、决定和下一步。匹配在本机完成。自动接续的记忆块上限为 8,000 字符，指定对话为 16,000 字符，均包含来源等说明。长消息会截取，无法恢复原客户端完整会话、工具运行状态或未保存的文件。

检测会查找本机命令、常见安装目录、编辑器扩展和配置痕迹。自定义路径可能漏检，卸载后保留的配置也可能被识别。登录状态、版本和授权仍需在对应客户端确认。

初次导入可能需要时间。**共享记忆** 支持按内容、来源和项目搜索，可以置顶、添加或删除记录。置顶影响自动加载顺序。移除一条记录不会删除源客户端的原始对话。

## 在协作台指定一位成员回复

Windows 便携版使用系统原生文件夹窗口。若窗口未出现，可以点 **取消选择**，从资源管理器复制本机目录路径，直接粘贴到项目栏，或点击最近项目。使用「指定目录」时，工作区必须在该组已授权的范围内。暂时断开时，CoAgent 会重新检查本机服务和工作区。若发送确认丢失，请先查看任务记录，避免重复提问。

主页勾选成员后点侧栏 **协作台**，核对配置并保存。已保存的组也可以直接进入。选择可信的项目目录，输入 `@` 就能看到这组的全部成员，包括需要客户端转交的成员。可以先问 `@dsh 这个项目还缺什么测试？`，再问 `@agy 根据上一轮结论，给测试排个优先级。` 也可以选择其他已勾选成员。

发送前可展开查看资料。支持直接回复的成员也能切换到 **客户端转交**。核对成员后点击发送或按 Enter，Shift + Enter 换行。Ctrl / ⌘ + Enter 也可发送。输入法选字或 @ 选择成员时，Enter 只确认选择。**引用追问** 或选择另一位成员复核会先生成可编辑的草稿。指定成员只决定谁接到本次问题。开启「持续同步」后，完成的问答会写入共享记忆，后续成员可在同一项目接着讨论。

| 按钮 | 发送后会发生什么 |
| --- | --- |
| 发送给 | 14 个预设有后台回复适配，要求兼容的本机 CLI 和已有授权，限只读分析或无工具问答，最长 5 分钟。支持 Codex、Claude Code、Qwen Code、OpenCode 1.19.x、DeepSeek Harness（含兼容的 Windows 桌面版）、Antigravity CLI、Qoder、GitHub Copilot、Mistral Vibe、Gemini CLI、Kimi Code、Amp、Kiro CLI 和 CodeBuddy Code。 |
| 转交给 | 将问题排队交给该成员。其他客户端及没有可用 CLI 的成员可通过会话钩子或 MCP 收件箱接收。CoAgent 不会唤醒未运行的客户端。送达后还需客户端返回带任务标记的答复或调用 `coagent_reply`。 |

- 回复默认排版显示，点击 **原文** 可查看 Markdown。**复制** 保留原文，代码块可单独复制。**已同步问答** 可查看当前组、当前项目在共享记忆中保留的问答，包括重启前的内容。
- **本次附带同组记忆** 默认不勾选，发送后或更换成员时会重置。即使关闭原客户端的「自动加载上下文」，仍可为这一问单独勾选。协作台只摘录当前项目的资料，即使组设置为全局共享也是如此。手动引用会随问题发送，想去掉请点「取消引用」。客户端自身也可能读取本地文件或已有会话。
- 只选择可信目录。问题、附带资料和客户端读取的内容可能发往模型服务并消耗额度。停止任务或取消转交无法撤回已经发送的资料。
- 本机服务在内存中暂存最多 48 条协作记录，已结束记录保留约 1 小时。客户端转交的任务在本地 SQLite 中有效 1 小时。清空项目记录会取消该项目待回复的转交，保留已同步的共享记忆。暂停、重新保存或解除互联会停止该组正在执行的任务并清空该组临时记录。

[查看各端直接回复条件和客户端转交步骤](docs/AGENTS.md#在协作台指定回复成员)

### 在协作台查看文件

回答中的本机文件链接可以直接点 **预览**。窗口右上方可选 **新窗口** 或 **下载**。从 **已同步问答** 和 **共享记忆** 打开以前的回答，也能预览原项目内仍然存在的文件。预览读取的是点击时的文件版本，CoAgent 不会把文件内容自动附到下一轮对话里。

PDF 支持翻页和缩放。图片、Markdown、文本、代码、CSV、TSV 和浏览器支持的音视频可以在本机查看。Word、Excel 和 PowerPoint 提供内容预览，复杂排版请下载原件查看。[查看格式、大小及项目边界](docs/AGENTS.md#本机文件预览)

## 用源码验证两端接续

安装两端 CLI 和开发依赖后，在仓库根目录运行。以下命令使用已构建的 Windows 便携包，直接验证源码时可以省略 `--packaged`。

离线验证可用 `npm run test:clients -- --packaged`，它在临时目录用真实命令行和本机模拟模型验证传入资料及项目隔离。显式运行 `npm run test:live -- --live --packaged` 会使用本机已登录的 Codex 和 Claude Code 及其模型额度，进行四轮合成对话，可能产生费用。测试使用独立临时钩子和数据库，不代表日常使用的客户端已授权。请在连接检查中核实原配置的实际回调。

## 从旧版升级

Windows 用户请在托盘菜单选择 **退出并停止服务**，再从新版目录启动。仅关闭窗口会保留旧服务。检查桌面快捷方式是否指向新版，并在左下角确认版本号。

1. 退出旧版托盘服务，关闭会启动旧钩子或 MCP 服务的客户端。需要保留回退副本时，在所有进程退出后备份整个本机数据目录（默认 `~/.coagent/`）。旧库和旧备份可能包含明文，请妥善保管。
2. 使用原系统账户启动新版。首次打开会自动加密旧库中的受保护字段。**v0.4.0 以前的版本无法读取加密后的数据库**，请勿交替运行两个版本。若提示清理未完成，请退出占用数据库的进程后重启新版。密钥或校验出错时，请保留原文件并检查系统账户及钥匙串。
3. **已有组保留原来的成员、共享范围和开关**，包括已经开启的历史导入、自动加载和全局共享。逐组核对设置。若提示缺少配置，可点 **一键修复**。更换安装路径后，可点 **重新配置** 更新路径。需在客户端审核的钩子、插件和其他授权仍由你确认。
4. 检查开机启动和手动配置的 MCP 路径。手动添加的 MCP 服务仍会保留，若 Zed 或 goose 已有名为 `coagent` 的服务，请先核实用途并处理重名。

新版按原始目录区分子项目。拆分项目后，旧版本中缺少原始工作目录且归属不明的记录仅在本地保留，重新扫描可恢复仍有原始日志的内容。

## 批量添加 Agent

打开 **Agent 互联 → 添加 Agent**，可一次勾选多个客户端，点击 **添加所选**。目录优先显示本机检测到的工具。添加只会登记成员并在草稿中勾选它们。核对成员、共享目录和同步设置，按页面提示建立互联或 **保存更改**。如需确认，请先核对待修改的文件。按 **连接检查** 的提示完成首次授权，重启客户端并新建会话。

v0.5.3 内置 22 个预设。下表说明在原客户端里工作时的记忆能力，协作台的直接回复条件另见接入指南。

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
| 指定目录（新组默认） | 每行一个现有绝对路径。仅索引这些目录和子目录，不同根之间隔离，嵌套时就近匹配。 |
| 同一项目 | 在本机索引所有所选成员的可识别项目。注入和 MCP 查询只匹配同一 Git 根目录，没有 Git 时按工作目录匹配。 |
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

- 在 Windows 上用 Codex 与 Claude Code 的真实 CLI 和在线模型完成双向测试。两个项目目录始终为空。接收方只输入「继续」，回复中均包含对方刚确认的随机代号和导出格式。测试结果受客户端版本、授权和模型行为影响。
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

- 默认数据库为 `~/.coagent/coagent.sqlite`。v0.4.0 起使用 AES-256-GCM 加密组配置、记忆正文、站内信和协作台转交的问题、上下文与回答。Windows 用当前用户的 DPAPI 保护数据密钥，macOS 使用登录钥匙串。其他 Unix 源码环境使用仅当前用户可读写的 `vault.key`，请和数据库一样妥善保管。仅复制数据库到另一台电脑或更换系统账户后，可能无法恢复数据。
- 项目路径、时间、会话标识、来源等索引信息仍可见。原客户端日志、配置备份和旧库副本不在加密范围内。加密不能阻止以同一系统账户运行的程序访问已解锁的内容。管理页面绑定随机的 127.0.0.1 端口，每次启动使用新的访问令牌。不要分享启动地址。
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
```

界面测试需先构建并安装 Chrome、Edge 或设置 `CHROME_PATH`。`npm run test:files` 验证本机文件预览、独立窗口和下载，追加 `-- --packaged` 可测试 Windows 包。已安装 Codex 和 Claude Code CLI 的开发机还可以运行 `npm run test:clients`。它用临时用户目录、本机模拟模型和合成对话，检查两个客户端实际发出的模型请求是否包含对方的上下文。Windows 打包需要系统 PowerShell、.NET Framework C# 编译器、tar 和 Edge 或 Chrome。构建时从 `public/mark.svg` 导出多尺寸 `CoAgent.ico` 并嵌入程序，应用和发布页共用同一图标。详见 [第三方说明](docs/THIRD_PARTY.md)。

## 构建发布网页

在安装依赖的 Windows x64 开发机按以下顺序构建。macOS 预览包复用同版本 Windows 包中的前后端和说明文件，分别加入对应架构的 Node.js。生成页面前请先完成三个包的构建。以下命令只在本地生成和测试产物。

```sh
npm run package:win
npm run package:mac
npm run build:site
npm run test:site
```

- 在 `release/` 查看 `CoAgent-0.5.3-win-x64.zip`、`CoAgent-0.5.3-macos-arm64.zip` 和 `CoAgent-0.5.3-macos-x64.zip`。校验文件在 `release/v0.5.3/SHA256SUMS.txt`，各包内有入门说明 `START-HERE.txt`。可另用 `npm run test:first-run` 在临时目录验证 Windows 包首次运行。
- 打开 `release/v0.5.3/site/index.html` 预览页面。网页源模板在 `site/`。仅调整网页时，保留同版本已生成的三个包，执行 `npm run build:site` 和 `npm run test:site`。
- 静态站点归档为 `release/CoAgent-site-0.5.3.zip`。预览时请保留 `index.html`、`assets/`、`downloads/` 和其他资源的相对位置。签名或更换任何可执行文件后，请重新打包、生成校验文件并构建网页。

GitHub Pages 另有 `CoAgent website` 工作流。发布前请确认工作流所用的归档文件和校验值与 `package.json` 版本一致。日常推送不会自动更新官网。

## English

**Pick up a conversation in another agent.** Agree on a plan in Codex, open a fresh Claude Code session in the same project and type “continue.” CoAgent selects excerpts from synced conversations on your computer. [Try the interactive demo](https://shaolq07.github.io/coagent/#demo) or [download v0.5.3](https://github.com/shaolq07/coagent/releases/tag/v0.5.3) for Windows x64 or macOS (preview). **Back up your data before upgrading.** Versions before v0.4.0 cannot read the encrypted database.

Extract the entire folder and keep it in a fixed location. The bundles include Node.js and are unsigned. Check the source and SHA-256 before opening them. On Windows x64, run `CoAgent.exe`. On macOS 13.5 or later, choose `arm64` for Apple silicon or `x64` for Intel, open `CoAgent.command` and keep Terminal open while using the browser interface. Control+C stops the service. Neither Mac build has been signed with Developer ID, notarized or tested on Mac hardware.

Install and sign in to at least two clients first. The interface is in Simplified Chinese. On first launch, **Agent 互联** detects and preselects installed agents. Configuration files alone do not trigger preselection. Detection leaves your clients unchanged and shares no conversations.

Review your agents and choose a non-sensitive test folder under **指定目录** (specific folders). New groups sync new conversations and load context automatically by default. History import is off. Use **查看配置** to preview changes or click **一键互联** to apply the defaults. Some changes require confirmation. Approve the integration and restart clients if prompted. In the same project, open a new session in a supported client and say “continue” to pick up the previous discussion.

CoAgent checks for newly installed clients while it runs. When **新发现** appears, choose **勾选新成员** to select the new agents, then **保存更改** to add them to the group. Choose **暂不加入** to skip. If a client is missing, click **重新检测** to scan again or **添加 Agent** to find its preset.

Existing groups keep their members and sharing settings. If CoAgent detects missing configuration, use **一键修复** to restore it. You still need to approve any trust or permission requests in the client.

To choose a thread, open **协作台**, select the target agent and project, and enable **本次附带同组记忆**. Pick one of the 30 most recent conversations. Preview and send it, or select **下次在原客户端接续** for a different supported agent with automatic loading enabled. This one-time selection expires after 24 hours. Automatic context is capped at 8,000 characters and selected conversations at 16,000, including source metadata. Excerpts cannot restore the entire original session or its tool state.

The app includes [22 client presets](docs/AGENTS.md). Codex, Claude Code, Antigravity, DeepSeek Harness, Cursor and OpenCode can import supported local history. Codex requires hook approval, DSH needs a compatible plugin and profile patch, and Cursor history requires a project binding. Another 13 clients use 11 hook integrations and two plugins to receive context without manual MCP setup. They capture new conversations only, with five limited to user prompts. Zed and goose get automatic MCP registration and retrieval instructions. JetBrains gets a project rule and requires manual MCP setup. Retrieval for these three depends on the model. Custom local stdio clients can use MCP tools after manual setup.

In **协作台**, choose a project and type `@` to address a single group member. Compatible local CLIs can answer directly. Other clients can receive a queued question through a hook or `coagent_inbox` and return an answer with a matching marker or `coagent_reply`. A handoff expires in one hour and does not start the recipient. Select **本次附带同组记忆** to include excerpts from the current project for this request, even if automatic loading is off. The checkbox resets after sending or switching recipients. Explicit quotes are sent separately. Live sync controls whether the completed exchange is added to shared memory. The recipient may send your question, excerpts and file contents to a model provider and incur usage charges.

We tested Codex and Claude Code in both directions on Windows with live models. In empty project directories, each new session received only “继续” (“continue”) as user input and returned the correct random project code and file format. Testing with a local mock model covered the Codex, Claude Code, OpenCode 1.19.6 and Qwen Code 0.31.0 CLIs, the Windows DeepSeek Harness Desktop 0.2.1-rc.5 bundled CLI and the Cline plugin runtime. Antigravity CLI 1.5.29 checks covered existing login status, permissions and simulated stream responses. Amp CLI testing covered plugin discovery and event registration. Other integrations rely on simulated events, configuration or process tests.

**Upgrading.** Quit the old tray app and clients running old hooks or MCP servers. Keep any pre-upgrade backup of `~/.coagent/` private because it may contain plaintext. Upgrading from versions before v0.4.0 encrypts protected fields on first launch. Those earlier builds cannot read the migrated database. Use the original OS account, review each group's existing scope and switches, then run **重新配置** and check manual MCP paths. Existing groups retain their previous settings.

**Local storage.** AES-256-GCM protects group settings, memory text, messages and the questions, context and answers of queued handoffs. Windows uses current-user DPAPI to protect the data key. macOS uses the login keychain. Other Unix source builds use an owner-only `vault.key` file. Paths, timestamps, session identifiers and source metadata remain visible. Client logs and configuration backups are outside this protection. Other processes running under your account may still access the content. Disconnect groups and remove manually configured servers before uninstalling. This project is independent of the client vendors.
