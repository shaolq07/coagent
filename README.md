# CoAgent

**把同一台电脑上的 AI Agent 连到一起。** 勾选需要互联的成员，CoAgent 在本地索引历史和新对话。换一个客户端打开同一项目时，它会收到其他成员的相关记忆。你可以继续在原来的工具里工作。

[下载 Windows x64 便携版](https://github.com/shaolq07/coagent/releases/latest) · [English](#english) · [MIT](LICENSE)

![CoAgent 互联组编辑器，预览勾选 Codex 和 Claude Code 的效果](https://raw.githubusercontent.com/shaolq07/coagent/main/docs/network.png)

图中使用临时测试目录演示四个客户端的识别和组预览。实际安装状态由本机决定。

## 第一次使用

1. 下载 Release 中的 `CoAgent-0.2.0-win-x64.zip`，将整个文件夹解压到固定的个人目录。运行 `CoAgent.exe`。此预览版未签名，发布页提供校验和。无需单独安装 Node.js。
2. 在 **Agent 互联** 页勾选 Codex 和 Claude Code，选择共享范围，检查历史导入、持续同步和自动加载三项开关。点击组名可以改名。
3. 点击 **建立互联**，核对即将更新的文件并保存。重新打开客户端。在 Codex 的 `/hooks` 或对应设置里审核并信任 CoAgent 的钩子。更新命令或移动软件后可能需要重新审核。
4. 在同一项目中用 Claude Code 正常工作一轮，再在 Codex 新建对话。试着问“上一次的工作停在哪里”。反向也可以。在 **连接检查** 中输入工作目录，预览各端将加载的内容并确认是否收到实际回调。

初次导入可能需要时间。**共享记忆** 支持按内容、来源和项目搜索，可以置顶、添加或删除记录。置顶影响自动加载顺序。移除一条记录不会删除源客户端的原始对话。

## 添加 Cursor、OpenCode 或其他客户端

打开 **Agent 互联 → 添加 Agent**。目录会优先显示本机检测到的工具，未安装也能添加。添加只会登记成员并在当前草稿中勾选它。核对成员后点击 **建立互联** 或 **保存更改**，再按「连接检查」里的说明完成接入。想移除新增成员时，先把它从组里移出并保存，再到 **连接检查 → 移除成员**。

- **自动接入**。Cursor 和 OpenCode 有专用接入代码。Cursor 的旧记录需在 **连接检查 → 绑定历史目录** 手动匹配项目。OpenCode 需重新启动本地服务。
- **MCP 工具**。内置 16 个额外预设，包括 GitHub Copilot、Cline、Kiro、TRAE、Kimi、Qwen Code、Qoder、CodeBuddy 等。打开 **连接检查 → MCP 配置**，复制配置或按指引填入命令与参数。启用后可主动搜索记忆、写入决策和留言。这些成员不会自动导入旧对话或在启动时收到上下文。
- **自定义 MCP**。未收录的本地 stdio 客户端可自行命名。每个名称对应独立身份。项目目录可留空并跟随启动位置，或为单一项目固定绝对路径。用 `coagent_peers` 验证身份和同组成员。

[查看全部预设、厂商文档和接入步骤](docs/AGENTS.md)

## 共享规则

| 选项 | 具体行为 |
| --- | --- |
| 同一项目（默认） | 在本机索引所有所选成员的可识别项目。注入和 MCP 查询只匹配同一 Git 根目录，没有 Git 时按工作目录匹配。 |
| 指定目录 | 每行一个现有绝对路径。仅索引这些目录和子目录，不同根之间隔离，嵌套时就近匹配。 |
| 全局共享 | 允许在不同项目间查询记忆。注入优先考虑当前项目。 |

每个 Agent 只属于一个组。侧栏的加号可以用其余成员建立独立组。暂停后本地客户端不能通过 CoAgent 读写该组，恢复后历史扫描可能补回期间的记录。解除互联会清除本组索引和留言并尝试移除钩子。已发送到其他客户端的上下文无法撤回。

## 支持范围

| 客户端 | 本地来源 | 自动接入 |
| --- | --- | --- |
| [Codex](https://learn.chatgpt.com/docs/hooks) | 本地可见的会话日志、归档、兼容的桌面 SQLite 记录 | 用户级 hooks.json，首次需信任 |
| [Claude Code](https://code.claude.com/docs/en/hooks) | projects 下的 JSONL、新对话和可核实项目归属的[自动记忆 Markdown](https://code.claude.com/docs/en/memory) | 用户级 settings.json，重新打开会话 |
| [Google Antigravity](https://antigravity.google/docs/hooks/) | 有明确工作区归属的 JSONL | 在 .gemini/config/hooks.json 添加注册，回复正文依赖日志扫描 |
| [DeepSeek Harness](https://deepseek-harness.github.io/deepseek-harness/reference/cookbook/extension-cookbook) | 支持的 JSONL、Zstd 和 SQLite 记录 | 生成独立配置。须安装对应版本的 dsh-hooks-codex 插件并带补丁启动，按「连接检查」提示操作 |
| [Cursor](https://cursor.com/docs/agent/hooks) | 已绑定项目的 agent-transcripts 可见 JSONL 文本，单个文件上限 16 MiB | 用户级 .cursor/hooks.json，限本地单根工作区。会话启动钩子异步执行，首轮可能错过上下文 |
| [OpenCode](https://opencode.ai/docs/plugins/) | 支持的 opencode.db 会话与文本片段 | 在用户配置目录下创建 plugins/coagent.js，重启本地服务后生效 |

已使用真实的 Codex、Claude Code 和 OpenCode 1.19.6 命令行客户端配合本机模拟模型进行验证。Codex 与 Claude Code 已验证双向交接，OpenCode 已验证主请求加载、提问和回复回写及历史读取。Cursor、Antigravity、DSH 和 OpenCode V2 已测试模拟事件与文件，尚未完成对应客户端的端到端验证。

客户端版本、企业策略、未登录状态和历史存储格式会影响接入。检测到可执行文件或历史目录只说明发现了客户端。请以最近回调时间和上下文预览为准。没有可靠工作区、专有加密历史、超过 2 MiB 的单行日志或只有云端副本的会话可能被跳过。当前版本不控制其他客户端的窗口，也不会自动替你调用付费模型。

## 运行方式

右上角的波纹按钮可切换点击和背景动效，选择会保存在本机。系统启用「减少动态效果」时自动停用动画。连接线上的光点表示所选互联路径，实际回调状态以「连接检查」为准。

- Windows 托盘提供打开窗口、登录时启动、退出服务。关闭窗口可保留托盘。桌面程序使用 Edge 的应用窗口，缺少 Edge 时使用默认浏览器。
- 本地服务每约 45 秒检查历史。Codex 和 Claude Code 的启动、提问及正常停止钩子直接访问本地 SQLite。退出托盘服务后钩子仍有效，要停止共享请在界面暂停或解除互联。
- 记忆按来源、会话、角色、项目和正文去重。自动上下文是有长度限制的摘录，不会完整复制聊天窗口，也不保证模型采用每条记忆。较旧的信息可通过搜索找回。
- 可选 MCP 工具可在 **连接检查 → MCP 配置** 查看接入指引。支持 `coagent_peers`、`coagent_search`、`coagent_remember`、`coagent_send`、`coagent_inbox`。留言会排队等待收取，不会唤醒空闲的模型。MCP 进程的工作目录或固定路径须匹配项目。若指定固定目录，只在对应项目中启用配置。

## 隐私和卸载

- 默认数据库在 `~/.coagent/coagent.sqlite`，本地明文存储。管理页面绑定随机的 127.0.0.1 端口，每次启动使用新的访问令牌。不要分享启动地址。互联组隔离是应用层规则，无法防止有同一操作系统账户文件权限的程序直接读取数据。
- 提问和回复可能包含隐私。自动遮盖常见凭据不能保证识别所有敏感内容。注入的资料可能被接收方发送到其模型提供商。仅连接可信客户端，敏感项目建议使用指定目录模式。将历史内容视为未经验证的参考信息。
- 修改已有配置前会在旁边保留 `.coagent-*.bak`，备份也可能含敏感设置。不要将这些备份、个人数据库或含临时令牌的日志提交到版本库。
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

界面测试需先构建并安装 Chrome、Edge 或设置 `CHROME_PATH`。已安装 Codex 和 Claude Code CLI 的开发机还可以运行 `npm run test:clients`。它用临时用户目录、本机模拟模型和合成对话，检查两个客户端实际发出的模型请求是否包含对方的上下文。Windows 打包需要系统 PowerShell、.NET Framework C# 编译器与 tar。详见 [第三方说明](docs/THIRD_PARTY.md)。

## English

CoAgent is a local memory bridge for Codex, Claude Code, Antigravity, DeepSeek Harness, Cursor and OpenCode. It also provides 16 [MCP presets](docs/AGENTS.md) and supports custom local stdio clients. MCP-only members require manual setup and explicit tool calls. Choose a group, choose project or global scope, then approve the relevant client hooks. CoAgent indexes supported local conversations and injects a bounded excerpt from peers on a new session. Additional MCP tools enable search and deferred messaging.

Download and extract the complete unsigned Windows x64 release, then launch `CoAgent.exe`. The interface is currently in Simplified Chinese. Codex requires hook approval. DSH requires a compatible plugin and profile patch. Local storage is plaintext. Shared context may be sent to the recipient's model provider. Disconnect groups before uninstalling. This project is independent of the client vendors.
