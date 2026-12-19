<script setup>
import { onMounted, onUnmounted, ref, shallowRef } from 'vue'
import AriaDownloadDialog from './components/AriaDownloadDialog.vue'
import FloatingWindow from './components/FloatingWindow.vue'
import { pageBadges } from './utils/pageBadges.js'
import { createSource, pageScope } from './api/source.js'
import { getSelectedIds, isPluginPage } from './utils/index.js'
import { useAria2Connection } from './composables/useAria2Connection.js'

const source = shallowRef(null)
const service = useAria2Connection()
const badges = pageBadges(service)
const visible = ref(isPluginPage())
const count = ref(0)
let timer
// 页面与用户脚本可能使用不同的 Vue 运行时，不能用 computed 跟踪站点 Pinia。
function sync(force = false) {
  visible.value = isPluginPage()
  if (document.hidden && !force) return
  if (!source.value && visible.value) count.value = getSelectedIds().length
  badges.sync(document.getElementById('app'), visible.value ? pageScope() : '', force)
}
function refresh() {
  sync(true)
}
function closeDialog() {
  source.value = null
  refresh()
}
onMounted(() => {
  refresh()
  document.addEventListener('visibilitychange', refresh)
  timer = setInterval(sync, 600)
})
onUnmounted(() => {
  clearInterval(timer)
  document.removeEventListener('visibilitychange', refresh)
  badges.clear()
})
</script>

<template>
  <FloatingWindow v-if="visible" :count="count" @download="source = createSource()"/>
  <AriaDownloadDialog v-if="source" :source="source" :service="service" @close="closeDialog"/>
</template>
