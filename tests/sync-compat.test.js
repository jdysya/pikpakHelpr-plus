import { test } from 'node:test'
import assert from 'node:assert/strict'
import { effectScope, ref } from 'vue'
import { useHistory } from '../src/composables/useHistory.js'
import { readTaskSnapshot, reconcile, splitPlan, taskSummary } from '../src/utils/history.js'
import { reason, diagnosticText, reportRows } from '../src/utils/diagnostics.js'
import { exampleRules, parseRules, inspectRoutes, connectionEvidence } from '../src/utils/routes.js'

const config = { host:'http://example.invalid/jsonrpc', path:'/test', token:'private', params:'' }
const file = { id:'a', name:'test.mp4', size:40 }
const row = (gid, status='active') => ({ gid, status, totalLength:'40', completedLength:'12',
  files:[{path:'/test/test.mp4',uris:[{uri:'https://dl-us.mypikpak.com/private?signature=secret'}]}] })
const active = taskSummary(row('a1'))
const empty = new Map()
test('第二页拒绝不丢第一页，活动查询超时仍保留已完成记录', async () => {
  const result = await readTaskSnapshot(async (method,args) => {
    if (method.endsWith('Active')) throw new Error('请求超时')
    if (method.endsWith('Stopped')) return {result:[row('done','complete')]}
    if (args[0]) throw new Error('请求失败 HTTP 403')
    return {result:Array.from({length:200},(_,i)=>row('w'+i,'waiting'))}
  })
  assert.equal(result.mode,'partial')
  assert.equal(result.tasks.size,201)
  assert.equal(result.checks.tellActive.label,'请求超时')
  assert.equal(result.checks.tellWaiting.label,'HTTP 403')
  assert.equal(result.checks.tellStopped.ok,true)
})
test('重复分页有界，错误行隔离，完整空列表不算失败',async () => {
  const one = await readTaskSnapshot(async m=>({result:m.endsWith('Waiting') ?
    Array.from({length:200},(_,i)=>row('w'+i,'waiting')) : [null,{},row('valid')]}))
  assert.equal(one.tasks.size,201)
  assert.equal(one.checks.tellWaiting.label,'分页重复')
  assert.match(one.checks.tellActive.label,/跳过 2/)
  assert.equal((await readTaskSnapshot(async()=>({result:[]}))).mode,'full')
})
test('部分同步更新已有回执，不能凭残缺结果认领同名任务',()=>{
  const tasks=new Map([['a1',active]])
  const record={id:'a',gid:'a1',status:'accepted',origin:'push'}
  assert.equal(reconcile([file],new Map([['a',record]]),tasks,config,true).changes.get('a').status,'active')
  const other=reconcile([file],empty,tasks,config,true)
  assert.equal(other.changes.size,0)
  assert.ok(other.candidates.has('a'))
})
function mount(t,service){
  const scope=effectScope()
  t.after(()=>scope.stop())
  const storage={canPersist:true,readHistory:()=>empty,saveHistory(){}}
  return scope.run(()=>useHistory({scope:'drive:demo',cachedChildren:async()=>[]},{storage,...service},
    ref(config),ref('review'),ref([file]),ref([]),ref([])))
}
test('同步抛错也释放锁，重试合并并发，断开时保留待核对', async t=>{
  let calls=0
  const api=mount(t,{tasks(){
    calls++
    if(calls===1)throw new Error('请填写完整的 RPC 地址')
    return {mode:calls===2?'partial':'local',tasks:calls===2?new Map([['a1',active]]):empty}
  }})
  await api.sync()
  assert.equal(api.syncing.value,false)
  assert.match(api.snapshot.value.error,/地址格式/)
  await Promise.all([api.sync(),api.sync()])
  assert.equal(calls,2)
  await api.sync()
  assert.equal(api.mode.value,'local')
  assert.equal(splitPlan([file],api.status,true).pending.length,1)
  api.allow(file)
  assert.equal(splitPlan([file],api.status).send.length,1)
})
test('脱敏输出仅保留固定类别，声明不伪装成实际推送', async()=>{
  const snapshot=await readTaskSnapshot(async()=>({error:{message:'private /test token:secret',code:-32601}}))
  const listMethods={ok:true,label:'正常',methods:['addUri']}
  const text=diagnosticText('2.5.1',config,'仅本地记录',reportRows(snapshot,{listMethods},false),'')
  assert.match(text,/尚未推送 · 已声明/)
  assert.match(text,/不支持该接口/)
  assert.doesNotMatch(text,/secret|example|private|test|token|http:/)
  assert.equal(reason({status:401}),'认证失败，请检查密钥')
  assert.equal(reason(new Error('token:secret HTTP 503')),'HTTP 503')
})
test('给定规则匹配三个下载域名，网页、API、伪后缀保持未命中',()=>{
  const {rules,errors}=parseRules(exampleRules)
  assert.deepEqual(errors,[])
  const hosts=['dl.pikpak.site','dl.pikpak.io','dl-asia-1.mypikpak.com','mypikpak.com','api-drive.mypikpak.com','dl.pikpak.io.bad','dl-.mypikpak.com']
  const tasks=new Map([['g',{gid:'g',hosts}]])
  const {rows}=inspectRoutes(tasks,new Set(['g']),rules)
  assert.deepEqual(rows.filter(r=>r.predicted==='直连').map(r=>r.host).sort(),hosts.slice(0,3).sort())
  assert.equal(inspectRoutes(tasks,new Set(),rules).rows.some(r=>r.host==='api-drive.mypikpak.com'),false)
})
test('首条命中、策略组不猜测、非法正则和不支持的规则报错',()=>{
  const tasks=new Map([['a1',active]])
  const predict=s=>inspectRoutes(tasks,new Set(),parseRules(s).rules).rows[0].predicted
  assert.equal(predict('DOMAIN-SUFFIX,mypikpak.com,PROXY\n'+exampleRules),'代理')
  assert.match(predict('MATCH,自选线路'),/策略组/)
  for(const s of ['DOMAIN-REGEX,[,DIRECT','DOMAIN-REGEX,(a+)+,PROXY','GEOIP,CN,DIRECT','DOMAIN,x','']){
    assert.ok(parseRules(s).errors.length)
  }
})
test('活动观测限定进程和域名，无证据不推断，同一域名多条出口为混合',()=>{
  const host=active.hosts[0]
  const conn=(process,exit)=>({metadata:{host,process},chains:[exit,'group']})
  const live=(...connections)=>connectionEvidence({connections},new Set([host]))
  assert.equal(live(conn('chrome','DIRECT')).size,0)
  const proxy=conn('aria2c.exe','node')
  assert.equal(live(proxy).get(host),'代理')
  assert.equal(live(proxy,conn('aria2c','DIRECT')).get(host),'混合')
  const result=inspectRoutes(new Map([['a1',active]]),new Set(),parseRules(exampleRules).rules,live(proxy))
  assert.equal(result.rows[0].conflict,true)
  assert.doesNotMatch(JSON.stringify(result),/signature|secret|private|test.mp4|node/)
})

test('诊断标明目录和取链接口，不能带出分享路径或文件编号',()=>{
  const rows=route=>reportRows(null,{},false,route).filter(r=>['list','link'].includes(r.key)).map(r=>r.method)
  assert.deepEqual(rows('/s/private-id/path'),['share/detail','share/file_info'])
  assert.deepEqual(rows('/drive/all/private-id'),['files','files/{id}'])
  assert.deepEqual(rows('/drive/recent'),['events / files','files/{id}'])
})
test('等待列表失效后恢复时重新匹配，已确认的记录不被当成新文件',async t=>{
  let failed=true
  const api=mount(t,{tasks:()=>readTaskSnapshot(async method=>{
    if(method.endsWith('Waiting') && failed)throw new Error('请求超时')
    return {result:method.endsWith('Active')?[row('a1')]:[]}
  })})
  await api.sync()
  assert.equal(api.mode.value,'partial')
  assert.equal(api.status(file).state,'possible')
  failed=false
  await api.sync()
  assert.equal(api.mode.value,'full')
  assert.equal(api.status(file).state,'active')
})
