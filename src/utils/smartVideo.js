import { isVideo } from './queue.js'

const MB = 1024 ** 2
const promo = /[广廣]告|推[广廣]|宣[传傳]|文宣|[预預]告|[样樣]片|[试試]看|[试試]播|花絮|[扫掃][码碼]|[游遊][戏戲].*\.(?:cc|vip|com|net)\b|(?:^|[^a-z0-9])(?:ads?|sample|trailer|preview|teaser|promo|extras?)(?![a-z])/i
const segment = /(?:^|[^a-z])(?:s\d{1,3}e|ep?|cd|disc|part|pt)[ ._-]*\d{1,4}(?!\d)|第[零一二三四五六七八九十\d]+[集话話部段]|[上下中][集篇部]/i

function exclude(file) {
  if (!isVideo(file) || /\.(apk|exe|zip|rar|7z|jpg|jpeg|png|gif|webp|txt|srt|ass|url)$/i.test(file.name)) return '非视频'
  if (promo.test(file.name) || file.path?.some(part => promo.test(part))) return '疑似推广或片段'
  if (!Number.isFinite(Number(file.size)) || Number(file.size) <= 0) return '大小未知'
  if (Number(file.size) < 100 * MB) return '小于 100 MB'
  return ''
}

// 用整个扫描结果作比较基准。已下载的正片或被关键词排除的正片也应参与比较。
export function smartVideo(files) {
  const decisions = new Map()
  const groups = new Map()
  for (const file of files) {
    const reason = exclude(file)
    if (reason) {
      decisions.set(file.id, { pick: false, reason })
      continue
    }
    const key = file.parent_id || file.parents?.at(-1) || JSON.stringify(file.path || [])
    if (!groups.has(key)) groups.set(key, { largest: 0, videos: [] })
    const group = groups.get(key)
    group.largest = Math.max(group.largest, Number(file.size))
    group.videos.push(file)
  }
  for (const { videos, largest } of groups.values()) {
    for (const file of videos) {
      const size = Number(file.size)
      const part = segment.test(file.name)
      const pick = part || size >= 512 * MB || size >= largest * 0.2
      const reason = !pick ? '同目录内较小' : part ? '分集或分段' :
        size === largest ? '主视频' : '较大视频'
      decisions.set(file.id, { pick, reason })
    }
  }
  return decisions
}
