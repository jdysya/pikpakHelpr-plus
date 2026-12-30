// 响应可能包含签名链接、目录和认证信息。仅显示结构化错误代码及本地提示。
export function pikpakError(status, data, action = '请求') {
  const error = data?.error
  const name = typeof error === 'string' ? error : error?.reason || error?.status
  const code = data?.error_code ?? error?.code ?? data?.code
  const parts = []
  if (/^[a-z][a-z0-9]*(?:_[a-z0-9]+){1,7}$/i.test(name || '') && name.length <= 56) parts.push(name)
  if (/^\d{1,10}$/.test(String(code)) && Number(code) !== status) parts.push(String(code))
  const description = [name, data?.error_description, error?.message].filter(Boolean).join(' ')
  const verification = /captcha|verification required/i.test(description)
  const throttled = /rate.limit|too.many.requests|too frequently/i.test(description) || status === 429
  const hint = verification ? '需要在网盘完成验证'
    : throttled ? '请求频繁，请稍后再试'
    : /quota|daily.limit|traffic.limit/i.test(description) ? '请检查账号额度'
    : /invalid.token|token.expired|unauthenticated/i.test(description) || status === 401 ? '请刷新网盘登录状态'
    : /file.not.found|not_found/i.test(description) || status === 404 ? '文件不存在或已移动'
    : /permission.denied|forbidden|access.denied/i.test(description) || status === 403 ? '无访问权限'
    : /invalid.argument/i.test(description) ? '请求参数无效' : ''
  const http = status >= 200 && status < 300 ? '' : 'HTTP ' + status
  const failure = new Error(['PikPak ' + action + '失败', http, hint, ...parts].filter(Boolean).join(' · '))
  failure.pauseBatch = verification || throttled
  failure.status = status
  return failure
}

export function readResponse(status, body, method, action) {
  const ok = status >= 200 && status < 300
  let data = body
  if (typeof data === 'string') {
    try { data = JSON.parse(data) } catch {
      if (ok) throw new Error('服务返回了无效数据')
    }
  }
  if (method === 'GET' && (!ok || data?.error || data?.error_description)) {
    throw pikpakError(status, data, action)
  }
  if (!ok) {
    const error = new Error('请求失败 HTTP ' + status)
    error.status = status
    if (data?.error?.message === 'Unauthorized') error.status = 401
    error.code = data?.error?.code
    throw error
  }
  if (!data || typeof data !== 'object') throw new Error('服务未返回数据')
  return data
}
