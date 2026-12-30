<script setup>
import { computed, onMounted, onUnmounted, ref, watch, nextTick } from 'vue'
import { smartVideo } from '../utils/smartVideo.js'
import { usePicker } from '../composables/usePicker.js'
import { formatBytes } from '../utils/format.js'
import { isFolder, isVideo, scanSelection, submitBatch, mergeResult, linkInterval } from '../utils/queue.js'
import { useHistory } from '../composables/useHistory.js'
import { splitPlan, needsCheck } from '../utils/history.js'
import { useBatchSelection } from '../composables/useBatchSelection.js'
import BatchFilter from './BatchFilter.vue'
import HistoryBadge from './HistoryBadge.vue'
import Icon from './Icon.vue'
import Diagnostics from './Diagnostics.vue'
import { exampleRules } from '../utils/routes.js'
import AriaConfigDialog from './AriaConfigDialog.vue'

const props = defineProps({ source: Object, service: Object })
const emit = defineEmits(['close'])
const { service } = props
service.reset()
const source = { ...props.source, list: (...args) => service.observe('list', () => props.source.list(...args)) }
const diagnostics = ref(false)
const diagnosing = ref(false)
const rules = ref(exampleRules)
const tab = ref('all')
const includeSent = ref(false)
const inspected = ref(null)
const { view, rows, filtered, visible, loading, error, selected, chosen, missing, query, sort, filter,
  known, incomplete, sizeOf, trail, all, checked, toggle, toggleAll, switchView, navigate, retryRoot, load } = usePicker(source, row => tab.value === 'all' || category(row) === tab.value)
const modal = ref()
const list = ref()
const stage = ref('pick')
const settings = ref(false)
const config = ref(service.config())
const { status, category, remember, sync, refresh, syncing, syncTime, offline, mode, modeLabel, snapshot, pushed, matchFailed, storageNote, mark, allow, send, key } =
  useHistory(source, service, config, stage, rows, chosen, trail, diagnostics)
const counters = computed(() => {
  const counts = { all: filtered.value.length, new: 0, failed: 0, partial: 0, sent: 0, check: 0, folder: 0 }
  for (const row of filtered.value) counts[category(row)]++
  return counts
})
const groups = { all: '全部', new: '未推送', sent: '已推送', partial: '部分推送', failed: '失败或取消', check: '待核对', folder: '待核对目录' }
const details = computed(() => inspected.value && status(inspected.value))
const connection = ref('')
const notice = ref('')
const progress = ref({})
const plan = ref({ items: [], failed: [], skipped: 0 })
const emptyResult = () => ({ accepted: 0, failed: [], uncertain: [], unsent: [] })
const result = ref(emptyResult())
const stopping = ref(false)
const checking = ref(false)
const stoppingCheck = ref(false)
const checks = ref(new Map())
const retryRows = computed(() => [...result.value.failed, ...result.value.unsent])
const batchPlan = computed(() => splitPlan(plan.value.items, status, includeSent.value))
const smart = ref(false)
const onlyPicked = ref(false)
const smartScope = computed(() => selected.size ? chosen.value : visible.value)
const suggestions = computed(() => smart.value && !plan.value.failed.length ? smartVideo(plan.value.items) : null)
const selection = useBatchSelection(computed(() => batchPlan.value.send), suggestions)
function smartReason(file) {
  const { pick, reason } = suggestions.value.get(file.id)
  if (selection.checked(file) === pick) return reason
  return pick ? '手动取消' : '手动补选'
}
const reviewRows = computed(() => {
  if (!suggestions.value) return plan.value.items
  const first = [], rest = []
  for (const f of plan.value.items) {
    if (onlyPicked.value && !selection.checked(f)) continue
    if (suggestions.value.get(f.id)?.pick && selection.available.has(f.id)) first.push(f)
    else rest.push(f)
  }
  return first.concat(rest)
})
const retrySelection = useBatchSelection(computed(() => splitPlan(retryRows.value, status).send))

async function checkLinks() {
  if (checking.value) { stoppingCheck.value = true; return }
  if (source.route !== location.pathname) { notice.value = '页面已切换，请重新打开助手'; return }
  const items = retrySelection.items.slice()
  const run = ++generation
  checking.value = true
  stoppingCheck.value = false
  checks.value.clear()
  let ok = 0
  notice.value = '正在检查链接，不会推送到 Aria2'
  try {
    for (const f of items) {
      if (stoppingCheck.value || run !== generation || source.route !== location.pathname) break
      try {
        await service.checkLink(f.id)
        checks.value.set(f.id, '可获取链接')
        ok++
      } catch (error) {
        checks.value.set(f.id, error.message)
        if (error.pauseBatch) {
          notice.value = '已暂停检查 · ' + error.message
          break
        }
      }
      notice.value = '已检查 ' + checks.value.size + '/' + items.length + ' · 可取链 ' + ok + ' · 未提交下载'
      if (checks.value.size < items.length) await new Promise(resolve => setTimeout(resolve, linkInterval))
    }
  } finally { checking.value = false }
}
const hasFilter = computed(() => filter.video || filter.min > 0)
const estimateLabel = computed(() => {
  if (!selected.size) return ''
  if (incomplete.value && !known.value) return '大小待确认'
  return (incomplete.value ? '已知 ' : '预估 ') + formatBytes(known.value)
})
const percentage = computed(() => {
  const p = progress.value
  return p.count ? Math.floor(100 * (p.accepted + p.failed + p.uncertain) / p.count) : 0
})
const size = n => n == null ? '—' : formatBytes(Number(n) || 0)
let generation = 0
let checkId = 0

async function check() {
  const id = ++checkId
  if (!config.value.host) { connection.value = '未配置'; return }
  connection.value = '检测中'
  try {
    await service.check(config.value)
    if (id === checkId) connection.value = '已连接'
    return id === checkId
  } catch {
    if (id === checkId) connection.value = '连接失败'
  }
}
const probeFile = computed(() => {
  if (stage.value === 'review') return selection.items[0]
  if (stage.value === 'result') return retrySelection.items[0]
  return chosen.value.find(f => !isFolder(f) && !f.missing)
})
async function diagnose() {
  if (diagnosing.value || !config.value.host) return
  diagnosing.value = true
  try { await Promise.allSettled([check(), sync(), service.capabilities(config.value)]) }
  finally { diagnosing.value = false }
}
function openDiagnostics() {
  diagnostics.value = true
  diagnose()
}
async function probePikPak() {
  if (diagnosing.value || source.route !== location.pathname) return
  diagnosing.value = true
  const file = probeFile.value
  try {
    await Promise.allSettled([source.list(trail.value.at(-1).id, () => !diagnostics.value),
      ...(file ? [service.checkLink(file.id)] : [])])
  } finally { diagnosing.value = false }
}
function saved(value) {
  service.reset()
  if (stage.value !== 'pick') back()
  selection.reset()
  retrySelection.reset()
  checks.value.clear()
  config.value = value
  settings.value = false
  notice.value = ''
  check()
}
function dismiss() {
  if (checking.value) { stoppingCheck.value = true; return }
  if (diagnostics.value) { diagnostics.value = false; return }
  if (inspected.value) { inspected.value = null; return }
  if (settings.value) { settings.value = false; return }
  if (stage.value === 'sending') { notice.value = '正在等待 Aria2 回执，请稍候'; return }
  if (stage.value === 'scan') { back(); return }
  modal.value.close()
  emit('close')
}
function back() {
  generation++
  stage.value = 'pick'
  includeSent.value = false
  notice.value = ''
}
async function inspect(row) {
  if (!isFolder(row)) { inspected.value = row; return }
  const run = ++generation
  stage.value = 'scan'
  notice.value = ''
  progress.value = { found: 0, scanned: 0 }
  const scan = await scanSelection([row], source.list, {}, value => {
    if (run === generation) progress.value = value
  }, () => run !== generation)
  if (run !== generation) return
  await sync()
  if (run !== generation) return
  remember(scan)
  back()
  tab.value = 'all'
  notice.value = scan.failed.length ? '核对不完整，请重试' :
    row.name + ' · ' + status(row).label + ' · 可推送 ' + splitPlan(scan.items, status).send.length + ' 个文件'
}
function selectNew() {
  for (const row of visible.value) {
    if (['new','partial'].includes(category(row)) && !selected.has(row.id)) toggle(row)
  }
}
async function prepare(useSmart = false) {
  const scope = useSmart ? smartScope.value : chosen.value
  if (!scope.length || missing.value || stage.value === 'scan') return
  if (useSmart || smart.value) selection.reset()
  smart.value = useSmart
  onlyPicked.value = false
  const run = ++generation
  stage.value = 'scan'
  notice.value = ''
  progress.value = { found: 0, scanned: 0 }
  const next = await scanSelection(scope, source.list, { ...filter },
    value => { if (run === generation) progress.value = value }, () => run !== generation)
  if (run !== generation) return
  await refresh()
  if (run !== generation) return
  remember(next)
  includeSent.value = false
  plan.value = next
  stage.value = 'review'
}
async function submit(retry = false) {
  if (checking.value || stage.value !== (retry ? 'result' : 'review') || plan.value.failed.length) return
  if (source.route && source.route !== location.pathname) {
    notice.value = '页面已切换，请关闭后重新打开助手'
    return
  }
  if (!config.value.host) { settings.value = true; return }
  const batch = (retry ? retrySelection : selection).items.slice()
  if (!batch.length) return
  const prev = retry ? result.value : emptyResult()
  stopping.value = false
  const destination = { ...config.value }
  progress.value = { count: batch.length, accepted: 0, failed: 0, uncertain: 0 }
  notice.value = ''
  stage.value = 'sending'
  // 同源标签页共享提交锁，锁内再读一次最新任务，避免两个窗口同时通过预检。
  if (navigator.locks?.request) {
    return navigator.locks.request('pikpakHelper.submit', { ifAvailable: true }, async lock => {
      if (!lock) {
        stage.value = retry ? 'result' : 'review'
        notice.value = '另一个标签页正在推送，请稍后重试。'
        return
      }
      await sendBatch(batch, destination, prev, retry)
    })
  }
  await sendBatch(batch, destination, prev, retry)
}
async function sendBatch(batch, destination, prev, retry) {
  const before = key.value
  await refresh()
  // 没有任何读取成功时单独验证连接。认证或地址失败不能当成仅缺少历史。
  const localOnly = offline.value
  if (localOnly && !(await check())) {
    stage.value = retry ? 'result' : 'review'
    notice.value = '连接失败，尚未提交。请核对 RPC 地址、密钥和油猴授权。'
    return
  }
  if (localOnly) await refresh()
  const refreshed = splitPlan(batch, status, !retry && includeSent.value).send
  if (before !== key.value || refreshed.length !== batch.length || (source.route && source.route !== location.pathname)) {
    stage.value = retry ? 'result' : 'review'
    notice.value = '任务或页面已变化，尚未发送。请重新确认清单。'
    return
  }
  const done = await submitBatch(batch, item => send(item, destination),
    step => { progress.value = { ...step, count: batch.length } },
    { stopped: () => stopping.value || source.route !== location.pathname })
  result.value = mergeResult(prev, batch, done)
  for (const item of batch) checks.value.delete(item.id)
  notice.value = done.unsent.length
    ? (done.paused ? 'PikPak 要求限速或验证，已暂停。' : '已停止。') + '剩余 ' + done.unsent.length + ' 项尚未提交。'
    : ''
  stage.value = 'result'
  sync()
}
async function remove(row) {
  toggle(row)
  await nextTick()
  if (!modal.value?.contains(document.activeElement)) modal.value?.querySelector('.pp-tabs [aria-pressed=true]')?.focus()
}
function clearFilter() {
  filter.min = 0
  filter.video = false
  query.value = ''
}
function rowSize(row) {
  if (isFolder(row) && sizeOf(row) == null) return '—'
  return (isFolder(row) ? '约 ' : '') + size(sizeOf(row))
}
watch([view, () => trail.value.at(-1)?.id], () => { tab.value = 'all'; notice.value = '' })
watch([view, tab, query, sort, () => trail.value.length], () => { if (list.value) list.value.scrollTop = 0 })
watch([stage, settings, inspected, diagnostics], async () => {
  await nextTick()
  modal.value?.querySelector('h2')?.focus()
})
onMounted(() => {
  modal.value.showModal()
  check()
})
onUnmounted(() => { stopping.value = true; generation++; checkId++ })
</script>

<template>
  <dialog ref="modal" class="pp-helper" aria-label="PikPak 推送助手" @cancel.prevent="dismiss" @click.stop @mousedown.stop @keydown.stop>
    <Diagnostics v-if="diagnostics" v-model:rules="rules" :route="source.route" :config="config" :events="service.events"
      :snapshot="snapshot" :mode-label="modeLabel" :match-failed="matchFailed" :storage-note="storageNote"
      :pushed="pushed" :busy="diagnosing || syncing" :can-check-link="!!probeFile"
      @back="diagnostics = false" @refresh="diagnose" @probe="probePikPak"/>
    <AriaConfigDialog v-else-if="settings" :config="config" :service="service" @save="saved" @back="settings = false"/>
    <section v-else-if="inspected" class="pp-body">
      <div class="pp-bar">
        <button class="pp-icon" aria-label="返回清单" @click="inspected = null"><Icon name="back"/></button>
        <h2 tabindex="-1">{{ details.label }}</h2>
      </div>
      <div class="pp-scroll pp-detail">
        <h3>{{ inspected.name }}</h3>
        <p>{{ size(inspected.size) }}</p>
        <template v-if="details.record">
          <p>{{ {push:'推送时间',sync:'同步识别时间',manual:'确认时间'}[details.record.origin] }} · {{ new Date(details.record.at).toLocaleString() }}</p>
          <p>{{ details.record.path }}</p>
          <p v-if="details.record.gid">GID · {{ details.record.gid }}</p>
        </template>
        <template v-if="needsCheck(details.state)">
          <p class="pp-alert">请先核对 Aria2 任务。未确认前不会再次推送。</p>
          <div v-for="t in details.possible" :key="t.gid" class="pp-match">
            <strong>{{ t.reason }}</strong><p>{{ t.path }}</p><p>GID · {{ t.gid }} · {{ {active:'下载中',paused:'已暂停',waiting:'等待中',complete:'已完成'}[t.status] || '已推送' }} · {{ size(t.size) }}</p>
            <button class="pp-link" :disabled="t.claimed" @click="mark(inspected, t); inspected = null">{{ t.claimed ? '已绑定其他文件' : '确认是此任务' }}</button>
          </div>
          <button v-if="!details.possible" class="pp-secondary" @click="mark(inspected); inspected = null">确认已推送</button>
          <button class="pp-link" @click="allow(inspected); inspected = null">已核对，允许本次推送</button>
        </template>
      </div>
    </section>
    <template v-else>
      <header class="pp-bar">
        <span class="pp-brand"><Icon name="cloud" :size="23"/></span>
        <h2 tabindex="-1">推送到 Aria2</h2>
        <button class="pp-state" :class="{ ready: connection === '已连接' }" :disabled="checking || stage === 'sending'" title="重新测试连接" @click="check">
          <i/>{{ connection }}
        </button>
        <button class="pp-link" :disabled="checking || stage === 'sending' || stage === 'scan'" title="接口诊断与代理测试" @click="openDiagnostics">诊断</button>
        <button class="pp-icon" aria-label="Aria2 设置" title="Aria2 设置" :disabled="checking || stage === 'sending' || stage === 'scan'" @click="settings = true"><Icon name="settings" /></button>
        <button class="pp-icon" aria-label="关闭" title="关闭" :disabled="checking || stage === 'sending'" @click="dismiss"><Icon name="close" :size="21"/></button>
      </header>
      <p v-if="storageNote" class="pp-alert">{{ storageNote }}</p>
      <p v-if="['partial','local'].includes(mode) && config.host" role="status" class="pp-alert">
        {{ modeLabel }}{{ syncTime ? ' · ' + syncTime : '' }} · {{ connection === '连接失败' && offline ? '请检查 RPC 配置' : '任务可能重复，请核对后推送' }}
        <button class="pp-link" :disabled="diagnosing || syncing || checking || stage==='sending'" @click="diagnose">{{ diagnosing || syncing ? '同步中…' : '重试同步' }}</button>
        <button class="pp-link" :disabled="checking || stage==='sending' || stage==='scan'" @click="openDiagnostics">查看详情</button>
      </p>
      <template v-if="stage === 'pick'">
        <div class="pp-tools">
          <div class="pp-tabs">
            <button :aria-pressed="view === 'directory'" @click="switchView('directory')">当前目录</button>
            <button :aria-pressed="view === 'selected'" @click="switchView('selected')">已选 <b>{{ selected.size }}</b></button>
          </div>
          <label class="pp-search"><Icon name="search" :size="17"/><input v-model="query" aria-label="搜索名称" type="search" placeholder="搜索名称"></label>
          <select v-model="sort" aria-label="排序">
            <option value="default">默认排序</option><option value="name">名称升序</option>
            <option value="size">大小降序</option><option value="date">最近修改</option>
          </select>
        </div>
        <div class="pp-path">
          <template v-if="view === 'directory'">
            <div class="pp-crumbs">
              <button v-if="trail.length > 1" class="pp-icon" aria-label="上一级" @click="navigate(null, trail.length - 2)"><Icon name="back"/></button>
              <template v-for="(part, i) in trail" :key="part.id">
                <Icon v-if="i" name="next" :size="13"/>
                <button :disabled="i === trail.length - 1" :title="part.name" @click="navigate(null,i)">{{ part.name }}</button>
              </template>
            </div>
            <button class="pp-icon" aria-label="重新加载目录" title="重新加载目录" :disabled="loading" @click="load(true)"><Icon name="refresh" :size="16"/></button>
          </template>
          <template v-else>
            <span>本次清单 · 不改变网盘勾选</span>
            <button class="pp-link" :disabled="!selected.size" @click="selected.clear()">清空已选</button>
          </template>
        </div>
        <nav class="pp-history" aria-label="推送状态">
          <template v-for="(label, id) in groups" :key="id">
            <button v-if="!['folder','failed','partial'].includes(id) || counters[id] || tab === id" :aria-pressed="tab === id" @click="tab = id">{{ label }} {{ counters[id] }}</button>
          </template>
          <button class="pp-sync" :disabled="syncing || diagnosing || !config.host" :title="syncTime ? '上次同步 ' + syncTime : '同步任务和历史记录'" @click="sync"><Icon name="refresh" :size="14"/>{{ syncing ? '同步中' : '同步 Aria2' }}</button>
        </nav>
        <div class="pp-options">
          <label v-if="view === 'directory'"><input type="checkbox" :checked="all" :indeterminate="checked > 0 && !all" :disabled="!visible.length" @change="toggleAll">
            {{ tab !== 'all' || query || hasFilter ? '全选筛选结果' : '全选已加载' }} ({{ visible.length }})</label>
          <span v-else>已选 {{ selected.size }} 项</span>
          <button v-if="view === 'directory'" class="pp-link" :disabled="!visible.some(r => ['new','partial'].includes(category(r))) || syncing" @click="selectNew">全选未推送</button>
          <label><input v-model="filter.video" type="checkbox">仅视频</label>
          <select v-model="filter.min" aria-label="最小文件大小">
            <option :value="0">不限大小</option><option v-for="n in [10,100,500]" :key="n" :value="n">≥ {{ n }} MB</option>
          </select>
        </div>
        <div v-if="hasFilter" class="pp-note">筛选条件也适用于文件夹内的文件。扫描后确认最终清单。<button class="pp-link" @click="clearFilter">重置</button></div>
        <div v-if="missing || error" role="alert" class="pp-alert">
          {{ error || (missing + ' 项未匹配，请重试或在已选中移除') }}
          <button class="pp-link" :disabled="loading" @click="missing ? retryRoot() : load(true)">重试</button>
        </div>
        <div ref="list" class="pp-scroll" :aria-busy="loading">
          <div v-if="loading" class="pp-note" role="status">正在读取目录…</div>
          <div v-for="row in visible" :key="row.id" class="pp-row" :class="{ picked: selected.has(row.id) && view !== 'selected' }">
            <input v-if="view === 'directory'" type="checkbox" :aria-label="'选择 ' + row.name" :checked="selected.has(row.id)" @change="toggle(row)">
            <Icon :name="isFolder(row) ? 'folder' : isVideo(row) ? 'video' : 'file'" :size="23"/>
            <button v-if="isFolder(row) && view === 'directory'" class="pp-name" :title="row.name" @click="navigate(row)">{{ row.name }} <Icon name="next" :size="14"/></button>
            <span v-else class="pp-name" :title="row.name">{{ row.name }}</span>
            <HistoryBadge v-if="!row.missing" :folder="isFolder(row)" :info="status(row)" @inspect="inspect(row)"/>
            <span class="pp-size">{{ row.missing ? '待确认' : rowSize(row) }}</span>
            <button v-if="view === 'selected'" class="pp-icon" :aria-label="'移除 ' + row.name" @click="remove(row)"><Icon name="close" :size="16"/></button>
          </div>
          <div v-if="!visible.length && !loading" class="pp-empty">
            <Icon name="folder" :size="40"/>
            {{ tab !== 'all' || query || (hasFilter && rows.length && view === 'directory') ? '没有符合条件的项目' : view === 'selected' ? '尚未选择文件' : error ? '目录读取失败' : '此目录为空' }}
            <button v-if="tab !== 'all' || query || hasFilter" class="pp-link" @click="tab = 'all'; clearFilter()">清除筛选</button>
            <button v-else-if="view === 'selected'" class="pp-link" @click="switchView('directory')">浏览当前目录</button>
          </div>
        </div>
      </template>
      <div v-else-if="stage === 'review'" class="pp-body">
        <div class="pp-heading">
          <button class="pp-icon" aria-label="返回选择" @click="back"><Icon name="back"/></button>
          <h3>{{ plan.failed.length ? '目录扫描不完整' : '确认文件清单' }}</h3>
          <span>本次推送 {{ selection.items.length }} 个文件 · {{ size(selection.size) }}</span>
        </div>
        <p v-if="plan.failed.length" class="pp-alert">以下目录未能完整读取，尚未提交任何文件。</p>
        <div v-if="!plan.failed.length" class="pp-options pp-review">
          <span>已排除 {{ batchPlan.send.length - selection.items.length }} · 跳过已推送 {{ batchPlan.skipped.length }} · 待核对 {{ batchPlan.pending.length }}</span>
          <label v-if="batchPlan.skipped.length || includeSent"><input v-model="includeSent" type="checkbox">包含已推送文件，重新下载</label>
        </div>
        <div v-if="suggestions && plan.items.length" class="pp-smart-info">
          <strong><Icon name="sparkle" :size="16"/>智能选片</strong>
          <span title="排除非视频、疑似推广和小于 100 MB 的文件，再按同目录大小与分集、分段名称判断">{{ selection.bulk.length ? '按目录推荐 ' + selection.bulk.length + ' 个视频，可手动改选' : '没有可推送的推荐项，可手动勾选' }}</span>
          <button class="pp-link" :aria-pressed="onlyPicked" @click="onlyPicked = !onlyPicked">{{ onlyPicked ? '显示全部' : '只看已选' }} ({{ onlyPicked ? plan.items.length : selection.items.length }})</button>
        </div>
        <BatchFilter v-if="!plan.failed.length && batchPlan.send.length" :selection="selection"/>
        <p v-if="batchPlan.pending.length" class="pp-alert">待核对文件已暂缓。点击对应标签确认旧任务或允许重推。</p>
        <p v-if="plan.skipped" class="pp-note">筛选已排除 {{ plan.skipped }} 个文件</p>
        <div class="pp-scroll">
          <div v-for="f in plan.failed" :key="f.name" class="pp-row"><span class="pp-name">{{ f.name }}</span><span class="pp-danger">{{ f.reason }}</span></div>
          <div v-if="onlyPicked && !reviewRows.length" class="pp-empty">当前没有勾选文件<button class="pp-link" @click="onlyPicked = false">查看全部文件</button></div>
          <div v-for="f in reviewRows" :key="f.id" class="pp-row" :class="{ 'pp-skipped': !selection.checked(f) }">
            <input type="checkbox" :aria-label="'本次推送 ' + f.name" :checked="selection.checked(f)"
              :disabled="!selection.enabled.has(f.id) || !!plan.failed.length" @change="selection.toggle(f, $event.target.checked)">
            <Icon :name="isVideo(f) ? 'video' : 'file'"/>
            <span class="pp-name" :title="[...f.path,f.name].join('/')">{{ [...f.path,f.name].join('/') }}</span>
            <span v-if="selection.available.has(f.id) && !selection.enabled.has(f.id)" class="pp-new">关键词排除</span>
            <span v-else-if="suggestions && selection.available.has(f.id)" class="pp-reason" :class="{ 'pp-suggested': selection.checked(f) }">
              {{ smartReason(f) }}
            </span>
            <HistoryBadge v-if="!selection.available.has(f.id) || (selection.enabled.has(f.id) && (!suggestions || status(f).state !== 'new'))" :info="status(f)" @inspect="inspect(f)"/><span class="pp-size">{{ size(f.size) }}</span></div>
          <div v-if="!plan.items.length && !plan.failed.length" class="pp-empty">没有可提交的文件，请返回调整选择或筛选条件。</div>
        </div>
      </div>
      <div v-else-if="stage === 'result'" class="pp-body">
        <div class="pp-heading" role="status"><h3>提交结果</h3>
          <span>已接收 {{ result.accepted }} · 失败 {{ result.failed.length }} · 待核对 {{ result.uncertain.length }}<template v-if="result.unsent.length"> · 未发送 {{ result.unsent.length }}</template></span>
        </div>
        <p class="pp-note">{{ retryRows.length ? '只处理勾选项。「检查链接」仅请求 PikPak，不会添加下载任务。' : '已接收表示任务已加入 Aria2，实际下载进度请在下载器中查看。' }}</p>
        <BatchFilter v-if="retryRows.length" :selection="retrySelection" retry :checking="checking" @check="checkLinks"/>
        <div class="pp-scroll">
          <div v-for="f in retryRows" :key="f.id" class="pp-row" :class="{ 'pp-skipped': !retrySelection.checked(f) }">
            <input type="checkbox" :aria-label="'选择重试 ' + f.name" :checked="retrySelection.checked(f)"
              :disabled="checking || !retrySelection.enabled.has(f.id)" @change="retrySelection.toggle(f, $event.target.checked)">
            <span class="pp-name" :title="[...f.path, f.name].join('/')">{{ f.name }}</span>
            <span v-if="!retrySelection.available.has(f.id)" class="pp-new">{{ status(f).label }} · 已暂缓</span>
            <span v-else-if="!retrySelection.enabled.has(f.id)" class="pp-new">关键词排除</span>
            <span v-else-if="checks.has(f.id)" :class="checks.get(f.id) === '可获取链接' ? 'pp-ok' : 'pp-danger'" :title="f.reason">{{ checks.get(f.id) }}</span>
            <span v-else :class="f.reason ? 'pp-danger' : 'pp-new'">{{ f.reason || '未发送' }}</span>
          </div>
          <p v-if="result.uncertain.length" class="pp-alert">部分请求未收到回执，请先到 Aria2 核对，以免重复提交。</p>
          <div v-for="f in result.uncertain" :key="f.id" class="pp-row"><span class="pp-name" :title="f.name">{{ f.name }}</span><span class="pp-danger">{{ f.reason }}</span></div>
          <div v-if="!retryRows.length && !result.uncertain.length" class="pp-empty"><Icon name="check" :size="36"/>所有任务均已接收</div>
        </div>
      </div>
      <div v-else class="pp-empty" role="status">
        <h3>{{ stage === 'scan' ? '正在扫描目录' : '正在提交到 Aria2' }}</h3>
        <template v-if="stage === 'scan'">已扫描 {{ progress.scanned }} 个文件夹，找到 {{ progress.found }} 个文件<span class="pp-name">{{ progress.name }}</span></template>
        <template v-else><progress :value="percentage" max="100"/>{{ percentage }}% · 已接收 {{ progress.accepted }} · 失败 {{ progress.failed }} · 待核对 {{ progress.uncertain }}</template>
      </div>
      <p v-if="notice" class="pp-note" role="status">{{ notice }}</p>
      <footer class="pp-foot">
        <div class="pp-summary">
          <strong v-if="stage === 'pick' && !selected.size && visible.length">智能选片范围 · 当前 {{ visible.length }} 项及子目录</strong>
          <strong v-else-if="stage === 'pick'">已选 {{ selected.size }} 项 <span v-if="selected.size">· {{ estimateLabel }}</span></strong>
          <span class="pp-target" :title="config.path"><Icon name="drive" :size="15"/>{{ config.path || 'Aria2 默认目录' }}</span>
        </div>
        <button v-if="stage === 'pick'" class="pp-smart" :disabled="loading || !!error || !!missing || !smartScope.length"
          :title="(selected.size ? '扫描已选项目' : '扫描当前列表') + '（含子目录），按大小和名称预选视频，确认后才推送'"
          @click="prepare(true)"><Icon name="sparkle" :size="17"/>智能选片</button>
        <button v-if="stage === 'pick'" class="pp-primary" :disabled="!selected.size || !!missing" @click="prepare()">下一步 <Icon name="next" :size="16"/></button>
        <button v-else-if="stage === 'scan'" class="pp-secondary" @click="back">取消扫描</button>
        <template v-else-if="stage === 'review'">
          <button v-if="plan.failed.length" class="pp-primary" @click="prepare(smart)">重新扫描</button>
          <button v-else-if="!batchPlan.send.length" class="pp-secondary" @click="back">返回选择</button>
          <button v-else-if="!selection.items.length" class="pp-primary" disabled>未选择文件</button>
          <button v-else-if="!config.host" class="pp-primary" @click="settings = true">配置 Aria2</button>
          <button v-else class="pp-primary" @click="submit()"><Icon name="send" :size="16"/>推送 {{ selection.items.length }} 个文件</button>
        </template>
        <button v-else-if="stage === 'sending'" class="pp-secondary" :disabled="stopping" @click="stopping = true">{{ stopping ? '等待在途请求结束' : '停止后续推送' }}</button>
        <template v-else-if="stage === 'result'">
          <button v-if="retryRows.length" class="pp-primary" :disabled="checking || !retrySelection.items.length" @click="submit(true)">{{ result.unsent.length ? '提交所选' : '重试所选' }} ({{ retrySelection.items.length }})</button>
          <button class="pp-secondary" :disabled="checking" @click="dismiss">完成</button>
        </template>
      </footer>
    </template>
  </dialog>
</template>
