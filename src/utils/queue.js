export const isFolder = item => item.kind === 'drive#folder'
export const isVideo = item => item.file_category === 'VIDEO' || /\.(mp4|mkv|mov|avi|m4v|webm|ts|wmv|flv)$/i.test(item.name)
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
  const add = (row, path) => {
    if (isFolder(row)) {
      if (folders.has(row.id)) return
      folders.add(row.id)
      queue.push({ row, path: [...path, safePart(row.name)] })
    } else if (row.kind !== 'drive#file') {
      failed.push({ name: row.name, reason: '无法识别项目类型' })
    } else if (!matches(row, filter)) {
      skipped.add(row.id)
    } else if (!files.has(row.id)) {
      files.set(row.id, { id: row.id, name: row.name, size: row.size, path })
    }
  }
  for (const row of rows) add(row, [])
  for (let i = 0; i < queue.length && !cancelled(); i++) {
    const { row, path } = queue[i]
    onProgress({ name: row.name, scanned: i, found: files.size })
    try {
      const children = await list(row.id, cancelled)
      for (const child of children) add(child, path)
    } catch (error) {
      failed.push({ name: path.join('/'), reason: error.message })
    }
  }
  return { items: [...files.values()], failed, skipped: skipped.size }
}

// 以 RPC 回执计数。只允许重试确定失败的项目，响应丢失时保留待核对状态。
export async function submitBatch(items, send, update, concurrency = 5) {
  const failed = []
  const uncertain = []
  let next = 0
  let accepted = 0
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++]
      try {
        const gid = await send(item)
        if (!gid) throw Object.assign(new Error('未收到任务编号'), { uncertain: true })
        accepted++
      } catch (error) {
        const target = error?.uncertain ? uncertain : failed
        target.push({ ...item, reason: error?.message || '请求失败' })
      }
      update({ accepted, failed: failed.length, uncertain: uncertain.length })
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker))
  return { accepted, failed, uncertain }
}
