import { computed, reactive, ref } from 'vue'

// 只在可提交集合里筛选。关键词改变时保留手动取消项，避免清空搜索框后意外重选。
export function useBatchSelection(eligible, recommendations = ref(null)) {
  const mode = ref('exclude')
  const keywords = ref('')
  const omitted = reactive(new Set())
  const added = reactive(new Set())
  const recommended = f => !recommendations.value || recommendations.value.get(f.id)?.pick === true
  const included = f => !omitted.has(f.id) && (recommended(f) || added.has(f.id))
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
  const items = computed(() => matched.value.filter(included))
  const bulk = computed(() => matched.value.filter(recommended))
  const bulkChecked = computed(() => bulk.value.filter(included).length)
  const size = computed(() => items.value.reduce((sum, f) => sum + (Number(f.size) || 0), 0))
  function toggle(f, checked) {
    if (!enabled.value.has(f.id)) return
    if (checked) {
      omitted.delete(f.id)
      if (!recommended(f)) added.add(f.id)
    } else {
      omitted.add(f.id)
      added.delete(f.id)
    }
  }
  function toggleAll(checked) {
    for (const f of bulk.value) toggle(f, checked)
  }
  function reset() {
    added.clear()
    omitted.clear()
    keywords.value = ''
    mode.value = 'exclude'
  }
  return reactive({ mode, keywords, available, enabled, items, size, bulk, bulkChecked,
    smart: computed(() => !!recommendations.value), toggle, toggleAll, reset,
    checked: f => enabled.value.has(f.id) && included(f) })
}
