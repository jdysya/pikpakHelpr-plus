<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { version } from '../../package.json'
import { diagnosticText, reportRows } from '../utils/diagnostics.js'
import { exampleRules, parseRules, inspectRoutes } from '../utils/routes.js'
import { localRoutes } from '../api/localRoutes.js'
import Icon from './Icon.vue'

const props = defineProps({
  route: String, config: Object, events: Object, snapshot: Object, modeLabel: String, matchFailed: Boolean,
  storageNote: String, pushed: Set, busy: Boolean, canCheckLink: Boolean, rules: String
})
const emit = defineEmits(['back','refresh','probe','update:rules'])
const tab = ref('rpc')
const checks = computed(() => reportRows(props.snapshot, props.events, props.matchFailed, props.route))
const report = computed(() => diagnosticText(version, props.config, props.modeLabel, checks.value, props.storageNote))
const copied = ref('')
const manual = ref(false)
async function copy() {
  try { await navigator.clipboard.writeText(report.value); copied.value = '已复制脱敏报告' }
  catch { manual.value = true; copied.value = '请手动复制下方报告' }
}
const parsed = computed(() => parseRules(props.rules))
const observed = shallowRef(new Map())
const port = ref('')
const reading = ref(false)
const sample = ref('')
const routes = computed(() => inspectRoutes(props.snapshot?.tasks || new Map(), props.pushed, parsed.value.rules, observed.value))
const activeHosts = computed(() => new Set(routes.value.rows.filter(row => row.active).map(row => row.host)))
watch([() => props.snapshot, port], () => { observed.value = new Map(); sample.value = '' })
async function observe(event) {
  if (!event.isTrusted || reading.value || !activeHosts.value.size) return
  const endpoint = port.value
  const initial = props.snapshot
  const hosts = activeHosts.value
  reading.value = true
  observed.value = new Map()
  sample.value = ''
  try {
    let result
    try { result = await localRoutes(endpoint, hosts) }
    catch (e) {
      if (e.message !== '控制器需要有效密钥') throw e
      const secret = window.prompt('仅发送至本机 127.0.0.1:' + endpoint + ' 的 Mihomo 控制器。输入内容可见且不保存，取消可退出。')
      if (!secret) return
      result = await localRoutes(endpoint, hosts, secret)
    }
    if (initial !== props.snapshot || endpoint !== port.value) { sample.value = '任务已刷新，请重新核对'; return }
    observed.value = result
    sample.value = new Date().toLocaleTimeString() + ' · 观察到 ' + result.size + ' 个匹配域名'
  } catch (e) {
    sample.value = ['控制器需要有效密钥','请输入控制器端口','缺少油猴跨域权限'].includes(e.message)
      ? e.message : '读取失败，请检查本机控制器和油猴授权'
  } finally { reading.value = false }
}
</script>

<template>
  <section class="pp-body pp-diagnostics">
    <header class="pp-bar">
      <button class="pp-icon" aria-label="返回推送清单" @click="emit('back')"><Icon name="back"/></button>
      <h2 tabindex="-1">诊断与代理测试</h2>
      <button class="pp-link" :disabled="busy || reading || !config.host" @click="emit('refresh')">
        <Icon name="refresh" :size="16"/>{{ busy ? '检测中…' : '重新检测' }}
      </button>
    </header>
    <div class="pp-tools">
      <div class="pp-tabs">
        <button :aria-pressed="tab==='rpc'" @click="tab='rpc'">接口诊断</button>
        <button :aria-pressed="tab==='routes'" @click="tab='routes'">代理测试</button>
      </div>
      <span class="pp-state" :class="{ready: modeLabel==='同步正常'}">{{ modeLabel }}</span>
    </div>
    <div v-if="tab==='rpc'" class="pp-scroll pp-report">
      <p v-if="config.conflict" class="pp-alert">油猴保存的地址或密钥与旧版不同。请核对设置，脚本不会自动切换到旧地址。</p>
      <p v-if="snapshot?.error" class="pp-alert">{{ snapshot.error }}</p>
      <p class="pp-caption">v{{ version }} · {{ !config.host ? '未配置' : config.legacy ? '旧版网页配置' : '油猴独立配置' }} · {{ storageNote || '历史存储可用' }}</p>
      <div v-for="r in checks" :key="r.key" class="pp-check">
        <div>{{ r.name }} <small>{{ r.method }}</small></div>
        <div :class="{ 'pp-fault': r.bad }">{{ r.label }}
          <small>{{ [r.declared, r.count == null ? '' : r.count + ' 项', r.ms == null ? '' : r.ms + ' ms'].filter(Boolean).join(' · ') }}</small>
        </div>
      </div>
      <p class="pp-caption">接口声明仅说明服务端列出了该方法。推送回执只来自实际提交，检测不会添加下载。目录和取链显示本次窗口内最近一次结果。</p>
      <button class="pp-link" :disabled="busy" @click="emit('probe')">{{ canCheckLink ? '检查当前目录和首个已选文件的链接' : '检查当前目录' }}</button>
      <p class="pp-caption">取链会向 PikPak 发起一次请求，可能计入额度。报告不含域名、地址、密钥、路径、任务标识、链接或规则。</p>
      <textarea v-if="manual" readonly aria-label="脱敏报告" :value="report" @focus="$event.target.select()"/>
    </div>
    <div v-else class="pp-scroll pp-report">
      <p class="pp-caption">按顺序匹配 Aria2 的任务域名，首条命中生效。只在当前助手内计算，不更改代理配置。</p>
      <textarea aria-label="分流规则" spellcheck="false" maxlength="16384" :value="rules" @input="emit('update:rules', $event.target.value)"/>
      <div class="pp-rule-help"><small>支持 DOMAIN、DOMAIN-SUFFIX、DOMAIN-KEYWORD、DOMAIN-REGEX 和 MATCH。正则支持字符类和锚点，不支持分组、分支和花括号。</small>
        <button class="pp-link" @click="emit('update:rules', exampleRules)">恢复示例</button></div>
      <p v-if="parsed.errors.length" class="pp-alert">{{ parsed.errors.slice(0,3).join('，') }}。修正后再匹配。</p>
      <template v-else>
        <p v-if="modeLabel !== '同步正常'" class="pp-alert">任务列表不完整，以下结果仅覆盖读取成功的任务。</p>
        <div class="pp-check"><b>下载域名 · {{ routes.rows.length }}</b><b>规则预测</b><b>连接观测</b></div>
        <div class="pp-check" v-for="row in routes.rows" :key="row.host">
          <div>{{ row.host }}<small>{{ row.total }} 个任务 · 本地关联 {{ row.recorded }} · 活动 {{ row.active }}</small></div>
          <div>{{ row.predicted }}<small v-if="row.line">第 {{ row.line }} 行</small></div>
          <div :class="{'pp-fault':row.conflict}">{{ row.actual }}<small v-if="row.conflict">与预测不符</small></div>
        </div>
        <p v-if="!routes.rows.length" class="pp-caption">暂无可识别的下载域名。可在 Aria2 有任务时重新检测。</p>
        <p v-if="routes.missing" class="pp-caption">{{ routes.missing }} 个已关联任务未提供可用域名。</p>
        <p class="pp-caption">统计本地关联任务和已知 PikPak 下载域名，按域名去重。未命中时不能推断默认出口。自定义策略组取决于当前选择。</p>
        <details>
          <summary>可选 · 核对本机 Mihomo 活动连接</summary>
          <p class="pp-caption">仅适用于本机 Aria2 和 Mihomo。输入 HTTP 控制器端口，按需只读一次 /connections。仅比对进程为 aria2c 的同域名活动连接，不保存原始快照和密钥。请仅使用可信的本机端口。</p>
          <div class="pp-rule-help">
            <input v-model.trim="port" :disabled="reading" aria-label="本机控制器端口" inputmode="numeric" maxlength="5" placeholder="控制器端口">
            <button class="pp-link" :disabled="busy || reading || !port || !activeHosts.size" @click="observe">{{ reading ? '核对中…' : '核对活动连接' }}</button>
          </div>
          <p class="pp-caption">{{ sample || (activeHosts.size ? '同域名观测不能区分单个文件。' : '当前没有可核对的活动任务。') }} 未捕获、已结束或未经过内核的连接均为未知。</p>
        </details>
      </template>
    </div>
    <footer class="pp-foot">
      <span role="status" class="pp-caption">{{ tab==='rpc' ? copied : '规则预测不代表实际出口' }}</span>
      <button v-if="tab==='rpc'" class="pp-primary" :disabled="busy" @click="copy">复制脱敏报告</button>
      <button v-else class="pp-secondary" @click="emit('back')">返回助手</button>
    </footer>
  </section>
</template>
