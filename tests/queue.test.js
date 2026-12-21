import test from 'node:test'
import assert from 'node:assert/strict'
import { collectPages, scanSelection, submitBatch } from '../src/utils/queue.js'
import { fileOptions, submitFile } from '../src/utils/aria.js'

const file = (id, name = id + '.mp4', size = 52428800) => ({ id, name, size, kind: 'drive#file' })
const folder = id => ({ id, name: id, kind: 'drive#folder' })
const scan = (rows, list, filter = {}) => scanSelection(rows, list, filter, () => {}, () => false)
const noop = () => {}

test('跨空页继续取到末页，重叠 ID 只保留一次', async () => {
  const pages = {
    '': { files: [file('a')], next_page_token: '1' },
    1: { files: [], next_page_token: '2' },
    2: { files: [file('a'), file('b')] }
  }
  assert.deepEqual(await collectPages(t => pages[t]), [file('a'), file('b')])
})

test('重复令牌、异常目录、取消请求都不能宣称已完整读取', async () => {
  await assert.rejects(collectPages(() => ({files:[],next_page_token:'x'})), /重复/)
  await assert.rejects(collectPages(() => ({error: 'denied',files:[]})), /异常/)
  await assert.rejects(collectPages(() => ({})), /异常/)
  await assert.rejects(collectPages(() => ({files:[{}]})), /无法识别/)
  await assert.rejects(collectPages(() => assert.fail(), () => true), /停止/)
})

test('失败子目录不被缓存，重扫包含所有层次，保留路径并防环去重', async () => {
  let fault = true
  const list = id => {
    if (id === 'a') return [file('f'), folder('b')]
    if (fault) throw Error('timeout')
    return [file('g'), folder('a')]
  }
  const rows = [folder('a'), file('f')]
  const first = await scan(rows, list)
  assert.deepEqual(first.failed, [{name:'a/b',reason:'timeout'}])
  fault = false
  const second = await scan(rows, list)
  assert.equal(second.failed.length, 0)
  assert.deepEqual(second.items.map(i => i.id), ['f','g'])
  assert.deepEqual(second.items[1].path, ['a','b'])
})

test('视频与大小筛选应用到目录内容', async () => {
  const plan = await scan([folder('root')], () => [file('v'),file('n','notes.txt'),file('s','small.mov',4)],{video:true,min:10})
  assert.equal(plan.skipped, 2)
  assert.deepEqual(plan.items.map(x => x.id), ['v'])
})

test('串行取链，等待回执后才开始下一项，停止时保留未发送项', async () => {
  let release
  let stop = false
  const wait = new Promise(resolve => { release = resolve })
  const updates = [], started = []
  const rows = [file('a'),file('b'),file('c')]
  const batch = submitBatch(rows, async f => {
    started.push(f.id)
    await wait
    return 'gid'
  }, step => updates.push(step), { stopped: () => stop })
  assert.deepEqual(started, ['a'])
  assert.equal(updates.length, 0)
  stop = true
  release()
  const result = await batch
  assert.equal(result.accepted, 1)
  assert.deepEqual(started, ['a'])
  assert.deepEqual(result.unsent, rows.slice(1))
  assert.equal(updates.length, 1)
})

test('无回执和明确失败分开，重试不提交已接收或待核对项', async () => {
  const sent = []
  const result = await submitBatch([file('a'),file('b'),file('c')], async row => {
    if (row.id === 'b') throw Error('链接失败')
    return row.id === 'a' ? 'gid' : null
  }, noop, { interval: 0 })
  assert.equal(result.accepted,1)
  assert.deepEqual(result.uncertain.map(x => x.id),['c'])
  await submitBatch(result.failed, async row => {sent.push(row.id);return 'gid'}, noop)
  assert.deepEqual(sent, ['b'])
})

test('RPC 超时需核对，拒绝可重试，空链接禁止提交', async () => {
  const item = { ...file('x'),path:[] }
  const config = { path:'',params:'' }
  const link = async () => ({ web_content_link: 'https://example.invalid/file' })
  await assert.rejects(submitFile(item,config,link,async()=>{throw Error()}),{uncertain:true})
  await assert.rejects(submitFile(item,config,link,async()=>({error:{message:'Unauthorized'}})),/密钥/)
  await assert.rejects(submitFile(item,config,async()=>({}),()=>assert.fail()),/下载链接/)
})

test('路径拼接兼容 Windows 和 Unix，目录名不能穿越，参数保留等号', () => {
  const item = { name:'a.mp4',path:['..','A/B'] }
  assert.deepEqual(fileOptions(item,{path:'/downloads/',params:'header=x=y'}),{dir:'/downloads/_/A_B',out:'a.mp4',header:'x=y'})
  assert.equal(fileOptions(item,{path:'C:\\Media',params:''}).dir,'C:\\Media\\_\\A_B')
  assert.throws(()=>fileOptions(item,{path:'',params:'dir=another'}),/目录/)
})
