<script setup>
import { ref } from 'vue'

defineProps({
  show: {
    type: Boolean,
    default: true
  }
})

const emit = defineEmits(['download'])

const DRAG_THRESHOLD = 6
const position = ref(null)
let press = null
let dragged = false

const startDrag = (event) => {
  if (!event.isPrimary || event.button !== 0) return
  const button = event.currentTarget
  const rect = button.parentElement.getBoundingClientRect()
  press = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top }
  dragged = false
  button.setPointerCapture(event.pointerId)
}

const onDrag = (event) => {
  if (press?.id !== event.pointerId) return
  const dx = event.clientX - press.x
  const dy = event.clientY - press.y
  // 按下到松开之间的轻微抖动仍然算点击。
  if (!dragged && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
  dragged = true
  position.value = { '--drag-x': `${press.left + dx}px`, '--drag-y': `${press.top + dy}px` }
}

const stopDrag = (event) => {
  if (press?.id === event.pointerId) press = null
}

const handleDownload = (event) => {
  if (!dragged || event.detail === 0) emit('download')
}
</script>

<template>
  <div v-if="show" class="floating-window" :style="position">
    <button
      type="button"
      class="download-button"
      aria-label="查看选中项并推送到 Aria2"
      title="查看选中项并推送到 Aria2"
      @pointerdown.stop="startDrag"
      @pointermove="onDrag"
      @lostpointercapture="stopDrag"
      @mousedown.stop.prevent
      @click.stop="handleDownload"
    >
      <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
        <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>
      </svg>
    </button>
  </div>
</template>

<style scoped>
.floating-window {
  position: fixed;
  z-index: 9999;
  user-select: none;
  /* 视口临时缩小时仅限制显示位置，不覆盖默认位置或用户的拖动位置。 */
  left: clamp(0px, var(--drag-x, calc(100vw - 80px)), 100vw - 50px);
  top: clamp(0px, var(--drag-y, 150px), 100vh - 50px);
}

.download-button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 50px;
  height: 50px;
  padding: 0;
  border: 0;
  touch-action: none;
  background: linear-gradient(135deg, #409eff, #66b1ff);
  border-radius: 50%;
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(64, 158, 255, 0.3);
  color: white;
  transition: all 0.3s ease;
}

.download-button:hover {
  transform: scale(1.05);
  box-shadow: 0 6px 16px rgba(64, 158, 255, 0.4);
}

.download-button:active {
  transform: scale(0.95);
}
</style>