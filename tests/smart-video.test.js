import test from 'node:test'
import assert from 'node:assert/strict'
import { ref, computed } from 'vue'
import { smartVideo } from '../src/utils/smartVideo.js'
import { scanSelection } from '../src/utils/queue.js'
import { useBatchSelection } from '../src/composables/useBatchSelection.js'
import { splitPlan } from '../src/utils/history.js'

const MB = 1024 ** 2
const file = (id, mb, parent_id = 'dir') => ({
  id, kind: 'drive#file', name: id + '.mp4', size: String(mb * MB), parent_id
})
const ids = items => items.map(f => f.id)
const picks = files => [...smartVideo(files)].filter(([,v]) => v.pick).map(([id]) => id)
const folder = id => ({ id, name: id, kind:'drive#folder' })
const clips = [file('clip-a',36),file('clip-b',12),file('clip-c',8)]
const main = file('feature',4096)

test('只推荐主视频，过滤推广目录、广告、安装包和小视频，不改变原文件', () => {
  const rows = [...clips, Object.freeze(main), { ...file('app',400), name:'app.apk', file_category:'VIDEO' },
    { ...file('bonus',1000),path:['影片','示例文宣素材'] }, file('sample',800), file('片名-預告',500),
    file('广告',2000), file('遊戲-test.cc',800), file('trailer',10000)]
  assert.deepEqual(picks(rows),['feature'])
  assert.deepEqual(picks(rows.reverse()),['feature'])
})

test('仅有小视频或大小未知不兜底选最大，短片和非视频仍可手动补选', () => {
  const rows = [...clips, file('unknown',0),file('invalid',NaN),file('tiny-CD1',99)]
  assert.deepEqual(picks(rows),[])
  const s = useBatchSelection(ref(rows), ref(smartVideo(rows)))
  s.toggleAll(true)
  assert.equal(s.items.length,0)
  s.toggle(rows[0],true)
  assert.deepEqual(ids(s.items), ['clip-a'])
  s.reset()
  assert.equal(s.items.length,0)
})

test('按所在目录分别计算相对大小，保留多集、分段和同级大文件', () => {
  const rows = [main,file('extra-small',150),file('film-CD2',120),file('S01E05',100),
    file('片名-下集',110),file('other',512),file('standalone',150,'another')]
  assert.deepEqual(picks(rows),['feature','film-CD2','S01E05','片名-下集','other','standalone'])
  assert.deepEqual(picks([file('one',1000),file('two',200),file('three',199)]),['one','two'])
})

test('扫描保留视频元数据和层级，分目录、重叠选择和硬性大小筛选兼容', async () => {
  const direct = { ...file('special',140), name:'recording', file_category:'VIDEO', parent_id:undefined }
  const plan = await scanSelection([folder('root'),direct], async id => id === 'root' ?
    [main,...clips,folder('child')] : [direct,{...file('other',200),parent_id:undefined}],
    {video:true,min:100},()=>{},()=>false)
  assert.equal(plan.skipped,3)
  assert.equal(plan.members.get('root').size,6)
  assert.deepEqual(picks(plan.items),['special','feature','other'])
})

test('已完成和待核对不自动推送，不把相对较小的视频晋升为主视频', () => {
  const rows = [main,file('extra-small',140),file('pending',2000)]
  const status = f => ({state: f === main ? 'complete' : f.id === 'pending' ? 'possible' : 'new'})
  const include = ref(false)
  const s = useBatchSelection(computed(()=>splitPlan(rows,status,include.value).send),ref(smartVideo(rows)))
  s.toggleAll(true)
  assert.deepEqual(ids(s.items),[])
  include.value = true
  assert.deepEqual(ids(s.items),['feature'])
  include.value = false
  assert.deepEqual(ids(s.items),[])
})

test('推荐、手动改选、关键词及重置相互独立，普通模式仍可全选', () => {
  const rows = [main,...clips]
  const mode = ref(smartVideo(rows))
  const s = useBatchSelection(ref(rows),mode)
  assert.deepEqual(ids(s.items),['feature'])
  s.toggle(main,false)
  s.toggle(clips[0],true)
  s.keywords = 'CLIP'
  assert.equal(s.items.length,0)
  s.keywords = ''
  assert.deepEqual(ids(s.items),['clip-a'])
  s.toggleAll(true)
  assert.deepEqual(ids(s.items),['feature','clip-a'])
  s.reset()
  assert.deepEqual(ids(s.items),['feature'])
  assert.equal(s.size,4096*MB)
  mode.value = null
  assert.equal(s.items.length,4)
})
