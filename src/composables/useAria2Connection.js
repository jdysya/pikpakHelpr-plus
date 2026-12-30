import { reactive } from 'vue'
import { readTaskSnapshot } from '../utils/history.js'
import { reason, rpcMethods } from '../utils/diagnostics.js'
import { getDownload, pushToAria } from '../api/index.js'
import { readHistory, saveHistory, canPersist, getAriaConfig, saveAriaConfig, validateConfig, buildAria2Payload } from '../utils/storage.js'
import { submitFile, fileOptions, resolveLink } from '../utils/aria.js'

function rpc(config, method, params = []) {
  const args = config.token ? ['token:' + config.token, ...params] : params
  return pushToAria(config.host, buildAria2Payload(method, args))
}

export function useAria2Connection() {
  const events = reactive({})
  let epoch = 0
  const latest = new Map()
  function reset() {
    epoch++
    for (const key of Object.keys(events)) delete events[key]
  }
  async function observe(key, work, summarize = () => ({})) {
    const run = epoch, id = Symbol(), start = Date.now()
    latest.set(key, id)
    const save = fields => {
      if (run === epoch && latest.get(key) === id) events[key] = { ...fields, ms: Date.now() - start }
    }
    try {
      const result = await work()
      save({ ok: true, label: '正常', ...summarize(result) })
      return result
    } catch (error) {
      save({ ok: false, label: reason(error) })
      throw error
    }
  }
  function query(config, method, type) {
    return rpc(validateConfig(config), method).then(response => {
      if (response?.error) throw response.error
      if (!type(response?.result)) throw new Error('响应格式异常')
      return response.result
    })
  }
  const checkLink = id => observe('link', () => resolveLink(id, getDownload))
  return {
    events, reset, observe,
    storage: { readHistory, saveHistory, canPersist },
    config: getAriaConfig,
    save: saveAriaConfig,
    validate(form) {
      const config = validateConfig(form)
      fileOptions({ name: 'test', path: [] }, config)
      return config
    },
    check(config) {
      return observe('getVersion', () => query(config, 'aria2.getVersion', v => typeof v?.version === 'string' && !!v.version),
        v => ({ label: /^\d+(\.\d+){1,3}$/.test(v.version) && v.version.length < 24 ? '正常 · ' + v.version : '正常' }))
    },
    capabilities(config) {
      return observe('listMethods', () => query(config, 'system.listMethods', Array.isArray),
        methods => ({ methods: rpcMethods.filter(k => methods.includes('aria2.' + k)) }))
    },
    tasks(config, cancelled) {
      const target = validateConfig(config)
      return readTaskSnapshot((method, args) => rpc(target, method, args), cancelled)
    },
    checkLink,
    send(item, config) {
      return submitFile(item, validateConfig(config), async id => ({ web_content_link: await checkLink(id) }),
        (...args) => observe('addUri', () => rpc(...args), response => {
          if (response?.error) return { ok: false, label: reason(response.error) }
          return typeof response?.result === 'string' && response.result
            ? { label: '已接收' } : { ok: false, label: '未收到任务编号' }
        }))
    }
  }
}
