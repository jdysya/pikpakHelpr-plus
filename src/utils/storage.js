import { GM_getValue, GM_setValue } from '$'

const CONFIG_KEY = 'pikpakHelper.aria2'

export function getAriaConfig() {
  const config = typeof GM_getValue === 'function' && GM_getValue(CONFIG_KEY, null)
  if (config && typeof config.host === 'string') return config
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
