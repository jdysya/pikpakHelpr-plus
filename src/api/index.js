import { GM_xmlhttpRequest } from '$'
import { isSharePage, getShareId, getSharePageData } from '../utils/index.js'

import { driveDeviceId } from '../utils/drive.js'
import { collectPages } from '../utils/queue.js'

// 对列表请求与 RPC 都校验 HTTP 状态，禁止把错误 JSON 当作空文件夹。
async function request(url, { method = 'GET', data, headers = {} } = {}) {
  const body = data ? JSON.stringify(data) : undefined
  if (body) headers = { 'Content-Type': 'application/json', ...headers }
  const timeout = 30000
  let status, response
  if (typeof GM_xmlhttpRequest === 'function') {
    const result = await new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method, url, headers, data: body, timeout, responseType: 'json',
        onload: resolve,
        ontimeout: () => reject(new Error('请求超时')),
        onabort: () => reject(new Error('请求已取消')),
        onerror: () => reject(new Error(method === 'GET'
          ? '请求失败。请检查网络，更新油猴脚本并确认允许访问 api-drive.mypikpak.com。'
          : 'RPC 请求失败，请检查网络和脚本授权'))
      })
    })
    status = result.status
    response = result.response ?? result.responseText
  } else {
    const result = await fetch(url, { method, headers, body, cache: 'no-store', signal: AbortSignal.timeout(timeout) })
    status = result.status
    response = await result.text()
  }
  if (!(status >= 200 && status < 300)) throw new Error('请求失败 HTTP ' + status)
  if (typeof response === 'string') {
    try { response = JSON.parse(response) } catch { throw new Error('服务返回了无效数据') }
  }
  if (!response || typeof response !== 'object') throw new Error('服务未返回数据')
  if (method === 'GET' && (response.error || response.error_description)) {
    throw new Error('网盘请求失败，请检查登录状态和访问权限')
  }
  return response
}

// ── 请求头构造 ──

function getHeader() {
  let token = ''
  let captcha = ''
  let clientId = ''
  const storage = window.localStorage

  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (!key) continue

    if (key.startsWith('credentials')) {
      let tokenData
      try { tokenData = JSON.parse(storage.getItem(key) || '{}') } catch { continue }
      if (!tokenData) continue
      if (tokenData.access_token) token = (tokenData.token_type || 'Bearer') + ' ' + tokenData.access_token
      continue
    }

    if (key.startsWith('captcha')) {
      let tokenData
      try { tokenData = JSON.parse(storage.getItem(key) || '{}') } catch { continue }
      if (!tokenData) continue
      if (!tokenData.captcha_token) continue
      captcha = tokenData.captcha_token
      const match = key.match(/captcha_(.+)/)
      clientId = (match && match[1]) || ''
    }
  }

  const xDeviceId = driveDeviceId(storage.getItem('deviceid'))

  const headers = {
    Authorization: token,
    'x-device-id': xDeviceId,
    'x-client-id': clientId,
    'x-captcha-token': captcha
  }

  // 分享页 API 需要带 referer
  if (isSharePage()) {
    headers.Referer = location.href
  }

  return headers
}

// ── 文件列表 API ──

async function readDirectory(url, cancelled, recent = false) {
  const files = await collectPages(async token => {
    const page = new URL(url)
    if (token) page.searchParams.set('page_token', token)
    const data = await request(page.href, { headers: getHeader() })
    if (!recent) return data
    if (!Array.isArray(data.events)) throw new Error('最近保存列表不可用')
    return {
      next_page_token: data.next_page_token,
      files: data.events.map(event => event.reference_resource).filter(Boolean)
    }
  }, cancelled)
  return { files }
}

export function getList(parentId, cancelled) {
  const recent = parentId === 'recent'
  const url = new URL('https://api-drive.mypikpak.com/drive/v1/' + (recent ? 'events' : 'files'))
  url.searchParams.set('thumbnail_size', 'SIZE_MEDIUM')
  url.searchParams.set('limit', recent ? '100' : '500')
  if (!recent) {
    url.searchParams.set('parent_id', parentId || '')
    url.searchParams.set('with_audit', 'true')
    url.searchParams.set('filters', JSON.stringify({ phase: { eq: 'PHASE_TYPE_COMPLETE' }, trashed: { eq: false } }))
  }
  return readDirectory(url, cancelled, recent)
}

// ── 下载链接 API ──

export async function getDownload(id) {
  // 分享页：使用 share/file_info 接口
  if (isSharePage()) {
    const shareId = getShareId()
    if (!shareId) throw new Error('无法获取下载链接：缺少 shareId')

    const data = getSharePageData()
    const passCodeToken = data?.data?.pass_code_token || ''
    if (!passCodeToken) throw new Error('无法获取下载链接：缺少 pass_code_token')

    const url = `https://api-drive.mypikpak.com/drive/v1/share/file_info?share_id=${shareId}&file_id=${encodeURIComponent(id)}&pass_code_token=${encodeURIComponent(passCodeToken)}`
    const headers = getHeader()

    try {
      const res = await request(url, { headers })
      const fileInfo = res.file_info
      if (!fileInfo) throw new Error('无法获取下载链接：file_info 为空')

      // web_content_link 为空时使用 medias[0].link.url 兜底
      if (!fileInfo.web_content_link && fileInfo.medias?.length > 0) {
        fileInfo.web_content_link = fileInfo.medias[0].link.url
      }
      if (!fileInfo.web_content_link) throw new Error('无法获取下载链接：web_content_link 为空')

      return fileInfo
    } catch (error) {
      console.error('[pikpakHelpr] 获取分享文件下载链接失败:', error)
      throw error
    }
  }

  // 普通页面
  return request(`https://api-drive.mypikpak.com/drive/v1/files/${encodeURIComponent(id)}?`, { headers: getHeader() })
}

// ── Aria2 RPC 推送 ──

export function pushToAria(url, data) {
  return request(url, { method: 'POST', data })
}

// ── 分享页：fetch 拦截器追踪 parent_id ──

let shareObserverInstalled = false
let currentShareId
let currentShareParentId = undefined // undefined=未初始化, null=根目录, string=文件夹ID

export function installShareObserver() {
  if (shareObserverInstalled) return
  shareObserverInstalled = true

  const originalFetch = window.fetch.bind(window)

  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input
      : (input instanceof Request ? input.url : String(input))

    if (url.includes('/drive/v1/share/detail')) {
      try {
        const urlObj = new URL(url, location.origin)
        const parentId = urlObj.searchParams.get('parent_id') || null
        currentShareId = urlObj.searchParams.get('share_id')
        if (currentShareParentId !== parentId) {
          console.log('[pikpakHelpr] intercepted share/detail, parent_id:', parentId)
          currentShareParentId = parentId
        }
      } catch (e) { /* ignore parse errors */ }
    }

    return originalFetch(input, init)
  }
}

// 从 Pinia store 初始化 parent_id
function initShareParentIdFromPinia() {
  const data = getSharePageData()
  if (!data) return

  const pathParts = location.pathname.split('/').filter(Boolean)

  // 根目录: /s/:shareId → pathParts = ['s', shareId], length = 2
  if (pathParts.length <= 2) {
    currentShareParentId = null
    return
  }

  // 子文件夹: /s/:shareId/:encodedFolderId → pathParts = ['s', shareId, encodedFolderId], length = 3
  // 注意：URL 中的 encodedFolderId 不能直接用作 API 的 parent_id，必须从 Pinia store 获取真实 ID
  const files = Array.isArray(data.curDirFiles) ? data.curDirFiles : data.curDirFiles?.files
  const dirs = data.dirs || []
  const detail = data.detail || {}
  const detailKeys = Object.keys(detail)

  currentShareParentId = files?.[0]?.parent_id
    || (dirs.length && detail[dirs[dirs.length - 1]] ? dirs[dirs.length - 1] : null)
    || detailKeys[detailKeys.length - 1]
    || undefined
}

// ── 分享页 API ──

export function fetchShareFiles(shareId, parentId, passCodeToken, cancelled) {
  const url = new URL('https://api-drive.mypikpak.com/drive/v1/share/detail')
  url.search = new URLSearchParams({
    share_id: shareId, limit: '100', thumbnail_size: 'SIZE_LARGE', order: '6', folders_first: 'true'
  })
  if (parentId) url.searchParams.set('parent_id', parentId)
  if (passCodeToken) url.searchParams.set('pass_code_token', passCodeToken)
  return readDirectory(url, cancelled)
}

export function getShareParentId() {
  if (location.pathname.split('/').filter(Boolean).length <= 2) return null
  if (currentShareId !== getShareId()) {
    currentShareId = getShareId()
    currentShareParentId = undefined
  }
  if (currentShareParentId == null) initShareParentIdFromPinia()
  return currentShareParentId
}

export function restoreToDrive(shareId, fileIds, passCodeToken) {
  return request(
    'https://api-drive.mypikpak.com/drive/v1/share/restore',
    {
      method: 'POST',
      data: { share_id: shareId, file_ids: fileIds, pass_code_token: passCodeToken },
      headers: getHeader()
    }
  )
}
