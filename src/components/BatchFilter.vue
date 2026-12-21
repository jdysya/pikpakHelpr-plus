<script setup>
import { computed } from 'vue'
defineEmits(['check'])
const props = defineProps({ selection: Object, retry: Boolean, checking: Boolean })
const all = computed(() => props.selection.enabled.size > 0 && props.selection.items.length === props.selection.enabled.size)
</script>

<template>
  <div class="pp-batch-filter">
    <label><input type="checkbox" :checked="all" :indeterminate="!!selection.items.length && !all"
      :disabled="!selection.enabled.size || checking" @change="selection.toggleAll($event.target.checked)">全选匹配项</label>
    <div class="pp-word-filter">
      <select v-model="selection.mode" aria-label="关键词模式" :disabled="checking">
        <option value="exclude">排除</option><option value="include">仅保留</option>
      </select>
      <input v-model="selection.keywords" type="search" aria-label="文件名或路径关键词" :disabled="checking"
        placeholder="文件名或路径，多词用逗号分隔" title="包含任一关键词即匹配，不区分大小写">
    </div>
    <button class="pp-link" :disabled="checking" @click="selection.reset()">重置</button>
    <button v-if="retry" class="pp-link" :disabled="!checking && !selection.items.length"
      title="只获取选中项的链接，不会提交到 Aria2" @click="$emit('check')">{{ checking ? '停止检查' : '检查链接' }}</button>
  </div>
</template>
