import { test } from 'node:test'
import assert from 'node:assert/strict'
import { badgeIndex, pageBadges } from '../src/utils/pageBadges.js'
import { historyScope } from '../src/utils/history.js'

const rows = (...items) => new Map(items.map(([id, status, ...parents]) =>
  [id, { id, status, name: 'same.mp4', parents }]))

test('原生页仅按 ID 标记，区分已接收、完成、失败、取消及不确定的记录', () => {
  const records = rows(['a','waiting','p'], ['b','complete','p'], ['c','error','q'],
    ['d','removed','q'], ['e','uncertain','r'], ['f','active','r'], ['g','paused'], ['h','accepted'])
  const { files, folders } = badgeIndex(records)
  assert.deepEqual([...files.values()], ['已推送','已完成','下载失败','已取消','待核对','已推送','已推送','已推送'])
  assert.equal(files.has('same.mp4'), false)
  assert.deepEqual([...folders], [['p','曾推送'],['r','待核对']])
  assert.equal(badgeIndex(new Map([...records].reverse())).folders.get('r'), '待核对')
})

test('滚动复用行、切换视图和账号、更新历史、离开页面后不会串标', t => {
  let notify, repaint, observing = false
  const globals = ['MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame']
  for (const key of globals) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key)
    t.after(() => {
      if (before) Object.defineProperty(globalThis, key, before)
      else delete globalThis[key]
    })
  }
  globalThis.MutationObserver = class {
    constructor(cb) { notify = cb }
    observe() { observing = true }
    disconnect() { observing = false }
  }
  globalThis.requestAnimationFrame = cb => { repaint = cb; return 1 }
  globalThis.cancelAnimationFrame = () => { repaint = null }
  const list = new Map(), grid = new Map()
  for (const host of [list, grid]) {
    host.getAttribute = host.get
    host.setAttribute = host.set
    host.removeAttribute = host.delete
  }
  const row = { id:'a', classList:new Set(['list']),
    querySelector:selector => selector.includes('.thumbnail-wrap') ? grid : list }
  row.classList.contains = row.classList.has
  const app = { querySelectorAll:selector => selector === 'li.row[id]' ? [row] :
    [grid,list].filter(h => h.has('data-pp-aria')) }
  let host = 'http://localhost/jsonrpc'
  let records = rows(['a','accepted','p'])
  const key = historyScope('drive:a', host)
  const ui = pageBadges({ config:()=>({host}), storage:{
    readHistory:k=>k===key ? records : new Map()
  } })
  const sync = (scope='drive:a', force=false) => ui.sync(app, scope, force)
  sync()
  assert.equal(list.get('data-pp-aria'), '已推送')
  row.id = 'b'
  notify()
  repaint()
  assert.equal(list.size, 0)
  row.id = 'p'
  row.classList.add('folder')
  row.classList.add('grid')
  notify()
  repaint()
  assert.equal(grid.get('data-pp-aria'), '曾推送')
  records = rows(['a','uncertain','p'])
  sync('drive:a',true)
  assert.equal(grid.get('data-pp-aria'), '待核对')
  sync('drive:b')
  assert.equal(grid.size, 0)
  sync()
  assert.equal(grid.size, 1)
  host = 'http://localhost/other'
  sync('drive:a', true)
  assert.equal(grid.size, 0)
  host = 'http://localhost/jsonrpc'
  sync('drive:a', true)
  notify()
  sync('')
  assert.equal(grid.size, 0)
  assert.equal(observing, false)
  assert.equal(repaint, null)
})
