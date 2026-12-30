import { GM_xmlhttpRequest } from '$'
import { connectionEvidence } from '../utils/routes.js'

// 仅在用户主动核对时访问本机控制器。拒绝重定向，不从网页读取密钥。
export function localRoutes(port, hosts, secret) {
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Error('请输入控制器端口')
  if (typeof GM_xmlhttpRequest !== 'function') throw new Error('缺少油猴跨域权限')
  const url = 'http://127.0.0.1:' + port + '/connections'
  return new Promise((resolve, reject) => {
    const failed = () => reject(new Error('无法读取本机控制器，请检查端口或油猴授权'))
    GM_xmlhttpRequest({
      url, method: 'GET', anonymous: true, redirect: 'error', timeout: 5000, responseType: 'json',
      headers: secret ? { Authorization: 'Bearer ' + secret } : {},
      onerror: failed, onabort: failed, ontimeout: failed,
      onload(response) {
        if (response.status === 401) return reject(new Error('控制器需要有效密钥'))
        if (response.status !== 200 || (response.finalUrl && response.finalUrl !== url)) return failed()
        try { resolve(connectionEvidence(response.response, hosts)) } catch { failed() }
      }
    })
  })
}
