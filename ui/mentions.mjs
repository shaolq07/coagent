const aliases = {
  claude: ['cc', 'claudecode', 'claude code'],
  codex: ['cx'],
  dsh: ['deepseek', 'deepseekharness'],
  antigravity: ['agy', 'google antigravity'],
  copilot: ['github copilot'],
  qwen: ['qwen code', 'qwencode'],
  kimi: ['kimi code'],
  vibe: ['mistral'],
  opencode: ['open code'],
}
const normalize = (s) => s.normalize('NFKC').toLowerCase()
function keys(client) {
  return [
    ...new Set(
      [client.name, client.id, ...(Object.hasOwn(aliases, client.id) ? aliases[client.id] : [])].map(
        normalize,
      ),
    ),
  ]
}
export function matching(clients, fragment) {
  const query = normalize(fragment.trim())
  return clients.filter((c) => keys(c).some((key) => key.includes(query)))
}
// Never let an unknown recipient fall through to the previously selected agent.
// Only an explicit @word boundary counts, so email addresses remain plain text.
export function mention(text, clients) {
  const positions = [...text.matchAll(/(?:^|[\s，。！？；])([@＠])/gu)]
  if (!positions.length) return null
  if (positions.length > 1) return { error: '一次只能指定一位回复成员，请保留一个 @。' }
  const m = positions[0]
  const i = m.index + m[0].length
  const after = text.slice(i)
  const choices = clients.flatMap((c) => keys(c).map((key) => ({ id: c.id, key })))
  const candidates = choices
    .filter(({ key }) => {
      return (
        normalize(after.slice(0, key.length)) === key &&
        (!after[key.length] || /[\s,.:，。：！？、\p{Script=Han}]/u.test(after[key.length]))
      )
    })
    .sort((a, b) => b.key.length - a.key.length)
  const best = candidates[0]
  // Don't consume a short alias while a multi-word name is still being typed.
  // A trailing space after the complete name confirms the recipient.
  const typed = normalize(after)
  if (best && after.length > best.key.length && choices.some(({ key }) => key.startsWith(typed))) {
    return { id: undefined, fragment: after, complete: false, body: text.slice(0, i - 1).trimStart() }
  }
  if (best && candidates[1]?.key === best.key && candidates[1].id !== best.id)
    return { error: '成员名称有歧义，请从名单中选择。' }
  const fragment = best ? after.slice(0, best.key.length) : after.split(/[\s,.:，。：！？、]/u)[0]
  const body = (
    text.slice(0, i - 1) + after.slice(fragment.length).replace(/^[\s,.:，。：！？、]+/u, '')
  ).trimStart()
  return { id: best?.id, fragment, body, complete: !!best && after.length > fragment.length }
}
