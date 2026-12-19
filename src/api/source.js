import { getDriveStore, getSharePageData, getShareId, getSelectedIds, isSharePage } from '../utils/index.js'
import { addDriveFolderSizes } from '../utils/drive.js'
import { fetchShareFiles, getList, getShareParentId } from './index.js'

// 每次打开独立快照，不向原页面写入选择或脚本字段。
export function createSource() {
  const route = location.pathname
  const share = isSharePage()
  const recent = /^\/drive\/recent\/?$/.test(route)
  const drive = share ? null : getDriveStore()
  const shared = share ? getSharePageData() : null
  const shareId = share && getShareId()
  const token = shared?.data?.pass_code_token
  const last = route.split('/').filter(Boolean).at(-1)
  const rootId = share ? getShareParentId() : recent ? 'recent' : last === 'all' ? '' : last
  const dir = shared?.curDirFiles
  const native = share ? (Array.isArray(dir) ? dir : dir?.files) : drive?.dbFiles
  const cached = (recent || !Array.isArray(native) ? [] : native)
    .filter(row => row?.name && row.id && ['drive#file', 'drive#folder'].includes(row.kind)
      && (row.parent_id ?? '') === (rootId ?? ''))
    .map(row => ({ ...row }))
  const name = recent ? '最近保存' : share ? '分享目录' :
    (document.title.split('|')[0].trim() || '当前目录')
  return {
    route, root: { id: rootId, name }, cached,
    complete: !share && !recent && cached.length > 0 && cached.length === native.length && !drive?.nextPageToken,
    selected: [...new Set(getSelectedIds())],
    async list(parent, cancelled) {
      if (location.pathname !== route) throw new Error('页面已切换，请重新打开助手')
      if (share && (parent === undefined || !token)) throw new Error('分享目录尚未就绪，请刷新页面')
      const result = share
        ? await fetchShareFiles(shareId, parent, token, cancelled)
        : await getList(parent, cancelled)
      return result.files
    },
    async sizes(folders, cancelled) {
      if (share) return []
      const snapshot = { folders: folders.map(row => ({ ...row })), totalSize: 0 }
      await addDriveFolderSizes(snapshot, drive, cancelled)
      return snapshot.folders
    }
  }
}
