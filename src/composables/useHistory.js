import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { isFolder } from '../utils/queue.js'
import { describe, folderStatus, historyScope, isSent, needsCheck, reconcile, recordFor, retryable } from '../utils/history.js'

export function useHistory(source, service, config, stage, rows, chosen, trail) {
  const { readHistory, saveHistory, canPersist } = service.storage
  const records = shallowRef(new Map())
  const tasks = shallowRef(new Map())
  const candidates = shallowRef(new Map())
  const members = shallowRef(new Map())
  const cached = shallowRef([])
  const scanned = shallowRef([])
  const syncing = ref(false)
  const warning = ref('')
  const offline = ref(false)
  const syncTime = ref('')
  const owner = ref(source.scope)
  const key = computed(() => {
    try { return historyScope(owner.value, config.value.host) } catch { return '' }
  })
  const storageNote = computed(() => warning.value || (!config.value.host ? '' :
    !key.value ? '无法识别账号，本次仅保留临时记录。' :
    !canPersist ? '当前油猴缺少存储权限，记录仅在本页有效。请更新安装脚本。' : ''))
  const known = computed(() => {
    const files = new Map()
    for (const r of [...cached.value, ...rows.value, ...chosen.value, ...scanned.value]) {
      if (!isFolder(r) && !r.missing) files.set(r.id, r)
    }
    return files
  })
  let serial = 0, cacheRun = 0, pending, disposed = false
  const ignored = new Set()

  function reload() {
    if (!key.value || warning.value) return
    try { records.value = readHistory(key.value) }
    catch { warning.value = '读取推送记录失败，当前仅显示本次结果。' }
  }
  function commit(updates) {
    if (!updates.size) return
    const next = new Map(records.value)
    for (const [id, record] of updates) next.set(id, record)
    records.value = next
    if (!warning.value) {
      try { saveHistory(key.value, next) }
      catch { warning.value = '历史记录写入失败，本次结果仅在当前窗口保留。' }
    }
  }
  function match() {
    if (!config.value.host) return
    reload()
    const files = [...known.value.values()].filter(item => !ignored.has(item.id))
    const result = reconcile(files, records.value, tasks.value, config.value)
    candidates.value = result.candidates
    commit(result.changes)
  }

  function sync() {
    if (!config.value.host || disposed) return
    if (pending) return pending
    const request = ++serial
    const stale = () => disposed || request !== serial
    syncing.value = true
    pending = (async () => {
      try {
        const incoming = await service.tasks(config.value, stale)
        if (stale()) return
        tasks.value = incoming
        offline.value = false
        match()
        syncTime.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
      } catch {
        if (!stale()) offline.value = true
      } finally {
        if (!stale()) { pending = null; syncing.value = false }
      }
    })()
    return pending
  }
  watch([key, config], () => {
    serial++
    pending = null
    records.value = new Map()
    tasks.value = new Map()
    candidates.value = new Map()
    ignored.clear()
    syncing.value = offline.value = false
    warning.value = syncTime.value = ''
    reload()
    sync()
  }, { immediate: true, flush: 'sync' })
  watch(rows, async list => {
    if (!owner.value) {
      const id = list.find(r => r.user_id)?.user_id
      if (id) owner.value = 'drive:' + id
    }
    const run = ++cacheRun
    const stop = () => disposed || run !== cacheRun
    cached.value = []
    const folders = list.filter(isFolder)
    try {
      const result = await source.cachedChildren(folders, stop)
      if (!stop()) cached.value = result
    } catch { /* 缓存缺失仍可手动核对 */ }
  }, { immediate: true })
  watch(known, () => { if (stage.value !== 'sending') match() })
  watch(rows, () => {
    const current = trail.value.at(-1)?.id
    if (!current || !members.value.has(current)) return
    // 子目录重新加载后，之前扫描的祖先计数可能过期。
    const next = new Map(members.value)
    for (const part of trail.value) next.delete(part.id)
    members.value = next
  })
  const interval = setInterval(() => {
    if (!document.hidden && stage.value === 'pick' && !offline.value) sync()
  }, 10000)
  onScopeDispose(() => { disposed = true; clearInterval(interval) })

  function remember(scan) {
    if (scan.failed.length) {
      members.value = new Map()
      return
    }
    const next = new Map(members.value)
    for (const [id, ids] of scan.members) next.set(id, ids)
    members.value = next
    const all = new Map(scanned.value.map(r => [r.id, r]))
    for (const r of scan.allFiles) all.set(r.id, r)
    scanned.value = [...all.values()]
    match()
  }
  function fileStatus(id) {
    const record = records.value.get(id)
    const possible = candidates.value.get(id)
    if (ignored.has(id) && record?.status === 'uncertain') return describe(null, tasks.value)
    if (possible?.length && !ignored.has(id)) {
      const hint = possible.length === 1 ? describe(possible[0], tasks.value, offline.value).label : ''
      return { state: 'possible', label: '疑似已推送' + (hint ? ' · ' + hint : ''), possible, record }
    }
    return describe(record, tasks.value, offline.value)
  }
  const parentPending = computed(() => {
    const pending = new Set()
    for (const [id] of candidates.value) {
      const file = known.value.get(id)
      if (file?.parent_id && !ignored.has(id)) pending.add(file.parent_id)
    }
    for (const entry of records.value.values()) {
      if (entry.status === 'uncertain' && !ignored.has(entry.id)) for (const id of entry.parents) pending.add(id)
    }
    return pending
  })
  const parentHistory = computed(() => {
    const seen = new Set()
    for (const record of records.value.values()) {
      if (isSent(record.status)) for (const id of record.parents) seen.add(id)
    }
    return seen
  })
  function status(row) {
    if (!isFolder(row)) return fileStatus(row.id)
    if (!members.value.has(row.id) && parentPending.value.has(row.id)) {
      return { state: 'uncertain', label: '有待核对项' }
    }
    return folderStatus(members.value.get(row.id), id => fileStatus(id).state, parentHistory.value.has(row.id))
  }
  function category(row) {
    const { state } = status(row)
    if (row.missing) return 'check'
    if (state === 'error' || state === 'removed') return 'failed'
    if (needsCheck(state)) return 'check'
    if (state === 'history') return 'sent'
    if (['unknown', 'empty'].includes(state)) return 'folder'
    if (state === 'partial') return 'partial'
    return retryable(state) ? 'new' : 'sent'
  }
  function mark(row, task) {
    reload()
    if (task && [...records.value.values()].some(r => r.id !== row.id && r.gid === task.gid)) {
      match()
      return
    }
    const record = recordFor(row, config.value, task?.gid || '', task?.status || 'accepted', 'manual', task?.path)
    commit(new Map([[row.id, record]]))
    ignored.delete(row.id)
    match()
  }
  function allow(row) {
    // 仅本次忽略疑似旧任务，不会删除 Aria2 任务。
    ignored.add(row.id)
    candidates.value = new Map(candidates.value)
  }
  async function send(row, destination) {
    let gid
    try { gid = await service.send(row, destination) }
    catch (e) {
      if (!e.uncertain) throw e
    }
    // 先保留 RPC 回执。存储失败不会把已接收的任务误列为可重试。
    reload()
    ignored.delete(row.id)
    const record = recordFor(row, destination, gid || '', gid ? 'accepted' : 'uncertain')
    const trailIds = trail.value.map(p => p.id).filter(id => id && id !== 'recent')
    if (trailIds.includes(row.parent_id)) {
      record.parents = [...new Set([...record.parents, ...trailIds.slice(0, trailIds.indexOf(row.parent_id) + 1)])]
    }
    commit(new Map([[row.id, record]]))
    return gid
  }
  return { status, category, remember, sync, syncing, syncTime, offline, storageNote, mark, allow, send, key }
}
