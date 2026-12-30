// 只保留固定分类与数值，禁止输出原始异常、RPC 参数、ID、URL、目录或服务端消息。
export const queues = ['tellActive', 'tellWaiting', 'tellStopped']
export const rpcMethods = ['getVersion', ...queues, 'addUri']
export const testNames = {
  getVersion: '连接与版本', listMethods: '接口声明', tellActive: '下载中', tellWaiting: '等待和暂停',
  tellStopped: '已停止的任务', addUri: '推送回执', list: 'PikPak 目录', link: 'PikPak 取链', match: '本地匹配'
}
export const methodName = k => k === 'listMethods' ? 'system.listMethods' : rpcMethods.includes(k) ? 'aria2.' + k : ''
export function reason(error) {
  const msg = String(error?.message || '')
  if (/unauthorized/i.test(msg) || error?.status === 401) return '认证失败，请检查密钥'
  if (error?.code === -32601 || /method not found/i.test(msg)) return '不支持该接口'
  if (error?.code === -32602) return '参数不兼容'
  if (error?.name === 'TimeoutError' || /超时|timeout/i.test(msg)) return '请求超时'
  if (/RPC 地址|单独填写密钥/.test(msg)) return 'RPC 地址格式错误，请单独填写密钥'
  if (/分页重复/.test(msg)) return '分页重复'
  const status = Number(error?.status || msg.match(/HTTP (\d{3})/)?.[1])
  if (Number.isInteger(status) && status >= 100 && status < 600) return 'HTTP ' + status
  if (Number.isInteger(error?.code) && Math.abs(error.code) <= 99999) return 'RPC 错误 ' + error.code
  if (/无效数据|未返回数据|响应异常|格式异常/.test(msg)) return '响应格式异常'
  if (/下载链接|file_info/.test(msg)) return '未返回可用链接'
  if (/验证|限速|频繁/.test(msg)) return '需要验证或限流'
  return '请求失败，请检查网络和授权'
}

export function reportRows(snapshot, events, matchFailed, route = '') {
  // 不复制真实路径，尤其是分享 ID 和文件 ID。
  const share = route.startsWith('/s/')
  const api = {
    list: share ? 'share/detail' : /^\/drive\/recent\/?$/.test(route) ? 'events / files' : 'files',
    link: share ? 'share/file_info' : 'files/{id}'
  }
  return Object.keys(testNames).map(key => {
    const check = snapshot?.checks?.[key] || events[key]
    const advertised = events.listMethods?.methods?.includes(key)
    const declared = rpcMethods.includes(key) && events.listMethods?.methods
      ? (advertised ? '已声明' : '未声明') : ''
    let label = check ? check.label : key === 'addUri' ? '尚未推送' : '未检测'
    if (key === 'match' && snapshot) label = matchFailed ? '匹配异常' : snapshot.mode === 'local' ? '仅本地' : '正常'
    if (key === 'addUri' && check) label = '最近一次 · ' + label
    return { key, name: testNames[key], method: methodName(key) || api[key] || '', declared, label,
      bad: key === 'match' ? matchFailed : check?.ok === false,
      ms: check?.ms, count: check?.count }
  })
}
export function diagnosticText(version, config, mode, rows, storage) {
  return ['PikPak Helper ' + version, '配置来源 · ' + (!config.host ? '未设置' : config.legacy ? '旧版网页' : '油猴独立存储'),
    ...(config.conflict ? ['新旧 RPC 地址或密钥不同，请核对设置'] : []),
    '同步 · ' + mode, '历史存储 · ' + (storage ? '仅临时或异常' : '可用'),
    ...rows.map(r => [r.name, r.method, r.label, r.declared, r.count == null ? '' : r.count + ' 项',
      r.ms == null ? '' : r.ms + ' ms'].filter(Boolean).join(' · '))].join('\n')
}
