<script setup>
import { computed } from 'vue'
const props = defineProps({ info: Object, folder: Boolean })
const emit = defineEmits(['inspect'])
const title = computed(() => {
  if (props.folder) return '核对文件夹内全部文件'
  const record = props.info.record
  if (!record) return props.info.possible ? '核对旧任务' : '没有匹配的推送记录'
  const source = { push: '推送', manual: '手动确认', sync: '同步识别' }[record.origin]
  return [source + ' · ' + new Date(record.at).toLocaleString(), record.path, record.gid].filter(Boolean).join('\n')
})
</script>
<template>
  <button v-if="folder || info.record || info.possible" type="button" class="pp-badge" :data-state="info.state"
    :title="title" @click="emit('inspect')">{{ info.label }}<span v-if="folder">核对</span></button>
  <span v-else class="pp-new">{{ info.label }}</span>
</template>
