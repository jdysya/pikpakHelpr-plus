import { readTasks } from '../utils/history.js'
import { getDownload, pushToAria } from '../api/index.js'
import { readHistory, saveHistory, canPersist, getAriaConfig, saveAriaConfig, validateConfig, buildAria2Payload } from '../utils/storage.js'
import { submitFile, fileOptions, resolveLink } from '../utils/aria.js'

function rpc(config, method, params = []) {
  const args = config.token ? ['token:' + config.token, ...params] : params
  return pushToAria(config.host, buildAria2Payload(method, args))
}

export function useAria2Connection() {
  return {
    storage: { readHistory, saveHistory, canPersist },
    config: getAriaConfig,
    save: saveAriaConfig,
    validate(form) {
      const config = validateConfig(form)
      fileOptions({ name: 'test', path: [] }, config)
      return config
    },
    async check(config) {
      const response = await rpc(validateConfig(config), 'aria2.getVersion')
      if (!response.result) throw new Error('无法连接，请检查 RPC 地址和密钥')
    },
    tasks(config, cancelled) {
      const target = validateConfig(config)
      return readTasks((method, args) => rpc(target, method, args), cancelled)
    },
    async checkLink(id) {
      await resolveLink(id, getDownload)
    },
    send(item, config) {
      return submitFile(item, validateConfig(config), getDownload, rpc)
    }
  }
}
