import { test } from 'node:test'
import assert from 'node:assert/strict'
import { effectScope, ref, shallowRef } from 'vue'
import { useHistory } from '../src/composables/useHistory.js'
import { splitPlan } from '../src/utils/history.js'
import { scanSelection, submitBatch } from '../src/utils/queue.js'

const config = { host:'http://localhost:6800/jsonrpc', path:'/downloads', params:'', token:'never-save' }
const source = { scope:'drive:alice', cachedChildren:async () => [] }
const folder = { kind:'drive#folder', id:'p', name:'project' }
const file = id => ({ kind:'drive#file', id, name:id+'.mp4', size:100, parent_id:'p' })
const scan = files => scanSelection([folder],async()=>files,{},()=>{},()=>false)

function setup(t) {
  const disk = new Map()
  const service = {
    storage: {
      canPersist:true,
      readHistory:key=>new Map(JSON.parse(disk.get(key)||'[]')),
      saveHistory:(key,items)=>disk.set(key,JSON.stringify([...items]))
    },
    send:async row=>'gid-'+row.id,
    tasks:async()=>new Map()
  }
  async function mount(src = source) {
    const scope = effectScope()
    t.after(()=>scope.stop())
    const adapter = { ...service, send: (...args) => service.send(...args),
      tasks: async () => ({ mode: 'full', tasks: await service.tasks() }) }
    const api = scope.run(()=>useHistory(src,adapter,ref(config),ref('pick'),shallowRef([folder]),ref([]),ref([{id:'root'}])))
    await api.sync()
    return { ...api, close:()=>scope.stop() }
  }
  return { disk, service, mount }
}

test('批量提交、关闭重开、刷新进度、任务清理与增量再推送', async t => {
  const {disk,service,mount} = setup(t)
  const files = Array.from({length:12},(_,i)=>file(String(i)))
  const plan = await scan(files)
  const first = await mount()
  first.remember(plan)
  const done = await submitBatch(plan.items,x=>first.send(x,config),()=>{},{interval:0})
  assert.equal(done.accepted,12)
  assert.equal(first.status(folder).label,'全部已推送 12/12')
  assert.doesNotMatch([...disk.values()].join(),/never-save/)
  first.close()
  const second = await mount()
  assert.equal(second.status(folder).label,'曾推送')
  assert.equal(second.status(files[0]).record.gid,'gid-0')
  service.tasks = async()=>new Map([['gid-0',{gid:'gid-0',status:'active',size:100,done:62}]])
  await second.sync()
  assert.equal(second.status(files[0]).label,'下载中 62%')
  service.tasks = async()=>new Map([['gid-0',{gid:'gid-0',status:'complete'}]])
  await second.sync()
  service.tasks = async()=>new Map()
  await second.sync()
  assert.equal(second.status(files[0]).label,'已完成')
  const plus = await scan([...files,file('new')])
  second.remember(plus)
  assert.equal(second.status(folder).label,'已推送 12/13')
  assert.deepEqual(splitPlan(plus.items,second.status).send.map(x=>x.id),['new'])
  const other = await mount({...source,scope:'drive:bob'})
  assert.equal(other.status(files[0]).label,'未推送')
})

test('响应丢失持久暂缓，明确失败可重试，允许本次推送不会抹掉待核对历史', async t => {
  const {service,mount} = setup(t)
  const api = await mount()
  const plan = await scan([file('a'),file('b')])
  service.send = async row=>{throw Object.assign(new Error('timeout'),{uncertain:row.id==='a'})}
  const result = await submitBatch(plan.items,x=>api.send(x,config),()=>{},{interval:0})
  assert.equal(result.uncertain.length,1)
  assert.equal(result.failed.length,1)
  api.close()
  const second = await mount()
  assert.equal(second.status(file('a')).label,'待核对')
  assert.equal(second.status(file('b')).label,'未推送')
  second.allow(file('a'))
  assert.equal(second.status(file('a')).label,'未推送')
  const third = await mount()
  assert.equal(third.status(file('a')).label,'待核对')
  third.mark(file('a'))
  assert.equal(third.status(file('a')).label,'已推送')
})

test('本地写入异常不把已接收的 RPC 回执计为失败项', async t => {
  const {service,mount} = setup(t)
  service.storage.saveHistory=()=>{throw new Error('quota')}
  const api=await mount()
  assert.equal(await api.send(file('a'),config),'gid-a')
  assert.match(api.storageNote.value,/写入失败/)
  await api.sync()
  assert.equal(api.status(file('a')).label,'已推送')
})
