# 添加和配置 Agent（v0.5.3）

请先核对来源和 SHA-256，再完整解压。Windows x64 使用 `CoAgent.exe`。macOS 13.5 及以上可按芯片选择 Apple 芯片 `arm64` 或 Intel `x64` 预览版，双击 `CoAgent.command` 后保持终端打开，按 Control+C 停止服务。所有版本尚未签名，两个 Mac 版本均未公证，也未在 Mac 实机上测试。请遵守设备安全策略。

1. 首次启动会自动检测并默认勾选本机已安装的 Agent。只有配置痕迹的成员不会默认勾选。检测和预选不会改动客户端或共享对话。在 **Agent 互联** 核对成员，保留至少两款已安装并登录的客户端。
2. 新组默认使用 **指定目录**。先选一个不含敏感资料的项目文件夹，或每行填写一个项目根目录的绝对路径。选择「同一项目」时会索引所有可识别项目，交接时再按项目匹配。
3. 按需设置下方三个开关。可先点 **查看配置** 预览改动。默认设置下，点击 **一键互联** 会直接写入配置。手动勾选未检测到的成员、导入历史、扩大共享范围或遇到配置警告时，需要再核对并确认。
4. 按 **连接检查** 的提示完成首次信任或授权，重启客户端。想让原客户端在新会话中自动接续项目，需要开启 **自动加载上下文**。下方列出了仍需手动处理的客户端。

**安装新客户端后**，CoAgent 运行时会自动检测。看到 **新发现** 提示时，点击 **勾选新成员** 可将其选入草稿。核对成员和目录后，点 **保存更改** 才会加入当前组。也可选 **暂不加入**。自动检测会保留已有互联组和手动选择。

**找不到客户端时**，先确认它已安装并以当前用户启动过，再点击「重新检测」。检测会查看 PATH、常用命令目录（包括 npm、WinGet 和用户的 .local/bin）、常见桌面程序、编辑器扩展及配置路径。不会执行发现的命令。保留的旧配置可能导致误判。安装在其它位置时，从「添加 Agent」手动搜索预设或添加自定义 MCP 客户端。检测到 IDE 扩展也不代表已经安装相应的命令行。

**从旧版升级**前，先退出旧版托盘和运行旧钩子或 MCP 的客户端。若需回退副本，请在所有进程退出后，妥善备份可能含明文的 `~/.coagent/`。用原系统账户打开新版，首次启动自动迁移并加密受保护字段。v0.4.0 以前的版本无法读取加密后的数据库。原有组保留之前的范围和开关，请逐组核对后点「重新配置」，检查开机启动和手动 MCP 路径。若 Zed 或 goose 已手动添加名为 `coagent` 的服务，请先确认用途并处理重名，CoAgent 会保留原配置。

| 互联组设置 | 新组默认 | 作用 |
| --- | --- | --- |
| 导入已有记忆 | 关闭 | 读取下表六个客户端能识别的本地历史。 |
| 持续同步 | 开启 | 按成员能力记录后续提问和回复，也控制完成的协作台问答是否写回共享记忆。 |
| 自动加载上下文 | 指定目录默认开启 | 在支持的原客户端启动会话或首次提问时提供同组记忆摘录。部分成员需通过模型检索或手动配置 MCP。 |

只回写提问的成员也能读取同组其他成员的回复。关闭自动加载后，已配置的 MCP 工具仍可按权限主动查询。要停止共享，请暂停或解除互联。

![添加 Agent 窗口，使用临时目录演示](directory.png)

## 在另一个客户端说「继续」

完成一轮讨论后，在同一项目打开另一位成员的新会话，输入「继续」。CoAgent 会优先带入同项目最近一段有实质内容的讨论，并按空间补充问题相关摘录、置顶内容、决定和下一步。它不会恢复原客户端的工具状态、未保存的文件或隐藏推理。历史记录的完整性、客户端授权和模型判断都会影响结果。

并行处理多个任务时，在协作台选定目标成员和项目，勾选「本次附带同组记忆」，从最近 30 段对话选定一段。可以预览后发送，也可以点「下次在原客户端接续」。后者要求自动加载已开启且来源与目标不同，仅供同项目下一次新会话使用，24 小时后过期。更改互联组或删除关联记录会取消指定。已排队的转交优先送达。

自动接续的记忆块最多 8,000 字符，指定对话最多 16,000 字符，包含来源等说明。长对话会截取。自动加载的资料可能随提问发送至模型服务，消耗接收方账号的额度。

在「连接检查」查看 CoAgent 最近一次向客户端返回记忆的时间、项目和来源条数。来源只记录必要的元数据。并非所有 MCP 客户端都能在首轮自动加载。

## 在协作台指定回复成员

从「Agent 互联」选择成员，点侧栏 **协作台**。有未保存的改动时，先核对配置并保存。选择项目目录后，输入 `@` 可以看到这个组的所有成员和各自的回复方式。全名和简称都可用，如 `@cc`、`@codex`、`@dsh` 和 `@agy`。一次指定一位，其他成员可以在之后的轮次接手。未输入 `@` 时请留意发送按钮上的成员名称。

例如，先请 `@Qwen Code 根据已有资料概括发布计划`。收到回答后，选择另一位成员复核，检查草稿与引用再发送。也可以在同一项目里问 `@cc 这个计划还缺哪些测试？`。希望下一位参考上轮问答时，先确认上轮已经同步，再勾选 **本次附带同组记忆** 并预览资料。

- **本次附带同组记忆** 默认不勾选，发送后或更换成员时重置。原客户端关闭「自动加载上下文」时，也可以为本次发送单独勾选。即使组允许全局共享，协作台的摘录和任务投递也只匹配当前项目。展开 **查看随任务发送的资料** 可核对内容。手动引用的内容仍会随问题发送，想移除时点「取消引用」。引用使用过滤后的问题和答复，分别最多 2,000 和 8,000 个字符。
- **关闭持续同步** 后，协作台仍可显示答复，并允许手动引用。CoAgent 不会把这次完成的协作台问答写入共享记忆。客户端自己的会话、日志、模型服务及其他历史导入仍受各自设置控制。
- **清空记录** 会移除本项目的临时对话并取消待回复的转交，已同步的共享记忆单独保留。暂停、重新保存或解除组会停止该组任务并清空临时记录。服务内存最多暂存 48 条协作记录，已结束记录保留约 1 小时。
- **已同步问答** 按当前组和项目查看保存在共享记忆里的记录。每条消息已经过过滤，最多保留 8,000 个字符。删除共享记忆后，对应的内容也会从这里移除。回复默认按 Markdown 排版，可以在临时讨论中切换 **原文** 或复制代码块。

### 本机文件预览

在回答中点文件名预览，右上角可以另开窗口、下载或关闭。关闭页内预览不影响已经打开的新窗口。按 Esc 只关闭当前弹窗。可从协作台「已同步问答」或共享记忆详情再次打开，若原链接缺少目录，CoAgent 会尝试用同一条回复中的路径补全。匹配多个目录时可手动选择，也可以更正项目内的路径后点击「重新预览」。

| 文件 | 可查看内容 | 单个文件上限 |
| --- | --- | --- |
| PDF | 本地渲染、翻页、缩放。加密文件请下载后打开 | 24 MiB |
| PNG、JPEG、WebP、GIF、BMP、AVIF | 图片、缩放 | 16 MiB |
| DOCX、XLSX、PPTX | 段落、工作表、每页文字。最多 32 节，每表 200 行、48 列。仅显示公式缓存值，不执行公式或加载外部对象 | 16 MiB |
| CSV、TSV | 最多 200 行、48 列 | 4 MiB |
| Markdown、文本、代码 | 支持 UTF-8、带 BOM 的 UTF-16 和 GB18030。HTML、SVG 与脚本只显示源码，部分类型下载时追加 .txt | 2 MiB |
| 本机浏览器支持的常见音视频 | 使用播放控件，具体解码能力取决于浏览器 | 32 MiB |
| ODT、ODS、ODP、EPUB、RTF | 仅下载 | 16 MiB |

只在点击时读取文件。相对路径基于原回答的工作目录，绝对路径须在同一项目内。范围按当前组的指定根目录、Git 项目根目录或所选文件夹核对。全局记忆不放宽文件访问范围。网络共享、设备路径、链接、常见凭据文件和未知格式会被拒绝。新窗口仅接收本次文件的副本，重新加载窗口后需要从原回答再次打开。

### 直接回复

检测到受支持的本机命令时，**发送给** 会启动指定 CLI 的独立任务。使用前需安装相应版本并完成登录或模型配置。请只选择可信项目。问题、资料和读取的内容可能被发往模型服务并产生费用。每次最多运行 5 分钟。命令行参数不受支持、登录失败或需要使用原应用时，可切换为 **客户端转交**。

| 客户端 | 直接回复的条件与限制 |
| --- | --- |
| [Codex CLI](https://learn.chatgpt.com/docs/non-interactive-mode) | 使用只读沙箱，跳过自定义用户配置和规则。检测到自定义服务或配置档时阻止发送，以免意外切换服务商。 |
| [Claude Code](https://code.claude.com/docs/en/cli-reference) | 只开放 Read、Glob、Grep。企业管理的策略或钩子仍可能生效。 |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/headless/) | 使用安全模式，工具调用上限为零。依据问题和提供的资料回答，不能主动查看文件。 |
| [OpenCode](https://opencode.ai/docs/permissions/) | 限能核实 npm 软件包版本的 1.19.x，且没有自定义配置路径、权限覆盖或已配置的 MCP 服务。直接任务只开放读取、匹配文件和检索。 |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/README.md#credentials) | `@dsh` 支持兼容的独立 CLI 和 [Windows 桌面版内置命令行](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md#terminal-command)。临时启用 DSH 托管认证，只读查阅所选项目。桌面版官方默认路由在本机预检提示缺少密钥时，可改用已登录的 DeepSeek 账号。无需另外打开客户端或安装用于原生会话同步的钩子。 |
| [Antigravity CLI](https://antigravity.google/docs/cli/headless/) | `@agy` 或 `@Antigravity` 使用本机 agy 已有登录。发送前静默检查登录状态，失败时停止。使用独立空目录，只依据提问和附带的项目资料回答。禁用命令、文件、网页和 MCP 工具。用户级全局配置仍可能生效。 |
| [Qoder CLI](https://docs.qoder.com/cli/cli-reference) | 只开放 Read、Grep、Glob，使用严格的 MCP 配置和非交互权限模式。 |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference) | 只开放 view、grep、glob，禁止写入和 shell，要求已安装独立 CLI。 |
| [Mistral Vibe](https://docs.mistral.ai/vibe/code/cli/work-with-cli) | 需支持从标准输入读取任务，工具限制为 read_file 和 grep。 |
| [Gemini CLI](https://geminicli.com/docs/reference/policy-engine/) | 需支持计划模式和拒绝工具的策略。沿用本机认证，设置 NO_BROWSER，缺少授权时请先在客户端处理。 |
| [Kimi Code](https://www.kimi.com/code/docs/en/kimi-code-cli/customization/agents) | 需支持自定义 Agent 文件、空工具列表和从标准输入接收提问的版本。 |
| [Amp](https://ampcode.com/docs/cli/settings) | 需支持单独设置文件和禁用工具。无法确认默认服务地址时停止发送。 |
| [Kiro CLI](https://kiro.dev/docs/custom-agents/configuration-reference/) | 需支持 V3 非交互会话和拒绝工具的独立配置。仅安装 IDE 无法直接回复。 |
| [CodeBuddy Code](https://www.codebuddy.ai/docs/cli/cli-reference) | 需支持空工具列表、严格 MCP 配置和禁用会话持久化的命令行。 |

最后五项为预览适配，在独立临时目录运行，依靠提问和你选择的资料回答。已用本地模拟进程验证调用流程，尚未逐一使用真实账号进行在线问答。客户端可能保留自身的历史和日志。

### 客户端转交

其他成员、缺少可用 CLI 的成员以及手动选择 **客户端转交** 的成员都走本机收件箱。点击 **转交给** 后，问题和已确认的资料在本机 SQLite 中排队，有效期 1 小时。每个项目的同一成员一次只能等待一条转交。CoAgent 不会唤醒未运行的客户端。「已送达」仅表示接收端领取了任务。

1. **通过钩子接收。** 已配置自动加载、可回传答复的客户端可以在同一项目新建会话，再请求「请回答协作台转交的问题」。客户端实际领取任务时会收到一行 `[CoAgent:reply:任务编号]` 标记。如果它在原会话里用收到的完整标记作为第一行、从下一行开始回答，CoAgent 才能匹配到该任务。普通回复不会被当作转交结果。
2. **通过 MCP 接收。** 仅同步提问的客户端、关闭自动加载的组或没有相应钩子的成员，请在同一项目使用已配置的 MCP 服务。让接收方「调用 coagent_inbox，阅读 tasks 中的问题，只用文字回答，再用 coagent_reply 返回原任务 id 和回答 text」。若自动注册的 MCP 已随自动加载关闭，请先核对连接配置。单纯读取收件箱不会生成答复。

已收到的内容无法撤回。取消转交会停止等待答复，过期或已取消的任务不能再回传。客户端是否按标记回复取决于具体版本和模型，必要时可改用 MCP。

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

**自动加载。** 在已互联的空目录里开启「持续同步」和「自动加载上下文」。在 Codex 输入下方示例，换一个只有你知道的代号，等它回复。

> 我们在做代号「青鹭 27」的项目，首版只支持 CSV。下一步要写一句带代号和格式的发布公告。这轮只确认计划，不写文件。

确认问答已在「共享记忆」出现。在同一目录新开 Claude Code 会话，只输入「继续」。核对公告是否包含代号和格式。可交换角色再试一次。「已返回上下文」表示客户端收到了摘录，模型是否采纳请以实际回答为准。

**MCP 工具。** 若两端都启用了 MCP，可以单独验证读写和留言。

在同一项目里，先请助手 A 调用 `coagent_remember` 保存一条无敏感信息的决策，例如「演示版将导出格式定为 CSV」。再请助手 B 调用 `coagent_search` 搜索「导出格式」。如果能查到刚才的决策，就说明 B 可以读取 A 写入的记忆。交换角色再试一次，就能验证反向交接。

需要定向沟通时，先用 `coagent_peers` 取到同伴标识，再用 `coagent_send` 留言。接收方调用 `coagent_inbox` 可查看留言并标记送达。排队成功只说明已保存，接收方可能还没读到。客户端可能为工具名加上服务器前缀。

收件箱的 `messages` 是普通留言。若有协作台转交的问题，还会返回 `tasks`。用 `coagent_reply` 回复时，`id` 取自 `tasks` 中已送达的任务，`text` 为最多 8,000 个字符的非空文字。仅指定成员能在对应项目中回复，每个任务只接收一次答复。不要把普通留言编号当作任务编号。

## 常见问题

- **服务器已连接但找不到记忆。** 检查双方是否属于同一互联组、组是否暂停、工作目录是否指向同一项目。远程开发、容器和云端运行环境未必能访问本机程序或本机数据库。
- **切换目录后仍看到旧项目。** 检查是否使用了固定项目路径或「全局共享」。更换安装目录后，也需在受影响的客户端更新程序路径。
- **如何停止共享。** 先在 CoAgent 暂停互联组或移出该成员，再删除客户端中手动配置的服务器。客户端可以自行启动 stdio 子进程，关闭 CoAgent 窗口不会移除这些配置。
- **本机数据如何保护。** 默认数据库 `~/.coagent/coagent.sqlite` 使用 AES-256-GCM 加密组配置、记忆正文、站内信和转交任务的问题、上下文及回答。Windows 使用当前用户的 DPAPI，macOS 使用登录钥匙串保护密钥。项目路径、时间、来源和会话标识等元数据仍可见，原客户端日志、旧库副本和配置备份不受这层保护。其他以同一账户运行的程序仍可能访问内容。
- **升级后提示清理未完成或校验失败。** 若清理未完成，请关闭旧进程后重启新版。若无法解密，请保留数据文件，确认使用原系统账户，Mac 上还需检查登录钥匙串。只复制数据库到其他电脑可能无法恢复记忆。
- **哪些内容可能外发。** 提问、引用、协作台勾选的资料、自动加载的摘录、MCP 查询结果和客户端读取的文件都可能发往模型服务。发送可能消耗额度。请避免在共享记忆或留言中写入密钥和完整私密对话。
- **哪些配置不能提交。** 生成的项目钩子可能包含程序和用户目录的绝对路径。提交代码前请检查项目中的配置、规则及备份，避免把本机路径和共享设置带给其他人。

**验证范围。** 在 Windows 上使用 Codex 和 Claude Code 的真实 CLI 与在线模型验证了双向接续。另用真实 Codex、Claude Code、OpenCode 1.19.6 和 Qwen Code 0.31.0 CLI 配合本地模拟模型验证关键交接。Cline 测到官方运行时加载插件、首轮上下文和问答回写，Amp 测到真实 CLI 加载插件和注册事件。其他适配以官方协议、模拟事件、配置文件或本地进程测试为依据，尚未覆盖全部客户端版本。请以上述项目交接结果为准。

[Roo Code 已于 2026 年 5 月 15 日停止服务](https://github.com/RooCodeInc/Roo-Code)，[Continue 官方仓库已停止维护](https://github.com/continuedev/continue)。两者未列为当前预设。
