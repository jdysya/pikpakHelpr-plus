import { safePart } from './queue.js'

export function fileOptions(item, config) {
  const options = {}
  for (const entry of config.params.split(';')) {
    if (!entry.trim()) continue
    const index = entry.indexOf('=')
    const key = entry.slice(0, index).trim()
    if (index <= 0 || !/^[\w-]+$/.test(key)) throw new Error('其他参数请使用 key=value 格式')
    if (['dir', 'out', '__proto__'].includes(key)) throw new Error('请使用下载目录设置，不要覆盖 dir 或 out')
    options[key] = entry.slice(index + 1).trim()
  }
  options.out = safePart(item.name)
  if (config.path) {
    const sep = config.path.includes('\\') ? '\\' : '/'
    options.dir = [config.path.replace(/[\\/]+$/, ''), ...item.path.map(safePart)].join(sep) || sep
  }
  return options
}

export async function resolveLink(id, fetchLink) {
  const info = await fetchLink(id)
  const link = info?.web_content_link
  if (!/^https?:\/\//i.test(link)) throw new Error('未获取到下载链接')
  return link
}

export async function submitFile(item, config, fetchLink, rpc) {
  const options = fileOptions(item, config)
  const link = await resolveLink(item.id, fetchLink)
  let response
  try {
    response = await rpc(config, 'aria2.addUri', [[link], options])
  } catch {
    throw Object.assign(new Error('未收到 RPC 回执'), { uncertain: true })
  }
  if (response?.error) {
    throw new Error(response.error.message === 'Unauthorized' ? 'RPC 密钥错误' : 'Aria2 拒绝任务')
  }
  return typeof response?.result === 'string' ? response.result : null
}
