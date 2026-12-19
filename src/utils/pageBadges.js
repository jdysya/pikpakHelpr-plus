import { describe, historyScope, isSent, needsCheck } from './history.js'

// 原生页只读已保存的结果。未重新连接 Aria2 时，进行中的任务仅显示「已推送」。
export function badgeIndex(records) {
  const files = new Map(), folders = new Map(), tasks = new Map()
  for (const record of records.values()) {
    const { state, label } = describe(record, tasks)
    if (state === 'new') continue
    files.set(record.id, label)
    for (const parent of record.parents || []) {
      if (needsCheck(state)) folders.set(parent, '待核对')
      else if (isSent(state) && !folders.has(parent)) folders.set(parent, '曾推送')
    }
  }
  return { files, folders }
}

const attr = 'data-pp-aria'
function paint(root, index) {
  const stale = new Set(root.querySelectorAll('[' + attr + ']'))
  if (index) {
    for (const row of root.querySelectorAll('li.row[id]')) {
      const label = (row.classList.contains('folder') ? index.folders : index.files).get(row.id)
      if (!label) continue
      const host = row.querySelector(row.classList.contains('grid')
        ? '.thumbnail-wrap' : '.file-info .name, .grid-file-info .name')
      if (!host) continue
      stale.delete(host)
      if (host.getAttribute(attr) !== label) host.setAttribute(attr, label)
    }
  }
  for (const host of stale) host.removeAttribute(attr)
}

// PikPak 虚拟列表会复用 li，滚动和切视图时使用当前 ID 重新定位，避免按名称或行号串标。
export function pageBadges(service) {
  let root, key, account, index, frame, refreshAt = 0
  const observer = new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = null
      if (root) paint(root, index)
    })
  })
  function clear() {
    observer.disconnect()
    if (frame) cancelAnimationFrame(frame)
    if (root) paint(root, null)
    root = key = account = index = frame = null
  }
  function sync(app, scope, force = false) {
    if (!app || !scope) {
      if (root) clear()
      return
    }
    if (!force && app === root && scope === account && Date.now() < refreshAt) return
    try {
      const next = historyScope(scope, service.config().host)
      if (app !== root || next !== key) {
        clear()
        if (!next) return
        root = app
        key = next
        account = scope
      }
      refreshAt = Date.now() + 10000
      index = badgeIndex(service.storage.readHistory(key))
      observer.disconnect()
      paint(root, index)
      if (index.files.size) {
        observer.observe(root, { subtree: true, childList: true, attributeFilter: ['id', 'class'] })
      }
    } catch {
      clear()
    }
  }
  return { sync, clear }
}
