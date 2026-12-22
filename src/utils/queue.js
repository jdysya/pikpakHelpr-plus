export const isFolder = item => item.kind === 'drive#folder'
export const isVideo = item => item.file_category === 'VIDEO' || /\.(mp4|mkv|mov|avi|m4v|webm|ts|wmv|flv|m2ts|mpg|mpeg|rmvb|vob|3gp|mts)$/i.test(item.name)
export function matches(item, filter) {
  if (isFolder(item)) return true
  return (!filter.video || isVideo(item)) && (!filter.min || Number(item.size) >= filter.min * 1048576)
}

export async function collectPages(read, cancelled = () => false) {
  const items = new Map()
  const visited = new Set()
  let token = ''
  do {
    if (cancelled()) throw new Error('已停止读取')
    if (visited.has(token)) throw new Error('分页标记重复，目录不完整')
    visited.add(token)
    const page = await read(token)
    if (page?.error || !Array.isArray(page?.files)) throw new Error('目录响应异常')
    for (const row of page.files) {
      if (!row?.id || !row.name || (!isFolder(row) && row.kind !== 'drive#file')) {
        throw new Error('目录中有无法识别的项目')
      }
      items.set(row.id, row)
    }
    token = page.next_page_token ?? ''
    if (typeof token !== 'string') throw new Error('分页标记无效')
  } while (token)
  return [...items.values()]
}

export function safePart(name) {
  const part = String(name).replace(/[\\/\x00-\x1f]/g, '_').trim()
  return !part || /^\.+$/.test(part) ? '_' : part
}

// 只有完整读到末页才能使用一个目录。重新扫描时不复用失败或过期的结果。
export async function scanSelection(rows, list, filter, onProgress, cancelled) {
  const files = new Map()
  const folders = new Set()
  const failed = []
  const queue = []
  const skipped = new Set()
  const childrenById = new Map()
  const allFiles = new Map()
  const add = (row, path, parents = []) => {
    if (isFolder(row)) {
      if (folders.has(row.id)) return
      folders.add(row.id)
      queue.push({ row, parents: [...parents, row.id], path: [...path, safePart(row.name)] })
    } else if (row.kind !== 'drive#file') {
      failed.push({ name: row.name, reason: '无法识别项目类型' })
    } else {
      const item = { id: row.id, name: row.name, size: row.size, file_category: row.file_category, path, parents, parent_id: row.parent_id }
      if (!allFiles.has(row.id)) allFiles.set(row.id, item)
      if (!matches(row, filter)) skipped.add(row.id)
      else if (!files.has(row.id)) files.set(row.id, item)
    }
  }
  for (const row of rows) add(row, [])
  for (let i = 0; i < queue.length && !cancelled(); i++) {
    const { row, path, parents } = queue[i]
    onProgress({ name: row.name, scanned: i, found: files.size })
    try {
      const children = await list(row.id, cancelled)
      childrenById.set(row.id, children)
      for (const child of children) add(child, path, parents)
    } catch (error) {
      failed.push({ name: path.join('/'), reason: error.message })
    }
  }
  // 目录统计包含被「仅视频」等条件排除的文件，避免把部分推送显示成全部。
  const members = new Map()
  if (!failed.length && !cancelled()) {
    for (const folder of folders) members.set(folder, new Set())
    for (const [parent, children] of childrenById) {
      for (const child of children) if (!isFolder(child)) members.get(parent).add(child.id)
    }
    // 重叠选区可能先选了子目录，再选父目录。沿反向边传播，按 ID 防环。
    const ancestors = new Map()
    for (const [parent, children] of childrenById) {
      for (const child of children.filter(isFolder)) {
        if (!ancestors.has(child.id)) ancestors.set(child.id, [])
        ancestors.get(child.id).push(parent)
      }
    }
    const pending = [...folders]
    while (pending.length) {
      const id = pending.pop()
      for (const parent of ancestors.get(id) || []) {
        const set = members.get(parent)
        const count = set.size
        for (const file of members.get(id)) set.add(file)
        if (count !== set.size) pending.push(parent)
      }
    }
  }
  return { items: [...files.values()], allFiles: [...allFiles.values()], members, failed, skipped: skipped.size }
}

// 以 RPC 回执计数。只允许重试确定失败的项目，响应丢失时保留待核对状态。
export const linkInterval = 500
export async function submitBatch(items, send, update, { stopped = () => false, interval = linkInterval } = {}) {
  const failed = []
  const uncertain = []
  let next = 0
  let accepted = 0
  let paused = false
  // 上一个请求收到回执后再等待，避免短时间内集中取链。停止时不打断已发出的 RPC。
  while (next < items.length && !stopped() && !paused) {
    if (next && interval) await new Promise(resolve => setTimeout(resolve, interval))
    if (stopped()) break
    const item = items[next++]
    try {
      const gid = await send(item)
      if (!gid) throw Object.assign(new Error('未收到任务编号'), { uncertain: true })
      accepted++
    } catch (error) {
      const target = error?.uncertain ? uncertain : failed
      target.push({ ...item, reason: error?.message || '请求失败' })
      paused = !!error?.pauseBatch
    }
    update({ accepted, failed: failed.length, uncertain: uncertain.length })
  }
  return { accepted, failed, uncertain, unsent: items.slice(next), paused }
}

// 重试只替换实际处理的条目。未勾选的失败项仍留在清单，回执不明的任务绝不自动重发。
export function mergeResult(previous, batch, done) {
  const attempted = new Set(batch.map(f => f.id))
  const keep = f => !attempted.has(f.id)
  return {
    accepted: previous.accepted + done.accepted,
    failed: [...previous.failed.filter(keep), ...done.failed],
    unsent: [...previous.unsent.filter(keep), ...done.unsent],
    uncertain: [...previous.uncertain, ...done.uncertain]
  }
}
