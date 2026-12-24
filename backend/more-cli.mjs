// All four CLIs accept a prompt on stdin. Keep user input out of argv, and
// do not retry a rejected permission flag with the client's default mode.
// Text modes here print the answer on stdout and diagnostics on stderr.
function answer(text) {
  const body = text.trim()
  if (!body) throw Error('命令行未返回回答')
  return body
}

export const moreCli = {
  // https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/README.md
  // DSH's "never" rejects escalation. Older Desktop wrappers without the
  // headless permission options are intentionally not launched as a GUI.
  dsh: {
    bins: ['dsh'],
    modules: ['node_modules/@deepseek-ai/dsh/lib/bin.js'],
    args: ['--profile', 'headless', '--permission-mode', 'read-only', '--approval-policy', 'never', '-'],
    parse: answer,
  },
  // https://docs.qoder.com/cli/cli-reference
  // --allowed-tools alone would only pre-approve listed tools. --tools
  // actually restricts the surface, including the ability to run a shell.
  qoder: {
    bins: ['qoder'],
    modules: ['node_modules/@qoder-ai/qodercli/bundle/qoder-npm-dispatcher.cjs'],
    args: [
      '--print',
      '--no-session-persistence',
      '--strict-mcp-config',
      '--permission-mode',
      'dont_ask',
      '--tools=Read,Grep,Glob',
      '--input-format',
      'text',
      '--output-format',
      'text',
    ],
    parse: answer,
  },
  // https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference
  // Redirected stdin selects non-interactive mode without a -p argument.
  copilot: {
    bins: ['copilot'],
    modules: ['node_modules/@github/copilot/npm-loader.js'],
    args: [
      '--available-tools=view,grep,glob',
      '--deny-tool=write,shell',
      '--disable-builtin-mcps',
      '--disable-mcp-server=computer-use',
      '--no-custom-instructions',
      '--no-ask-user',
      '--no-color',
      '--silent',
    ],
    env: { COPILOT_ALLOW_ALL: 'false', COPILOT_ASSISTED_APPROVAL: 'false' },
    parse: answer,
  },
  // https://docs.mistral.ai/vibe/code/cli/work-with-cli
  // Plan mode alone can still leave a write-capable shell available.
  vibe: {
    bins: ['vibe'],
    modules: [],
    args: ['--approval-policy', 'ask', '--enabled-tools', 'read_file', '--enabled-tools', 'grep', '-p'],
    parse: answer,
  },
}
