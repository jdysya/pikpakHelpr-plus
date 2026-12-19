// 网页存储的是带前缀的设备串，接口只取最后一段的前 32 位。
export function driveDeviceId(value) {
  return (value || '').split('.').pop().slice(0, 32)
}

// dbFiles 只包含当前目录。按选中 ID 从本地缓存取详情，缺失时才请求列表。
export function matchDriveSelection(ids, store, extra = []) {
  const missing = new Set(ids)
  const files = []
  const folders = []
  for (const rows of [store?.dbFiles, store?.curDirFiles, store?.list, extra]) {
    if (!Array.isArray(rows)) continue
    for (const row of rows) {
      if (!missing.has(row?.id) || !row.name) continue
      if (row.kind !== 'drive#folder' && row.kind !== 'drive#file') continue
      missing.delete(row.id)
      // 不在 PikPak 的响应式对象上添加脚本字段。
      if (row.kind === 'drive#folder') folders.push({ ...row })
      else files.push({ ...row })
    }
    if (!missing.size) break
  }
  const totalSize = files.reduce((sum, file) => sum + (Number(file.size) || 0), 0)
  return { ids, files, folders, totalSize, unmatched: [...missing] }
}

export async function loadDriveSelection(ids, store, pathname, getList) {
  let result = matchDriveSelection(ids, store)
  if (result.unmatched.length) {
    const last = pathname.split('/').filter(Boolean).pop()
    try {
      const response = await getList(last === 'all' ? '' : last)
      result = matchDriveSelection(ids, store, response?.files)
    } catch {
      // 缺失的条目不能影响已命中的文件和文件夹。
      console.warn('[pikpakHelpr] 无法补全文件详情，请检查网盘接口访问权限')
    }
  }
  return result
}

// 当前网盘把子目录存入 IndexedDB，文件夹自身的 size 通常为 "0"。
// 仅打开已有数据库，从复合索引读取所选用户和文件夹的子项。
export async function openDriveDb() {
  const factory = globalThis.indexedDB
  if (!factory?.databases || !(await factory.databases()).some(db => db.name === 'pikpak_drive')) return null
  return new Promise((resolve, reject) => {
    const request = factory.open('pikpak_drive')
    request.onupgradeneeded = () => request.transaction.abort()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

export function readChildren(db, userId, parentId) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readonly')
    const request = tx.objectStore('files').index('[user_id+parent_id]').getAll([userId, parentId])
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function estimateFolderSize(folder, childrenOf, cancelled = () => false) {
  const queue = [folder.id]
  const seen = new Set(queue)
  let total = 0
  while (queue.length) {
    if (cancelled()) return null
    const children = await childrenOf(queue.pop())
    // 本地未缓存和空目录无法区分，避免把不完整的子树显示为零。
    if (!children.length) return null
    for (const item of children) {
      if (seen.has(item.id) || item.trashed) continue
      seen.add(item.id)
      if (item.kind === 'drive#folder') queue.push(item.id)
      else if (item.kind === 'drive#file' && Number(item.size) >= 0) total += Number(item.size)
      else return null
    }
  }
  return total
}

export async function addDriveFolderSizes(result, store, cancelled = () => false) {
  if (!result.folders.length) return
  let db
  try {
    db = await openDriveDb()
    const legacy = !db && Array.isArray(store?.dbIndex) ? store.dbIndex : null
    for (const folder of result.folders) {
      if (cancelled()) return
      let size = null
      if (db && folder.user_id != null) {
        size = await estimateFolderSize(folder, id => readChildren(db, folder.user_id, id), cancelled)
      } else if (legacy) {
        size = await estimateFolderSize(folder, id => legacy.filter(item => item.parent_id === id), cancelled)
      }
      if (size == null && Number(folder.size) > 0) size = Number(folder.size)
      if (size != null) {
        folder._folderSize = size
        result.totalSize += size
      }
    }
  } catch {
    console.warn('[pikpakHelpr] 本地文件索引不可用，文件夹大小暂时未知')
  } finally {
    db?.close()
  }
}
