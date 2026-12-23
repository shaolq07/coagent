/** Display-only instructions. Do not load or edit any agent configuration. */
export function mcpConfig(agent, executable, args) {
  if (
    typeof executable !== 'string' ||
    !executable.trim() ||
    !Array.isArray(args) ||
    !args.every((arg) => typeof arg === 'string')
  ) {
    throw new TypeError('MCP 启动命令或参数不正确')
  }

  const command = JSON.stringify(executable)
  const argv = JSON.stringify(args)
  switch (agent) {
    case 'codex':
      return [
        '在受信任项目的 .codex/config.toml 中添加或更新以下区块，保留其他配置。重启 Codex 后用 /mcp 检查连接。',
        '',
        '[mcp_servers.coagent]',
        `command = ${command}`,
        `args = ${argv}`,
      ].join('\n')
    case 'claude':
    case 'antigravity': {
      const guide =
        agent === 'claude'
          ? '合并到项目根目录的 .mcp.json，保留已有的 mcpServers 条目。在该项目中重新打开 Claude Code，按提示批准 coagent。'
          : '合并到项目的 .agents/mcp_config.json，保留已有的 mcpServers 条目。确认工作区可信后重新加载 Antigravity。'
      const config = { mcpServers: { coagent: { command: executable, args } } }
      return guide + '\n\n' + JSON.stringify(config, null, 2)
    }
    case 'dsh':
      return [
        '将以下 YAML 保存为本地文件 coagent.cordis.yml，在目标项目目录中运行 dsh web --patch coagent.cordis.yml。仅供本次启动的 DeepSeek Harness 使用。',
        '',
        '- insert:',
        '    - id: mcp-coagent',
        "      name: '@deepseek-ai/dsh-mcp-client'",
        '      config:',
        '        serverName: coagent',
        '        transport: stdio',
        `        command: ${command}`,
        `        args: ${argv}`,
        '        cwd: !!js process.cwd()',
      ].join('\n')
    default:
      throw new RangeError('此客户端暂不支持生成 MCP 配置')
  }
}
