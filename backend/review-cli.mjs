import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { parse } from 'jsonc-parser'

// The project may contain hooks, MCP servers or other executable settings.
// Start each turn outside the project. Only fixed tool restrictions go into
// temporary files. The prompt and selected context are passed on stdin.
const instruction = '请仅根据提问和所附材料回答。无需调用工具，缺少的信息请明确指出。'
function isolated(configure) {
  return {
    preparing: '正在准备只读会话',
    workspace(command, env) {
      const parent = realpathSync(tmpdir())
      const cwd = mkdtempSync(join(parent, 'coagent-review-'))
      function cleanup() {
        try {
          if (dirname(cwd) === parent && realpathSync(cwd) === cwd)
            rmSync(cwd, { recursive: true, force: true, maxRetries: 2 })
        } catch {
          // A client can lock its working directory briefly after exiting.
        }
      }
      function config(file, data) {
        const path = join(cwd, file)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data), {
          flag: 'wx',
          mode: 0o600,
        })
        return path
      }
      try {
        const name = 'coagent-' + randomUUID().slice(0, 8)
        const { args = [], error } = configure({ config, name, cwd, env })
        return { cwd, args: [...command.args, ...args], cleanup, error }
      } catch (err) {
        cleanup()
        throw err
      }
    },
    parse(text) {
      const result = stripVTControlCharacters(text).trim()
      if (!result) throw Error('客户端未返回回答')
      return result
    },
  }
}

// A replacement Amp settings file must never silently switch the user's
// endpoint or proxy. Leave such setups to the existing interactive client.
function customAmpServer(env) {
  const root = env.USERPROFILE || env.HOME
  if (env.AMP_URL || env.AMP_PROXY || !root || !isAbsolute(root)) return true
  for (const ext of ['json', 'jsonc']) {
    try {
      const errors = []
      const settings = parse(readFileSync(join(root, '.config/amp/settings.' + ext), 'utf8'), errors, {
        allowTrailingComma: true,
      })
      if (errors.length || settings?.['amp.url'] || settings?.['amp.proxy']) return true
    } catch (err) {
      if (err.code !== 'ENOENT') return true
    }
  }
  return false
}

// Both clients emit an explicit terminal result. Discard user echoes,
// startup diagnostics, intermediate reasoning, and any partial response.
function terminalAnswer(text) {
  const last = JSON.parse(text.trim().split('\n').at(-1))
  if (
    last?.type !== 'result' ||
    last.subtype !== 'success' ||
    last.is_error !== false ||
    typeof last.result !== 'string' ||
    !last.result.trim()
  )
    throw Error('客户端未完成本次回答')
  return last.result.trim()
}

export const reviewCli = {
  // https://geminicli.com/docs/reference/policy-engine/
  // Preserve system policy and the CLI's own auth. Supply a user-tier deny
  // rule at maximum priority as well as plan mode; never request tool grants.
  gemini: {
    bins: ['gemini'],
    modules: [
      'node_modules/@google/gemini-cli/bundle/gemini.js',
      'node_modules/@google/gemini-cli/dist/index.js',
    ],
    env: { NO_BROWSER: 'true' },
    authRequired: /please (?:log|sign) in|authentication required|enter the authorization code/i,
    ...isolated(({ config, name }) => {
      config('.gemini/settings.json', {
        hooksConfig: { enabled: false },
        tools: { exclude: ['*'] },
        mcp: { excluded: ['*'] },
      })
      const policy = 'coagent.toml'
      config(policy, '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n')
      return {
        args: [
          '--approval-mode',
          'plan',
          '--policy',
          policy,
          '--extensions',
          'none',
          '--allowed-mcp-server-names',
          name,
          '--output-format',
          'json',
          '--prompt',
          instruction,
        ],
      }
    }),
    // Gemini expands @file references and leading slash commands *before*
    // tool policy is consulted, even for non-interactive input.
    encode: (text) => '来自协作台的材料和问题：\n' + text.replaceAll('@', '\\@'),
    parse(text) {
      const result = JSON.parse(text)
      if (
        result.error ||
        result.stats?.tools?.totalCalls > 0 ||
        typeof result.response !== 'string' ||
        !result.response.trim()
      )
        throw Error('Gemini 未完成本次回答')
      return result.response.trim()
    },
  },
  // https://www.kimi.com/code/docs/en/kimi-code-cli/customization/agents
  // An empty allowlist is explicit. Omitting tools would enable all tools.
  kimi: {
    bins: ['kimi'],
    modules: ['node_modules/@moonshot-ai/kimi-code/dist/main.mjs'],
    ...isolated(({ config, name, cwd }) => {
      const profile = config(
        name + '.md',
        [
          '---',
          'name: ' + name,
          'description: Answer from the supplied context only',
          'tools: []',
          'subagents: []',
          '---',
          instruction,
        ].join('\n'),
      )
      const skills = join(cwd, 'skills')
      mkdirSync(skills)
      return {
        args: [
          '--agent-file',
          profile,
          '--skills-dir',
          skills,
          '--prompt',
          '--stdin',
          '--output-format',
          'stream-json',
        ],
      }
    }),
    parse(text) {
      let answer
      for (const line of text.trim().split('\n')) {
        if (!line.trim()) continue
        const event = JSON.parse(line)
        if (event.role === 'assistant' && !event.tool_calls?.length) answer = event.content
      }
      if (typeof answer !== 'string' || !answer.trim()) throw Error('Kimi 未完成本次回答')
      return answer.trim()
    },
  },
  // https://ampcode.com/docs/cli/settings
  amp: {
    bins: [
      'amp',
      'node_modules/@ampcode/cli/bin/amp',
      'node_modules/@sourcegraph/amp/node_modules/@ampcode/cli/bin/amp',
    ],
    homeBin: '.amp/bin',
    env: { AMP_SKIP_UPDATE_CHECK: '1', AMP_TOOLBOX: '' },
    ...isolated(({ config, env }) => {
      if (customAmpServer(env))
        return { error: '无法确认 Amp 的默认服务设置，任务未发送。请在原客户端中使用。' }
      const settings = config('settings.json', {
        'amp.tools.disable': ['*'],
        'amp.mcpServers': {},
        'amp.dangerouslyAllowAll': false,
        'amp.updates.mode': 'disabled',
      })
      return { args: ['--settings-file', settings, '--execute', instruction, '--stream-json'] }
    }),
    parse: terminalAnswer,
  },
  // https://kiro.dev/docs/custom-agents/configuration-reference/
  // V3 applies the deny rule ahead of grants. A random explicit profile
  // avoids ever relying on the user's default agent or tool permissions.
  kiro: {
    bins: ['kiro-cli'],
    homeBin: '.kiro/bin',
    ...isolated(({ config, name }) => {
      config('.kiro/agents/' + name + '.json', {
        name,
        description: 'Review supplied context only',
        prompt: instruction,
        tools: ['read'],
        permissions: { rules: [{ capability: 'all', effect: 'deny' }] },
        includeMcpJson: false,
        includePowers: false,
        mcpServers: {},
        resources: [],
      })
      return { args: ['chat', '--v3', '--no-interactive', '--agent', name] }
    }),
  },
  // https://www.codebuddy.ai/docs/cli/cli-reference
  // --tools controls built-ins. --strict-mcp-config separately excludes MCP.
  codebuddy: {
    bins: ['codebuddy'],
    modules: ['node_modules/@tencent-ai/codebuddy-code/bin/codebuddy'],
    ...isolated(() => ({
      args: [
        '--print',
        '--agent',
        'cli',
        '--no-session-persistence',
        '--setting-sources',
        'user',
        '--settings',
        '{"disableAllHooks":true}',
        '--strict-mcp-config',
        '--permission-mode',
        'dontAsk',
        '--tools',
        '',
        '--input-format',
        'text',
        '--output-format',
        'stream-json',
        '--verbose',
      ],
    })),
    parse: terminalAnswer,
  },
}
