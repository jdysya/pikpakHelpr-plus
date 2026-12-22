<script setup>
defineProps({ name: String, size: { type: Number, default: 18 } })
const shapes = {
  close: 'M6 6l12 12M18 6L6 18',
  next: 'M9 5l7 7-7 7', back: 'M15 5l-7 7 7 7',
  search: 'M17 10.5a6.5 6.5 0 1 0-13 0 6.5 6.5 0 0 0 13 0ZM15 15l5.5 5.5',
  refresh: 'M20 5v5h-5M20 10a8 8 0 1 0-.7 6',
  send: 'M4 12L21 4l-6 17-3.5-7zM11.5 14L21 4',
  settings: 'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0M18 17a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0',
  drive: 'M2 14l3-9h14l3 9v5H2zM2 14h20M18 16.5h.5',
  file: 'M6 2h8l5 5v15H5V2zM14 2v6h5M9 12h6M9 16h5',
  video: 'M3 5h18v14H3zM10 9l5 3-5 3z',
  sparkle: 'M10 3Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 3ZM19 2v6m-3-3h6',
  check: 'M4 12l5 5L20 6',
  down: 'M6 9l6 6 6-6',
  cloud: 'M6 18a5 5 0 0 1-.5-10A7 7 0 0 1 19 10a4 4 0 0 1-1 8M12 11v10m-4-4 4 4 4-4',
}
</script>

<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" aria-hidden="true" fill="none"
    stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <g v-if="name === 'folder'" stroke="none">
      <path fill="#edaa31" d="M2 6q0-2 2-2h6l2 2h8q2 0 2 2v10q0 2-2 2H4q-2 0-2-2Z"/>
      <rect x="4" y="7" width="16" height="10" rx="1" fill="#fff4ce"/>
      <rect x="2" y="9" width="20" height="11" rx="2" fill="#ffca58"/>
    </g>
    <path v-else :d="shapes[name]"/>
  </svg>
</template>
