<script setup>
import { onMounted, onUnmounted, ref, shallowRef } from 'vue'
import AriaDownloadDialog from './components/AriaDownloadDialog.vue'
import FloatingWindow from './components/FloatingWindow.vue'
import { createSource } from './api/source.js'
import { getSelectedIds, isPluginPage } from './utils/index.js'
import { useAria2Connection } from './composables/useAria2Connection.js'

const source = shallowRef(null)
const service = useAria2Connection()
const visible = ref(isPluginPage())
const count = ref(0)
let timer
// 页面与用户脚本可能使用不同的 Vue 运行时，不能用 computed 跟踪站点 Pinia。
function sync() {
  visible.value = isPluginPage()
  if (!source.value && visible.value && !document.hidden) count.value = getSelectedIds().length
}
onMounted(() => {
  sync()
  timer = setInterval(sync, 600)
})
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <FloatingWindow v-if="visible" :count="count" @download="source = createSource()"/>
  <AriaDownloadDialog v-if="source" :source="source" :service="service" @close="source = null"/>
</template>
