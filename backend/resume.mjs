import { statSync } from 'node:fs'
import { check, directory, memoryText, scope } from './store.mjs'

const lifetime = 24 * 60 * 60 * 1000
const eligible = "session<>'' AND role IN ('user','assistant') AND cwd IS NOT NULL"

function route(store, { agent, cwd }) {
  const group = store.forAgent(agent)
  const path = directory(cwd)
  const project = scope(group, path)
  check(project && statSync(path, { throwIfNoEntry: false })?.isDirectory(), '请选择互联组内的有效项目')
  return { group, project, keys: [group.id, agent, project] }
}

function describe(store, group, project, id) {
  const row = store.one(
    'SELECT agent,session FROM memory WHERE id=? AND gid=? AND project=? AND ' + eligible,
    id,
    group.id,
    project,
  )
  if (!row || !group.members.includes(row.agent)) return null
  const args = [group.id, project, row.agent, row.session]
  const where = ' FROM memory WHERE gid=? AND project=? AND agent=? AND session=? AND ' + eligible
  const { at, count } = store.one('SELECT MAX(at) AS at, COUNT(*) AS count' + where, ...args)
  const { title } = store.one(
    'SELECT ' + memoryText() + ' AS title' + where + " ORDER BY (role='user') DESC,at,id LIMIT 1",
    ...args,
  )
  return { id, agent: row.agent, at, count, title: title.replace(/\s+/g, ' ').slice(0, 90) }
}
function queued(store, keys) {
  return store.one(
    'SELECT anchor FROM resume_next WHERE gid=? AND agent=? AND project=? AND at>?',
    ...keys,
    Date.now() - lifetime,
  )?.anchor
}
export function deskSessions(store, p) {
  const { group, project, keys } = route(store, p)
  // Group the routing metadata first. Only decrypt one visible label for each result.
  const rows =
    p.includeItems === false
      ? []
      : store.all(
          'SELECT id,MAX(at) AS latest FROM memory WHERE gid=? AND project=? AND ' +
            eligible +
            ' GROUP BY agent,session ORDER BY latest DESC,id DESC LIMIT 30',
          group.id,
          project,
        )
  const items = rows.map((row) => describe(store, group, project, row.id)).filter(Boolean)
  const id = queued(store, keys)
  return { gid: group.id, project, items, pending: id ? describe(store, group, project, id) : null }
}
export function resumeNext(store, p) {
  return store.tx(() => {
    const { group, project, keys } = route(store, p)
    const id = p.resume
    store.run('DELETE FROM resume_next WHERE at<=?', Date.now() - lifetime)
    if (id === null) {
      store.run('DELETE FROM resume_next WHERE gid=? AND agent=? AND project=?', ...keys)
      return { pending: null }
    }
    check(group.inject, '请先开启自动加载上下文')
    check(Number.isSafeInteger(id) && id > 0, '请选择来源会话')
    const pending = describe(store, group, project, id)
    check(pending && pending.agent !== p.agent, '请在同一项目选择另一位成员的有效对话')
    store.run(
      'INSERT OR REPLACE INTO resume_next(gid,agent,project,anchor,at) VALUES(?,?,?,?,?)',
      ...keys,
      id,
      Date.now(),
    )
    return { pending }
  })
}

export function latestRecall(store, agent, group) {
  if (!group?.inject || group.paused) return null
  const row = store.one('SELECT project,at,sources FROM recall WHERE agent=? AND gid=?', agent, group.id)
  return row ? { ...row, sources: JSON.parse(row.sources) } : null
}

// Called inside the hook transaction. Never take a selection on preview or on a
// follow-up in an already open client. A queued desk task gets first priority.
export function nativeContext(store, group, agent, cwd, session, { delta = false, prompt = '' } = {}) {
  const project = scope(group, cwd)
  if (!group?.inject || !project) return ''
  const keys = [group.id, agent, project]
  const anchor = queued(store, keys)
  const fresh =
    anchor &&
    !store.one(
      'SELECT 1 FROM seen WHERE gid=? AND agent=? AND session=?',
      group.id,
      agent,
      String(session).slice(0, 200),
    )
  const resume = fresh ? anchor : undefined
  return store.context(agent, cwd, session, {
    delta,
    prompt,
    resume,
    onLoad(sources) {
      if (!sources.length) return
      if (resume)
        store.run(
          'DELETE FROM resume_next WHERE gid=? AND agent=? AND project=? AND anchor=?',
          ...keys,
          resume,
        )
      // Retain only time, project and source counts. No prompts, titles or replies.
      store.run(
        'INSERT OR REPLACE INTO recall(agent,gid,project,at,sources) VALUES(?,?,?,?,?)',
        agent,
        group.id,
        project,
        Date.now(),
        JSON.stringify(sources),
      )
    },
  })
}
