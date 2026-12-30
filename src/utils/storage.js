import { GM_getValue, GM_setValue } from '$'

const CONFIG_KEY = 'pikpakHelper.aria2'

export function getAriaConfig() {
  const config = typeof GM_getValue === 'function' && GM_getValue(CONFIG_KEY, null)
  if (config && typeof config.host === 'string' && config.host.trim()) {
    let conflict = false
    try {
      const old = localStorage.getItem('ariaHost')
      conflict = !!old && (old !== config.host || (localStorage.getItem('ariaToken') || '') !== config.token)
    } catch { /* 站点存储不可用时仍可用独立配置 */ }
    return { host: config.host, path: config.path ?? '', params: config.params ?? '', token: config.token ?? '', conflict }
  }
  const host = localStorage.getItem('ariaHost') || ''
  return {
    host, legacy: !!host,
    path: localStorage.getItem('ariaPath') || '',
    token: localStorage.getItem('ariaToken') || '',
    params: localStorage.getItem('ariaParams') || ''
  }
}

export function validateConfig({ host, path, token, params }) {
  let url
  try { url = new URL(host) } catch { throw new Error('请填写完整的 RPC 地址') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('请使用 HTTP 或 HTTPS 地址，并单独填写密钥')
  }
  return { host: url.href, path: path.trim(), token, params: params.trim() }
}

export function saveAriaConfig(config) {
  if (typeof GM_setValue !== 'function' || typeof GM_getValue !== 'function') {
    throw new Error('请先更新油猴脚本，启用脚本独立存储')
  }
  GM_setValue(CONFIG_KEY, validateConfig(config))
}

export function buildAria2Payload(method, params) {
  return { jsonrpc: '2.0', method, id: String(Date.now()) + '-' + (++serial), params }
}
let serial = 0

// 旧安装头没有独立存储权限时只在当前页面保留记录，不把文件名和落盘目录写入网盘站点。
const sessionHistory = new Map()
export const canPersist = typeof GM_getValue === 'function' && typeof GM_setValue === 'function'
export function readHistory(key) {
  if (!key) return new Map()
  const rows = canPersist ? GM_getValue(key, []) : sessionHistory.get(key) || []
  if (!Array.isArray(rows)) throw new Error('记录格式错误')
  return new Map(rows.filter(r => r?.id).map(r => [r.id, Array.isArray(r.parents) ? r : { ...r, parents: [] }]))
}
export function saveHistory(key, records) {
  if (!key) return
  const rows = JSON.parse(JSON.stringify([...records.values()]))
  if (canPersist) GM_setValue(key, rows)
  else sessionHistory.set(key, rows)
}
