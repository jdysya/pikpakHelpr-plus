import { computed, ref, reactive, shallowRef, onUnmounted } from 'vue'
import { isFolder, matches } from '../utils/queue.js'

export function usePicker(source, include) {
  const selected = reactive(new Map(source.selected.map(id => [id, { id, name: '未匹配的项目', missing: true }])))
  const view = ref(selected.size ? 'selected' : 'directory')
  const trail = ref([source.root])
  const current = computed(() => trail.value.at(-1))
  const rows = shallowRef([])
  const loading = ref(false)
  const error = ref('')
  const query = ref('')
  const sort = ref('default')
  const filter = reactive({ video: false, min: 0 })
  const sizes = reactive(new Map())
  const chosen = computed(() => [...selected.values()])
  const missing = computed(() => chosen.value.filter(row => row.missing).length)
  const sizeOf = row => isFolder(row) ? sizes.get(row.id) : row.size
  const known = computed(() => chosen.value.reduce((n, row) => n + (Number(sizeOf(row)) || 0), 0))
  const incomplete = computed(() => chosen.value.some(row => sizeOf(row) == null))
  const filtered = computed(() => {
    const text = query.value.trim().toLowerCase()
    const list = view.value === 'selected' ? chosen.value : rows.value
    const found = list.filter(row => row.missing || (row.name.toLowerCase().includes(text) &&
      (view.value === 'selected' || matches(row, filter))))
    if (sort.value === 'name') found.sort((a,b) => a.name.localeCompare(b.name, 'zh', { numeric: true }))
    if (sort.value === 'size') found.sort((a,b) => (sizeOf(b) ?? -1) - (sizeOf(a) ?? -1))
    if (sort.value === 'date') found.sort((a,b) => (b.modified_time || '').localeCompare(a.modified_time || ''))
    return found
  })
  const visible = computed(() => filtered.value.filter(include))
  const checked = computed(() => visible.value.filter(row => selected.has(row.id)).length)
  const all = computed(() => visible.value.length > 0 && checked.value === visible.value.length)
  let version = 0
  let disposed = false
  const estimating = new Set()

  async function estimate(entries) {
    const pending = entries.filter(item => isFolder(item) && !sizes.has(item.id) && !estimating.has(item.id))
    if (!pending.length) return
    for (const folder of pending) estimating.add(folder.id)
    try {
      const results = await source.sizes(pending, () => disposed)
      for (const item of results) if (item._folderSize != null) sizes.set(item.id, item._folderSize)
    } finally {
      for (const folder of pending) estimating.delete(folder.id)
    }
  }

  function receive(items) {
    rows.value = items
    for (const row of items) if (selected.has(row.id)) selected.set(row.id, row)
    estimate(chosen.value)
  }

  async function load(refresh = false) {
    const run = ++version
    const cancelled = () => disposed || run !== version
    const root = trail.value.length === 1
    error.value = ''
    loading.value = false
    if (!refresh) receive(root ? source.cached : [])
    if (!refresh && root && source.complete && !missing.value) return
    loading.value = true
    try {
      const items = await source.list(current.value.id, cancelled)
      if (cancelled()) return
      receive(items)
      if (root) {
        source.cached = items
        source.complete = true
      }
    } catch (e) {
      if (!cancelled()) error.value = e.message || '读取目录失败'
    } finally {
      if (!cancelled()) loading.value = false
    }
  }

  function switchView(value) {
    view.value = value
    query.value = ''
  }
  function navigate(row, level) {
    if (row) trail.value.push({ id: row.id, name: row.name })
    else trail.value = trail.value.slice(0, level + 1)
    switchView('directory')
    load()
  }
  function toggle(row) {
    if (selected.has(row.id)) selected.delete(row.id)
    else {
      selected.set(row.id, row)
      estimate([row])
    }
  }
  function toggleAll() {
    const remove = all.value
    for (const row of visible.value) {
      if (remove) selected.delete(row.id)
      else selected.set(row.id, row)
    }
    if (!remove) estimate(chosen.value)
  }
  function retryRoot() {
    trail.value = trail.value.slice(0, 1)
    load(true)
  }
  onUnmounted(() => { disposed = true })
  load()
  return { view, rows, filtered, visible, loading, error, selected, chosen, missing, query, sort, filter,
    known, incomplete, sizeOf, trail, all, checked, toggle, toggleAll, switchView, navigate, retryRoot, load }
}
