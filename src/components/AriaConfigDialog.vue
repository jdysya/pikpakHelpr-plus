<script setup>
import { reactive, ref } from 'vue'
import Icon from './Icon.vue'
const props = defineProps({ config: Object, service: Object })
const emit = defineEmits(['save', 'back'])
const form = reactive({ ...props.config })
const reveal = ref(false)
const notice = ref('')
const busy = ref(false)

async function apply(save) {
  busy.value = true
  notice.value = ''
  try {
    const config = props.service.validate(form)
    if (save) {
      await props.service.save(config)
      emit('save', config)
    } else {
      await props.service.check(config)
      notice.value = 'Aria2 连接正常'
    }
  } catch (error) {
    notice.value = error.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="pp-settings" @submit.prevent="apply(true)">
    <div class="pp-bar">
      <button type="button" class="pp-icon" aria-label="返回" @click="emit('back')"><Icon name="back"/></button>
      <h2 tabindex="-1">Aria2 设置</h2>
    </div>
    <div class="pp-scroll pp-fields">
      <label>RPC 地址<input v-model.trim="form.host" type="url" required placeholder="http://127.0.0.1:6800/jsonrpc"></label>
      <div class="pp-key"><label for="pp-token">RPC 密钥</label>
        <span class="pp-secret"><input id="pp-token" v-model="form.token" :type="reveal ? 'text' : 'password'" autocomplete="off" placeholder="可留空">
          <button type="button" class="pp-link" @click="reveal = !reveal">{{ reveal ? '隐藏' : '显示' }}</button>
        </span>
      </div>
      <label>服务器下载目录<input v-model.trim="form.path" placeholder="留空则使用 Aria2 默认目录"></label>
      <label>其他参数<input v-model.trim="form.params" placeholder="例如 split=5;max-connection-per-server=5"></label>
      <p v-if="config.legacy" class="pp-note">保存后配置将写入此脚本的独立存储。旧版页面配置不会自动删除。</p>
      <p role="status">{{ notice }}</p>
    </div>
    <div class="pp-foot">
      <button type="button" class="pp-secondary" :disabled="busy" @click="apply(false)">测试连接</button>
      <button class="pp-primary" :disabled="busy">保存设置</button>
    </div>
  </form>
</template>
