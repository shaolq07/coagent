import { spawnSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto'
import { constants, closeSync, fstatSync, fsyncSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// Each encrypted field is a SQLite BLOB: random 96-bit nonce, ciphertext and
// 128-bit authentication tag. Bind each field to its role and routing metadata.
function seal(key, text, ...identity) {
  if (text === null) return null
  if (typeof text !== 'string') throw Error('无法升级未知版本的本地数据。')
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(JSON.stringify(identity)))
  return Buffer.concat([nonce, cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()])
}

function reveal(key, blob, ...identity) {
  if (blob === null) return null
  try {
    if (!(blob instanceof Uint8Array) || blob.length < 28) throw Error()
    const decipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12), { authTagLength: 16 })
    decipher.setAAD(Buffer.from(JSON.stringify(identity)))
    decipher.setAuthTag(blob.subarray(-16))
    return Buffer.concat([decipher.update(blob.subarray(12, -16)), decipher.final()]).toString('utf8')
  } catch {
    throw Error('本地加密数据校验失败。请检查用户账户、密钥和数据文件，勿删除原文件。')
  }
}

function pipe(command, args, input = '') {
  return spawnSync(command, args, { windowsHide: true, timeout: 12000, encoding: 'utf8', input })
}

function dpapi(input, protect) {
  // Only the packaged entry point next to its own Node runtime uses the tray.
  // A source checkout must never run an executable from a project or data dir.
  const root = dirname(import.meta.dirname)
  const packaged =
    import.meta.filename === join(root, 'backend', 'main.mjs') &&
    process.execPath.toLowerCase() === join(root, 'node.exe').toLowerCase()
  // One line per invocation. A hook or MCP host may keep inherited pipe
  // handles open, so the helper must not require EOF to process a request.
  const data = input.toString('base64') + '\n'
  const result = packaged
    ? pipe(join(root, 'CoAgent.exe'), [protect ? '--vault-seal' : '--vault-open'], data)
    : pipe(
        join(
          process.env.SystemRoot || 'C:\\Windows',
          'System32',
          'WindowsPowerShell',
          'v1.0',
          'powershell.exe',
        ),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `
        $ErrorActionPreference = 'Stop'
        [void][Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a')
        $bytes = [Convert]::FromBase64String([Console]::In.ReadLine())
        $purpose = [Text.Encoding]::UTF8.GetBytes('CoAgent.Memory.v1')
        $out = [Security.Cryptography.ProtectedData]::${protect ? 'Protect' : 'Unprotect'}($bytes, $purpose, 'CurrentUser')
        [Console]::Out.Write([Convert]::ToBase64String($out))`,
        ],
        data,
      )
  if (result.error?.code === 'ETIMEDOUT') throw Error('访问 Windows 用户密钥超时，请重试。')
  if (result.status !== 0 || !result.stdout)
    throw Error('无法访问 Windows 用户密钥。请使用原 Windows 账户重试。')
  return Buffer.from(result.stdout, 'base64')
}

// One wrapping key per login keychain, not one entry per project or test run.
function keychain(create) {
  const security = '/usr/bin/security'
  const item = ['-a', 'CoAgent', '-s', 'dev.coagent.memory.v1']
  const find = () => pipe(security, ['find-generic-password', ...item, '-w'])
  let result = find()
  if (create && result.status === 44) {
    // Use the CLI's stdin command mode. Never pass the secret in argv. No -U:
    // if another process wins the create race, always read its key back.
    const value = randomBytes(32).toString('hex')
    pipe(security, ['-i'], 'add-generic-password ' + item.join(' ') + ' -w ' + value + '\n')
    result = find()
  }
  if (result.status !== 0 || !/^[0-9a-f]{64}$/.test(result.stdout.trim()))
    throw Error('无法读取 CoAgent 钥匙串。请解锁原 macOS 登录钥匙串后重试。')
  return Buffer.from(result.stdout.trim(), 'hex')
}

// Other Unix systems use a separate, owner-only file. Do not silently fall
// back to it when either platform vault is unavailable or refuses access.
function keyFile(data, create) {
  const path = join(data, 'vault.key')
  if (create) {
    let fd
    try {
      fd = openSync(path, 'wx', 0o600)
      writeFileSync(fd, randomBytes(32))
      fsyncSync(fd)
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size !== 32 || stat.uid !== process.getuid() || stat.mode & 0o077)
      throw Error('本机 vault.key 无效。请检查密钥文件的所有者和权限。')
    return readFileSync(fd)
  } finally {
    closeSync(fd)
  }
}

function keys(data, row) {
  const protection =
    process.platform === 'win32' ? 'dpapi' : process.platform === 'darwin' ? 'keychain' : 'file'
  if (row && (row.version !== 1 || row.protection !== protection))
    throw Error('加密数据与当前平台或版本不匹配。请在原平台和用户账户下打开。')
  let key, wrapped
  if (protection === 'dpapi') {
    key = row ? dpapi(Buffer.from(row.wrapped), false) : randomBytes(32)
    wrapped = row?.wrapped || dpapi(key, true)
  } else {
    const master = protection === 'keychain' ? keychain(!row) : keyFile(data, !row)
    key = row ? Buffer.from(reveal(master, row.wrapped, 'data-key'), 'base64') : randomBytes(32)
    wrapped = row?.wrapped || seal(master, key.toString('base64'), 'data-key')
    master.fill(0)
  }
  if (key.length !== 32 || (row && reveal(key, row.probe, 'check') !== 'CoAgent'))
    throw Error('无法验证 CoAgent 的数据密钥。')
  return { key, protection, wrapped }
}

const metadata = 'SELECT * FROM vault WHERE id=1'
const migrate = `
  UPDATE groups SET cfg=coagent_seal(cfg,'group',id);
  UPDATE memory SET body=coagent_seal(body,'memory',gid,agent,project,coagent_index(fingerprint)),
    fingerprint=coagent_index(fingerprint);
  UPDATE forgotten SET fingerprint=coagent_index(fingerprint);
  UPDATE mail SET body=coagent_seal(body,'mail',gid,sender,recipient,project,at);
  UPDATE desk_tasks SET
    question=coagent_seal(question,'question',id,gid,agent,project),
    context=coagent_seal(context,'context',id,gid,agent,project),
    answer=coagent_seal(answer,'answer',id,gid,agent,project);`

// An older launcher can still have an open connection during an upgrade.
// Disallow its plaintext inserts and updates, including INSERT OR IGNORE.
const fields = {
  groups: ['cfg'],
  memory: ['body'],
  mail: ['body'],
  desk_tasks: ['question', 'context', 'answer'],
}
function preventPlaintext(db) {
  for (const [table, columns] of Object.entries(fields)) {
    const invalid = columns.map((c) => `(NEW.${c} IS NOT NULL AND typeof(NEW.${c}) <> 'blob')`).join(' OR ')
    for (const op of ['INSERT', 'UPDATE']) {
      db.exec(`CREATE TRIGGER vault_${table}_${op} BEFORE ${op} ON ${table}
        WHEN ${invalid} BEGIN SELECT RAISE(ABORT,'CoAgent 0.4+ required'); END`)
    }
  }
}

export function openVault(store, data, existing) {
  const db = store.db
  db.exec(
    'CREATE TABLE IF NOT EXISTS vault(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL,protection TEXT NOT NULL,wrapped BLOB NOT NULL,probe BLOB NOT NULL,cleanup INTEGER NOT NULL)',
  )
  const init = (row) => {
    const { key, protection, wrapped } = keys(data, row)
    const indexKey = Buffer.from(hkdfSync('sha256', key, '', 'CoAgent.Fingerprints.v1', 32))
    // Keep old deduplication/tombstone semantics without leaving a searchable
    // unkeyed hash of each conversation in a copy of the database.
    const mark = (hash) => createHmac('sha256', indexKey).update(hash).digest('hex')
    const options = { directOnly: true, varargs: true }
    db.function('coagent_read', options, (blob, ...ids) => reveal(key, blob, ...ids))
    db.function('coagent_seal', options, (text, ...ids) => seal(key, text, ...ids))
    if (!row) {
      db.function('coagent_index', { directOnly: true }, mark)
      db.exec(migrate)
      preventPlaintext(db)
      store.run(
        'INSERT INTO vault VALUES(1,1,?,?,?,?)',
        protection,
        wrapped,
        seal(key, 'CoAgent', 'check'),
        Number(existing),
      )
    }
    return {
      mark,
      seal: (text, ...ids) => seal(key, text, ...ids),
      close() {
        key.fill(0)
        indexKey.fill(0)
      },
    }
  }
  const previous = store.one(metadata)
  // Check again inside the write transaction in case a hook started first.
  const vault = previous ? init(previous) : store.tx(() => init(store.one(metadata)))
  const { protection, cleanup } = previous || store.one(metadata)
  if (cleanup) {
    // A reader may still pin pre-migration pages. A persistent flag retries on
    // next open, including after an interrupted VACUUM or checkpoint.
    try {
      db.exec('VACUUM')
      if (!store.one('PRAGMA wal_checkpoint(TRUNCATE)').busy)
        store.run('UPDATE vault SET cleanup=0 WHERE id=1')
    } catch (e) {
      if (e.errcode !== 5 && e.errcode !== 6) throw e
    }
  }
  store.encryption = { algorithm: 'AES-256-GCM', protection, cleanupPending: !!store.one(metadata).cleanup }
  return vault
}
