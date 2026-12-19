import { test } from 'node:test'
import assert from 'node:assert/strict'
import { driveDeviceId, addDriveFolderSizes, estimateFolderSize, loadDriveSelection, matchDriveSelection } from '../src/utils/drive.js'

const folder = Object.freeze({ id: 'a', name: 'A', kind: 'drive#folder', size: '0', user_id: 'u' })
const file = Object.freeze({ id: 'f', name: 'F', kind: 'drive#file', size: '123' })

test('dbFiles 命中不请求 API，重复 ID 和旧缓存不重复计数', async () => {
  let calls = 0
  const result = await loadDriveSelection(['a', 'f', 'a'], { dbFiles: [folder, file], list: [file] },
    '/drive/all/', () => { calls++ })
  assert.equal(calls, 0)
  assert.deepEqual(result.unmatched, [])
  assert.deepEqual(result.files, [file])
  assert.deepEqual(result.folders, [folder])
  assert.notEqual(result.folders[0], folder)
  assert.equal(result.totalSize, 123)
})

test('部分命中时补全缺失项，不用服务端旧数据覆盖缓存', async () => {
  const queries = []
  const result = await loadDriveSelection(['a', 'f'], { dbFiles: [folder] }, '/drive/all/abc/', async id => {
    queries.push(id)
    return { files: [file, { ...folder, name: 'older' }] }
  })
  assert.deepEqual(queries, ['abc'])
  assert.deepEqual(result.unmatched, [])
  assert.deepEqual(result.folders, [folder])
  assert.deepEqual(result.files, [file])
})

test('接口失败保留已匹配项，未知类型不能当作普通文件', async () => {
  const result = await loadDriveSelection(['a', 'f'], { dbFiles: [folder, { ...file, kind: null }] },
    '/drive/all', async () => { throw new Error('denied') })
  assert.deepEqual(result.folders, [folder])
  assert.deepEqual(result.unmatched, ['f'])
  assert.deepEqual(result.files, [])
})

test('嵌套目录去重、防环，排除回收站，不修改页面数据', async () => {
  const rows = { a: [file, { ...folder, id: 's' }], s: [file, folder, { ...file, id: 'g', size: '7' },
    { ...file, id: 'gone', trashed: true }] }
  assert.equal(await estimateFolderSize(folder, id => rows[id]), 130)
  assert.equal(folder._folderSize, undefined)
})

test('未缓存子目录标记未知，取消后停止遍历', async () => {
  const children = id => id === 'a' ? [file, { ...folder, id: 'sub' }] : []
  assert.equal(await estimateFolderSize(folder, children), null)
  assert.equal(await estimateFolderSize(folder, () => assert.fail(), () => true), null)
})

test('旧版索引仍可估算目录大小，累加直接选中的文件', async () => {
  const store = { list: [folder, file], dbIndex: [{ ...file, id: 'g', parent_id: 'a', size: '8' }] }
  const result = matchDriveSelection(['a', 'f'], store)
  await addDriveFolderSizes(result, store)
  assert.equal(result.totalSize, 131)
  assert.equal(result.folders[0]._folderSize, 8)
})

test('设备请求头去掉前缀和后 32 位，兼容普通 ID 和空值', () => {
  const id = 'a'.repeat(32)
  assert.equal(driveDeviceId('abcde.' + id + 'b'.repeat(32)), id)
  assert.equal(driveDeviceId(id), id)
  assert.equal(driveDeviceId(null), '')
})
