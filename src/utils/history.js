import { queues, reason } from './diagnostics.js'
import { safePart } from './queue.js'
import { fileOptions } from './aria.js'

const norm = path => String(path || '').replaceAll('\\', '/').replace(/\/+$/, '')
const sameSize = (a, b) => Number(a) > 0 && Number(a) === Number(b)
const labels = {
  new: '未推送', accepted: '已推送', active: '下载中', waiting: '等待中', paused: '已暂停',
  complete: '已完成', error: '下载失败', removed: '已取消', uncertain: '待核对', possible: '疑似已推送'
}
export const retryable = state => ['new', 'error', 'removed'].includes(state)
export const needsCheck = state => ['possible', 'uncertain'].includes(state)
export const isSent = state => !retryable(state) && !needsCheck(state)
export function historyScope(account, host) {
  if (!account || !host) return ''
  const url = new URL(host)
  return 'pikpakHelper.history.v1:' + JSON.stringify([account, url.origin + url.pathname])
}

// CDN 文件标识只在本轮同步内比较，不是网盘文件 ID。摘要不携带链接或用户标识。
export function taskSummary(task, sources) {
  const file = task.files?.length === 1 ? task.files[0] : null
  const path = norm(file?.path)
  let pikpak = false
  const identities = new Set()
  const hosts = new Set()
  const links = new Set(file?.uris?.map(item => item.uri))
  for (const uri of links) {
    let url
    try { url = new URL(uri) } catch { continue }
    if (!/^https?:$/.test(url.protocol)) continue
    hosts.add(url.hostname)
    if (!/(^|\.)mypikpak\.com$|^dl\.pikpak\.(site|io)$/.test(url.hostname)) continue
    pikpak = true
    const user = url.searchParams.get('userid')
    const id = url.searchParams.get('fileid')
    if (sources && user && id) {
      const key = JSON.stringify([user, id, url.searchParams.get('g')])
      if (!sources.has(key)) sources.set(key, Symbol())
      identities.add(sources.get(key))
    }
  }
  const source = identities.size === 1 ? [...identities][0] : undefined
  return {
    gid: task.gid, status: task.status, size: Number(task.totalLength || file?.length),
    done: Number(task.completedLength), path, name: path.split('/').pop(), pikpak: pikpak && identities.size <= 1, source, hosts: [...hosts]
  }
}

// 失败的分页不丢弃之前的有效项。队列之间独立，异常项不影响其它任务。
export async function readTaskSnapshot(call, cancelled = () => false) {
  const sources = new Map()
  const keys = ['gid', 'status', 'totalLength', 'completedLength', 'files']
  const checks = {}
  async function read(method) {
    const start = Date.now()
    const out = new Map()
    let skipped = 0, failure = ''
    const paged = method !== 'tellActive'
    try {
      for (let offset = 0; !cancelled(); offset += 200) {
        const response = await call('aria2.' + method, paged ? [offset, 200, keys] : [keys])
        if (response?.error) throw response.error
        if (!Array.isArray(response?.result)) throw new Error('响应格式异常')
        const before = out.size
        for (const row of response.result) {
          if (typeof row?.gid !== 'string' || !row.gid ||
              !['active','waiting','paused','complete','error','removed'].includes(row.status) ||
              (row.files != null && !Array.isArray(row.files))) { skipped++; continue }
          try { out.set(row.gid, taskSummary(row, sources)) } catch { skipped++ }
        }
        if (!paged || response.result.length < 200) break
        if (out.size === before) throw new Error(skipped ? '响应格式异常' : '任务分页重复')
      }
    } catch (e) { failure = reason(e) }
    const label = failure || (skipped ? '格式异常，跳过 ' + skipped + ' 项' : '正常')
    checks[method] = { ok: !failure && !skipped, label, count: out.size, ms: Date.now() - start }
    return out
  }
  const [active, waiting, stopped] = await Promise.all(queues.map(read))
  const tasks = new Map([...waiting, ...active, ...stopped])
  const ok = queues.filter(k => checks[k].ok).length
  const mode = ok === 3 ? 'full' : ok || tasks.size ? 'partial' : 'local'
  return { tasks, mode, checks }
}

export function recordFor(row, config, gid, status, origin = 'push', path = '') {
  const options = fileOptions({ name: row.name, path: Array.isArray(row.path) ? row.path : [] }, { path: config.path, params: '' })
  return {
    id: row.id, name: row.name, size: Number(row.size) || 0,
    parents: [...new Set([...(row.parents || []), row.parent_id].filter(Boolean))],
    path: path || [norm(options.dir), options.out].filter(Boolean).join('/'),
    gid, status, origin, at: Date.now()
  }
}

export function describe(record, tasks, offline = false) {
  const live = tasks.get(record?.gid)
  let state = live?.status || record?.status || 'new'
  if (!live && ['active','waiting','paused'].includes(state)) state = 'accepted'
  let label = labels[state] || '已推送'
  if (state === 'active' && live?.size > 0) label += ' ' + Math.min(99, Math.floor(100 * live.done / live.size)) + '%'
  if (offline && live) label += ' · 上次'
  return { state, label, record }
}

// 优先匹配 GID。仅当来源、大小、完整落盘路径和双向唯一性都能核对时才自动认领旧任务。
export function reconcile(rows, records, tasks, config, partial = false) {
  const files = new Map(rows.map(r => [r.id, r]))
  const changes = new Map()
  const candidates = new Map()
  const claimed = new Map()
  const names = new Map()
  const proposals = new Map()
  const propose = (task, row) => {
    if (!proposals.has(task.gid)) proposals.set(task.gid, [])
    proposals.get(task.gid).push({ task, row })
  }
  for (const rec of records.values()) {
    if (!rec.gid) continue
    const live = tasks.get(rec.gid)
    // 旧任务的自动推断可以被后来发现的同名文件推翻；真实回执和人工确认不可被覆盖。
    if (!partial && rec.origin === 'sync' && live && !retryable(live.status)) propose(live, rec)
    else claimed.set(rec.gid, rec.id)
    if (live && rec.status !== live.status) changes.set(rec.id, { ...rec, status: live.status })
  }
  for (const t of tasks.values()) {
    if (!t.name || !t.gid) continue
    if (!names.has(t.name)) names.set(t.name, [])
    names.get(t.name).push(t)
  }
  // 在 Aria2 重试会生成新 GID。旧回执和新任务都在时，也能核对未打开目录的记录。
  const retries = new Map()
  for (const rec of records.values()) {
    const live = tasks.get(rec.gid)
    if (partial || rec.origin !== 'push' || !live?.source || !retryable(live.status) || !live.path) continue
    const matches = (names.get(live.name) || []).filter(t =>
      !retryable(t.status) && t.source === live.source && t.path === live.path && sameSize(rec.size, t.size))
    if (matches.length !== 1) continue
    const [task] = matches
    if (claimed.has(task.gid) || proposals.has(task.gid)) continue
    retries.set(task.gid, retries.has(task.gid) ? null : rec)
  }
  for (const [gid, rec] of retries) {
    if (!rec) continue
    const task = tasks.get(gid)
    claimed.set(gid, rec.id)
    changes.set(rec.id, { ...rec, gid, path: task.path, status: task.status })
  }
  for (const row of files.values()) {
    const old = changes.get(row.id) || records.get(row.id)
    if (old && isSent(old.status)) continue
    const list = (names.get(safePart(row.name)) || []).filter(t =>
      t.gid !== old?.gid && (!t.size || sameSize(row.size, t.size)))
    if (!list.length) continue
    const expected = recordFor(row, config, '', 'accepted')
    const original = tasks.get(old?.gid)
    const savedPath = old?.gid && (original?.path || norm(old.path))
    const sameSource = t => !original?.source || t.source === original.source
    const strict = list.filter(t => t.pikpak && sameSource(t) && sameSize(row.size, t.size) &&
      (savedPath ? t.path === savedPath :
        t.path === expected.path || (config.path && t.path === norm(config.path) + '/' + safePart(row.name))))
    const relevant = list.filter(t => !retryable(t.status))
    if (relevant.length) candidates.set(row.id, relevant.map(t => ({
      ...t, claimed: claimed.has(t.gid), reason: !t.pikpak ? '无法从任务链接确认 PikPak 来源' :
        !sameSource(t) ? '无法确认与原下载来自同一文件' :
        !t.size ? '任务尚未返回文件大小' : !strict.includes(t) ? '保存路径不同' :
        claimed.has(t.gid) ? '该任务已关联其他文件' : '多个文件或任务符合匹配条件'
    })))
    // 有原始来源的推送回执已做过全局核对。局部列表不能绕过多条回执间的冲突。
    if (partial) continue
    if (original?.source && old.origin === 'push') continue
    const accepted = strict.filter(t => !retryable(t.status))
    const exact = accepted.length ? accepted : strict
    if (exact.length !== 1 || claimed.has(exact[0].gid)) continue
    const task = exact[0]
    if (retryable(task.status) && (old || relevant.length)) continue
    propose(task, row)
  }
  for (const matches of proposals.values()) {
    const conflict = matches.length > 1 || matches.some(({ row }) => records.get(row.id)?.conflict === matches[0].task.gid)
    if (conflict) {
      for (const { task, row } of matches) {
        const reason = '多个网盘文件同名且大小相同，无法确定对应关系'
        candidates.set(row.id, [{ ...task, reason }])
        const old = records.get(row.id)
        if (old?.conflict !== task.gid) {
          const record = old || recordFor(row, config, '', 'uncertain', 'sync', task.path)
          changes.set(row.id, { ...record, gid: '', status: 'uncertain', conflict: task.gid })
        }
      }
      continue
    }
    const [{ task, row }] = matches
    if (records.get(row.id)?.gid === task.gid) continue
    const matched = recordFor(row, config, task.gid, task.status, 'sync', task.path)
    const parents = records.get(row.id)?.parents
    if (parents) matched.parents = [...new Set([...parents, ...matched.parents])]
    changes.set(row.id, matched)
    candidates.delete(row.id)
  }
  return { changes, candidates }
}

export function splitPlan(items, status, includeSent = false) {
  const send = [], skipped = [], pending = []
  for (const row of items) {
    const state = status(row).state
    if (needsCheck(state)) pending.push(row)
    else if (isSent(state) && !includeSent) skipped.push(row)
    else send.push(row)
  }
  return { send, skipped, pending }
}

export function folderStatus(ids, stateOf, previous) {
  if (!ids) return previous ? { state: 'history', label: '曾推送' } : { state: 'unknown', label: '未核对' }
  let done = 0, pending = 0
  for (const id of ids) {
    const state = stateOf(id)
    if (isSent(state)) done++
    if (needsCheck(state)) pending++
  }
  const total = ids.size
  if (!total) return { state: 'empty', label: '空文件夹' }
  if (done === total) return { state: 'complete', label: '全部已推送 ' + done + '/' + total }
  if (pending) return { state: 'uncertain', label: '已推 ' + done + '/' + total + ' · ' + pending + ' 待核对' }
  return { state: done ? 'partial' : 'new', label: '已推送 ' + done + '/' + total }
}
