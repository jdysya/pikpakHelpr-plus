import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describe, folderStatus, historyScope, readTaskSnapshot, reconcile, recordFor, splitPlan, taskSummary } from '../src/utils/history.js'
import { scanSelection } from '../src/utils/queue.js'
const readTasks = async call => (await readTaskSnapshot(call)).tasks
const file = (id, name = id + '.mp4') => ({ kind:'drive#file', id, name, size: 100, parent_id:'p' })
const folder = id => ({ kind:'drive#folder', id, name:id })
const conf = { host:'http://localhost:6800/jsonrpc', path:'/movies', token:'secret', params:'' }
const task = (gid, status = 'active', path = '/movies/a.mp4') => taskSummary({
  gid, status, totalLength:'100', completedLength:'34', files:[{path,uris:[{uri:'https://dl-foo.mypikpak.com/a?signature=hidden'}]}]
})
const jobs = (...tasks) => new Map(tasks.map(t => [t.gid,t]))
const empty = new Map()
const rec = recordFor(file('a'), conf, 'g1', 'accepted')
const records = new Map([['a', rec]])

test('历史隔离账号和 RPC，不保存密钥、查询参数、临时链接', () => {
  const key = historyScope('alice',conf.host + '?key=hidden')
  assert.notEqual(key, historyScope('bob',conf.host))
  assert.notEqual(key, historyScope('alice','http://localhost:6801/jsonrpc'))
  assert.doesNotMatch(JSON.stringify([key,rec,task('g1')]),/secret|signature|hidden/)
  assert.equal(historyScope('',conf.host), '')
})
test('按文件 ID / GID 更新，改名后仍识别，清理 Aria2 历史保留已完成或已推送', () => {
  const t = jobs(task('g1'))
  assert.equal(describe(rec,t).label,'下载中 34%')
  const {changes} = reconcile([file('a','renamed')], records, jobs(task('g1','complete')), conf)
  assert.equal(describe(changes.get('a'),empty).label,'已完成')
  assert.equal(describe({...rec,status:'active'},empty).label,'已推送')
  assert.equal(describe(rec,jobs(task('g1','paused'))).label,'已暂停')
})
test('只有可信来源、完整路径、大小及唯一映射都一致才认领旧 GID', () => {
  const t = task('g1')
  const find = (tasks, files=[file('a')]) => reconcile(files,empty,jobs(...tasks),conf)
  const result = find([t])
  assert.equal(result.changes.get('a').gid,'g1')
  assert.deepEqual(result.changes.get('a').parents,['p'])
  assert.equal(find([{...t,size:200}]).changes.size,0)
  for(const r of [find([{...t,pikpak:false}]),find([t,task('g2')]),find([task('g1','active','/other/a.mp4')]),find([t],[file('a'),file('b','a.mp4')])]){
    assert.ok([...r.changes.values()].every(x => !x.gid && x.status === 'uncertain'))
    assert.ok(r.candidates.has('a'))
  }
  assert.equal(reconcile([file('b','a.mp4')],records,jobs(t),conf).changes.has('b'),false)
  assert.equal(find([task('g1','error')]).changes.get('a').status,'error')
})
test('默认跳过已接收及完成，失败允许重试，强制重推仍保留待核对项', () => {
  const states = ['new','accepted','complete','active','waiting','paused','error','removed','possible','uncertain']
  const get = state => ({state})
  const plan = splitPlan(states,get)
  assert.deepEqual(plan.send,['new','error','removed'])
  assert.deepEqual(plan.pending,['possible','uncertain'])
  assert.equal(plan.skipped.length,5)
  assert.deepEqual(splitPlan(states,get,true).pending,plan.pending)
})
test('目录递归包含未勾选类型，父子交叠、防环、空目录和新增文件都正确',async()=>{
  const rows = [file('a'),file('b','note.txt')]
  const scan = () => scanSelection([folder('inner'),folder('p'),folder('empty')], id => id==='p'?[folder('inner')]:id==='inner'?rows:[], {video:true},()=>{},()=>false)
  const before=await scan()
  assert.equal(before.items.length,1)
  const state = id => id === 'c'?'new':'complete'
  assert.equal(folderStatus(before.members.get('p'),state).label,'全部已推送 2/2')
  assert.equal(folderStatus(before.members.get('empty'),state).state,'empty')
  rows.push(file('c'))
  const next=await scan()
  assert.equal(folderStatus(next.members.get('p'),state).label,'已推送 2/3')
  assert.deepEqual(splitPlan(next.items,r=>({state:state(r.id)})).send.map(f=>f.id),['c'])
  assert.equal(folderStatus(null,state,true).label,'曾推送')
})
test('Aria2 同步读取活动、等待和分页历史，响应不完整时不清空本地历史', async () => {
  const calls=[]
  const result = await readTasks(async(method,args)=>{
    calls.push(method)
    const n = method.endsWith('Stopped') && args[0]===0 ? 200 : 1
    return {result:Array.from({length:n},(_,i)=>({gid:method+(Number(args[0])||0)+i,status:'complete'}))}
  })
  assert.equal(calls.length,4)
  assert.equal(result.size,203)
  assert.equal((await readTaskSnapshot(async()=>({error:{}}))).mode,'local')
})

test('跨目录发现同名冲突后撤销推断，单独重开仍需核对，真实回执不被改写', () => {
  const tasks = jobs(task('g1'))
  const first = reconcile([file('a')],empty,tasks,conf).changes
  const b = file('b','a.mp4')
  const second = reconcile([b],first,tasks,conf)
  for (const id of ['a','b']) {
    assert.equal(second.changes.get(id).status,'uncertain')
    assert.equal(second.candidates.get(id)[0].gid,'g1')
  }
  const again = reconcile([b],second.changes,tasks,conf)
  assert.equal(again.changes.size,0)
  assert.ok(again.candidates.has('b'))
  assert.equal(reconcile([b],records,tasks,conf).changes.has('a'),true)
  assert.equal(reconcile([b],records,tasks,conf).changes.get('a').gid,'g1')
})

test('多次失败后的唯一活动任务优先，手工确认不覆盖', () => {
  const tasks = jobs(task('g1','error'),task('g2','active'),task('g3','error'))
  const first = reconcile([file('a')],empty,tasks,conf)
  assert.equal(first.changes.get('a').gid,'g2')
  const manual = recordFor(file('a'),conf,'','accepted','manual')
  const next = reconcile([file('a')],new Map([['a',manual]]),tasks,conf)
  assert.equal(next.changes.size,0)
  assert.equal(next.candidates.size,0)
})

function cdnJob(gid, status, { host = 'dl.pikpak.site', id = 'cdn-file', path = '/movies/sub/a.mp4', size = 100 } = {}) {
  const uri = 'https://' + host + '/download?userid=cdn-user&fileid=' + id + '&g=checksum&signature=' + gid
  return { gid, status, totalLength: String(status === 'error' ? 0 : size),
    completedLength: String(status === 'complete' ? size : 0), files: [{ path, uris: [{ uri }, { uri }] }] }
}
const stopped = (...rows) => readTasks(async method => ({ result: method.endsWith('Stopped') ? rows : [] }))
const failed = { ...rec, path: '/movies/sub/a.mp4', parents: ['p', 'root'], status: 'error' }
const prior = new Map([['a', failed]])

test('跨目录重试以新 GID 为准，原任务零字节，重复同步和清理历史后仍跳过', async () => {
  const old = cdnJob('g1','error')
  const done = cdnJob('g2','complete',{ host:'dl.pikpak.io' })
  for (const tasks of [await stopped(done,old), await stopped(old,done)]) {
    const { changes, candidates } = reconcile([],prior,tasks,conf)
    assert.deepEqual(changes.get('a'), { ...failed, gid:'g2', status:'complete' })
    assert.equal(candidates.size,0)
    assert.doesNotMatch(JSON.stringify([...tasks.values(),...changes.values()]),/cdn-user|cdn-file|checksum|signature|https:/)
    for (const later of [tasks,await stopped(old),empty]) {
      assert.equal(reconcile([file('a')],changes,later,conf).changes.size,0)
      const status = () => describe(changes.get('a'),later)
      assert.equal(status().label,'已完成')
      assert.equal(splitPlan([file('a')],status).skipped.length,1)
    }
  }
})

test('跨队列匹配重试，原任务被清理后优先核对推送时的保存路径', async () => {
  const tasks = await readTasks(async method => ({ result: method.endsWith('Active') ? [cdnJob('g2','active')] :
    method.endsWith('Stopped') ? [cdnJob('g1','error')] : [] }))
  assert.equal(reconcile([],prior,tasks,conf).changes.get('a').status,'active')
  const done = await stopped(cdnJob('g2','complete'))
  assert.equal(reconcile([file('a')],prior,done,{...conf,path:'/changed'}).changes.get('a').gid,'g2')
})

test('来源、路径、大小冲突或存在多份重试时不自动认领', async () => {
  const old = cdnJob('g1','error')
  const done = cdnJob('g2','complete')
  for (const job of [{id:'other'}, {host:'dl.pikpak.site.example.org'}, {host:'web.pikpak.io'},
    {host:'notmypikpak.com'}, {path:'/movies/a.mp4'}, {size:101}, {size:0}, {}]) {
    const tasks = await stopped(old,cdnJob('g3','complete',job),...(Object.keys(job).length ? [] : [done]))
    const result = reconcile([file('a')],prior,tasks,conf)
    assert.equal(result.changes.size,0)
    if (job.size !== 101) assert.ok(result.candidates.has('a'))
  }
  for (const gid of ['g2','g3']) {
    const tasks = await stopped(old,done,cdnJob('g3','error'))
    const other = { ...failed, id:'b', gid, status:tasks.get(gid).status }
    const both = new Map([...prior,['b',other]])
    assert.equal(reconcile([file('a')],both,tasks,conf).changes.size,0)
  }
})
