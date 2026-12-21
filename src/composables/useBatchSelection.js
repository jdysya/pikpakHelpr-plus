import { computed, reactive, ref } from 'vue'

// 只在可提交集合里筛选。关键词改变时保留手动取消项，避免清空搜索框后意外重选。
export function useBatchSelection(eligible) {
  const mode = ref('exclude')
  const keywords = ref('')
  const omitted = reactive(new Set())
  const terms = computed(() => keywords.value.toLowerCase().split(/[,，;；、\n]+/).map(t => t.trim()).filter(Boolean))
  const available = computed(() => new Set(eligible.value.map(f => f.id)))
  const matched = computed(() => {
    if (!terms.value.length) return eligible.value
    return eligible.value.filter(f => {
      const path = [...(f.path || []), f.name].join('/').toLowerCase()
      return terms.value.some(t => path.includes(t)) === (mode.value === 'include')
    })
  })
  const enabled = computed(() => new Set(matched.value.map(f => f.id)))
  const items = computed(() => matched.value.filter(f => !omitted.has(f.id)))
  const size = computed(() => items.value.reduce((sum, f) => sum + (Number(f.size) || 0), 0))
  function toggle(f, checked) {
    if (!enabled.value.has(f.id)) return
    if (checked) omitted.delete(f.id)
    else omitted.add(f.id)
  }
  function toggleAll(checked) {
    for (const f of matched.value) toggle(f, checked)
  }
  function reset() {
    omitted.clear()
    keywords.value = ''
    mode.value = 'exclude'
  }
  return reactive({ mode, keywords, available, enabled, items, size, toggle, toggleAll, reset,
    checked: f => enabled.value.has(f.id) && !omitted.has(f.id) })
}
