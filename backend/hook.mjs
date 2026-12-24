import { agents, scope } from './store.mjs'
import { nativeContext } from './resume.mjs'
export function handleHook(store, agent, input) {
  if (!agents.includes(agent) || !input) return
  if (
    agent === 'claude' &&
    (process.env.TRAE_PROJECT_DIR ||
      process.env.TRAE_ENV_FILE ||
      process.env.DEVIN_PROJECT_DIR ||
      process.env.CODEBUDDY_PROJECT_DIR ||
      process.env.OPENHANDS_EVENT_TYPE ||
      input.cursor_version ||
      input.workspace_roots ||
      (process.env.CURSOR_VERSION && process.env.CURSOR_PROJECT_DIR))
  )
    return
  const google = agent === 'antigravity'
  const evt = google ? input.hookEventName : input.hook_event_name
  const session = google ? input.conversationId : input.session_id
  const cwd = google ? (input.workspacePaths?.length === 1 ? input.workspacePaths[0] : input.cwd) : input.cwd
  if (
    !['SessionStart', 'Stop', 'UserPromptSubmit'].includes(evt) ||
    !session ||
    !cwd ||
    input.agent_id ||
    input.agent_type
  )
    return
  if (google && input.rootConversationId && input.rootConversationId !== session) return
  return store.tx(() => {
    const g = store.forAgent(agent)
    if (!g) return
    store.run('INSERT OR REPLACE INTO contact(agent,at,evt) VALUES(?,?,?)', agent, Date.now(), evt)
    if (!scope(g, cwd)) return
    const save = (role, text) => store.record(g, { session, cwd, agent, role, text, at: Date.now() })
    if (evt === 'Stop') {
      if (google) {
        if (input.terminationReason !== 'ERROR' && input.terminationReason !== 'USER_CANCELED')
          save('user', input.lastUserInput)
        return { decision: 'stop' }
      }
      save('assistant', input.last_assistant_message)
      return
    }
    if (evt === 'UserPromptSubmit') save('user', input.prompt)
    const context = nativeContext(store, g, agent, cwd, session, {
      delta: evt === 'UserPromptSubmit',
      prompt: input.prompt,
    })
    if (!context) return
    if (google) return { injectSteps: [{ systemMessage: { systemMessage: context } }] }
    return { hookSpecificOutput: { hookEventName: evt, additionalContext: context } }
  })
}
