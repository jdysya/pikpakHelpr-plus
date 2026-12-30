export const exampleRules = [
  'rules:',
  '  - DOMAIN,dl.pikpak.site,DIRECT',
  '  - DOMAIN,dl.pikpak.io,DIRECT',
  '  - DOMAIN-REGEX,^dl-[a-z0-9-]*[a-z0-9]\\.mypikpak\\.com$,DIRECT'
].join('\n')

// 支持域名常用的字符类、锚点及限定符。限制重复次数和分支，避免页面被回溯拖住。
function domainRegex(value) {
  if (value.length > 200 || /[(){}|]|\\(?![.\-])/.test(value) ||
      (value.match(/[+*?]/g) || []).length > 2) throw new Error()
  const re = new RegExp(value, 'i')
  return host => re.test(host)
}
function compile(line) {
  const parts = line.split(',').map(s => s.trim())
  const type = parts.shift().toUpperCase()
  const action = parts.pop()
  if (!action || action.length > 96 || /[<>\r\n]/.test(action)) throw new Error()
  let test
  if (type === 'MATCH' && !parts.length) test = () => true
  else {
    if (parts.length !== 1 || !parts[0]) throw new Error()
    const pat = parts[0]
    if (type === 'DOMAIN-REGEX') test = domainRegex(pat)
    else {
      const target = pat.toLowerCase()
      if (!/^[a-z0-9][a-z0-9.-]*$/.test(target)) throw new Error()
      if (type === 'DOMAIN') test = host => host === target
      if (type === 'DOMAIN-SUFFIX') test = host => host === target || host.endsWith('.' + target)
      if (type === 'DOMAIN-KEYWORD') test = host => host.includes(target)
    }
  }
  if (!test) throw new Error()
  const policy = action.toUpperCase()
  const label = policy === 'DIRECT' ? '直连' : policy === 'PROXY' ? '代理' :
    ['REJECT','REJECT-DROP'].includes(policy) ? '拒绝' : '策略组 · ' + action
  return { test, label }
}
export function parseRules(text) {
  const rules = [], errors = []
  if (text.length > 16384) return { rules, errors: ['规则过长，请只粘贴域名规则'] }
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/^(&#x20;)+/, '').trim().replace(/\\$/, '').replace(/\s+#.*$/, '').replace(/^-\s*/, '').replace(/^(['"])(.*)\1$/, '$2')
    if (!line || line === 'rules:' || line.startsWith('#')) return
    try { rules.push({ ...compile(line), line: i + 1 }) }
    catch { errors.push('第 ' + (i + 1) + ' 行格式错误或暂不支持') }
  })
  if (!rules.length && !errors.length) errors.push('请输入规则')
  return { rules, errors }
}

// 只统计当前账号有回执的任务和可确认的 PikPak 下载域名。不保留签名链接。
export function inspectRoutes(tasks, pushed, rules, observed = new Map()) {
  const domains = new Map()
  let missing = 0
  for (const task of tasks.values()) {
    const known = pushed.has(task.gid)
    if (known && !task.hosts?.length) missing++
    for (const host of new Set(task.hosts)) {
      if (!known && !/^(dl-[\w-]+\.mypikpak\.com|dl\.pikpak\.(io|site))$/.test(host)) continue
      if (!domains.has(host)) domains.set(host, { host, total: 0, active: 0, recorded: 0 })
      const row = domains.get(host)
      row.total++
      if (known) row.recorded++
      if (task.status === 'active') row.active++
    }
  }
  const rows = [...domains.values()].map(row => {
    const rule = rules.find(r => r.test(row.host))
    const live = row.active ? observed.get(row.host) : null
    return { ...row, line: rule?.line, predicted: rule?.label || '未命中',
      actual: live || '未知', conflict: ['直连','代理'].includes(live) &&
        ['直连','代理','拒绝'].includes(rule?.label) && live !== rule.label }
  })
  return { rows: rows.sort((a,b) => b.active - a.active || b.total - a.total), missing }
}

export function connectionEvidence(data, hosts) {
  if (!Array.isArray(data?.connections)) throw new Error('响应格式异常')
  const seen = new Map()
  for (const entry of data.connections) {
    const meta = entry?.metadata
    const host = String(meta?.host || meta?.sniffHost || '').toLowerCase().replace(/\.$/, '')
    const process = String(meta?.process || meta?.processPath || '').split(/[\\/]/).pop()
    if (!hosts.has(host) || !/^aria2c?(\.exe)?$/i.test(process)) continue
    if (!Array.isArray(entry.chains)) continue
    const exit = entry.chains[0]
    if (typeof exit !== 'string' || !exit || /^(REJECT|PASS|COMPATIBLE|REJECT-DROP)$/i.test(exit)) continue
    const label = exit === 'DIRECT' ? '直连' : '代理'
    seen.set(host, seen.has(host) && seen.get(host) !== label ? '混合' : label)
  }
  return seen
}
