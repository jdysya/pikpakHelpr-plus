import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computed, ref } from 'vue'
import { useBatchSelection } from '../src/composables/useBatchSelection.js'
import { mergeResult, submitBatch } from '../src/utils/queue.js'
import { readResponse } from '../src/utils/pikpakResponse.js'
import { resolveLink, submitFile } from '../src/utils/aria.js'
import { splitPlan } from '../src/utils/history.js'

const rows = ['A.mp4','B.JPG','C.png','A.mp4'].map((name,i)=>({id:String(i),name,size:i+1,path:[i===3?'样片':'其他']}))
const ids = list => list.map(f=>f.id)
const noop = () => {}

test('确认清单按相对路径、后缀或名称过滤，忽略大小写，清空关键词保留手动取消项', () => {
  const s = useBatchSelection(ref(rows))
  s.keywords = '.jpg，.PNG; 样片、'
  assert.deepEqual(ids(s.items), ['0'])
  assert.equal(s.size, 1)
  s.toggle(rows[0], false)
  s.mode = 'include'
  assert.deepEqual(ids(s.items), ['1','2','3'])
  s.toggleAll(false)
  assert.equal(s.items.length, 0)
  s.toggleAll(true)
  s.keywords = ''
  assert.deepEqual(ids(s.items), ['1','2','3'])
  s.reset()
  assert.equal(s.size, 10)
  s.keywords = '[a-z]'
  assert.equal(s.items.length,4)
})

test('全选、重置和切换关键词均不越过已推送或待核对保护', () => {
  const includeSent = ref(false)
  const states = ['complete','uncertain','new','possible']
  const s = useBatchSelection(computed(()=>splitPlan(rows, f=>({state:states[f.id]}), includeSent.value).send))
  s.toggleAll(true)
  s.reset()
  assert.deepEqual(ids(s.items), ['2'])
  includeSent.value = true
  assert.deepEqual(ids(s.items), ['0','2'])
  s.keywords = 'mp4'
  assert.deepEqual(ids(s.items), ['2'])
})

test('部分重试合并已接收数，未勾选项、未发送项及待核对项均保留', async () => {
  const prev = {accepted:20, failed:rows.slice(0,2), unsent:[rows[2]], uncertain:[rows[3]]}
  const s = useBatchSelection(ref([...prev.failed,...prev.unsent]))
  s.keywords = '.jpg'
  const sent = []
  const result = await submitBatch(s.items,async f=>{sent.push(f.id);return 'gid'},noop,{interval:0})
  assert.deepEqual(sent, ['0','2'])
  const next = mergeResult(prev,s.items,result)
  assert.deepEqual(next,{accepted:22,failed:[rows[1]],unsent:[],uncertain:[rows[3]]})
})

test('只读取链不回传到 RPC，明确限流暂停后续项，不输出签名、地址或服务端原文', async () => {
  const link = async () => readResponse(400, JSON.stringify({error:'too_many_requests',error_code:1234,
    error_description:'private https://example.invalid/?token=secret'}),'GET','取链')
  await assert.rejects(resolveLink('0',link),/取链失败.*400.*请求频繁.*too_many_requests.*1234/)
  const done = await submitBatch(rows, f=>submitFile(f,{params:'',path:''},link,()=>assert.fail()),noop)
  assert.equal(done.paused,true)
  assert.equal(done.failed.length,1)
  assert.deepEqual(ids(done.unsent),['1','2','3'])
  assert.doesNotMatch(done.failed[0].reason,/private|secret|example/)
  assert.throws(()=>readResponse(429,'<html>private</html>','GET'),{pauseBatch:true})
  assert.throws(()=>readResponse(400,{error:'captcha_required'},'GET'),{pauseBatch:true})
  assert.throws(()=>readResponse(400,{error:'invalid_argument'},'GET'),{pauseBatch:false})
  assert.throws(()=>readResponse(400,'not-json','GET','取链'),/PikPak 取链失败 · HTTP 400/)
})

test('RPC 的 HTTP 错误仍按回执不明处理，不误判成取链失败', async () => {
  const result = await submitBatch([rows[0]],f=>submitFile(f,{params:'',path:''},
    async()=>({web_content_link:'https://example.invalid/file'}),async()=>readResponse(400,{},'POST')),noop)
  assert.equal(result.uncertain.length,1)
  assert.equal(result.failed.length,0)
})
