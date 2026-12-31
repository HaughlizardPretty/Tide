<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    values: number[]
    color?: string
  }>(),
  { color: '#7edcc5' }
)

const WIDTH = 280
const HEIGHT = 58
const PAD = 5
const gradientId = `spark-${Math.random().toString(36).slice(2, 9)}`

type Point = [number, number]

const points = computed<Point[]>(() => {
  const values = props.values.length >= 2 ? props.values : [0, 0]
  const max = Math.max(...values, 1)
  const span = values.length - 1
  return values.map((value, index) => {
    const x = (index / span) * WIDTH
    const normalized = Math.min(1, Math.max(0, value) / max)
    const y = HEIGHT - PAD - normalized * (HEIGHT - PAD * 2)
    return [Number(x.toFixed(2)), Number(y.toFixed(2))]
  })
})

function buildSmoothPath(input: Point[]): string {
  if (input.length < 2) return ''
  const first = input[0] as Point
  let d = `M ${first[0]} ${first[1]}`
  for (let i = 0; i < input.length - 1; i += 1) {
    const p0 = input[i - 1] ?? (input[i] as Point)
    const p1 = input[i] as Point
    const p2 = input[i + 1] as Point
    const p3 = input[i + 2] ?? p2
    const tension = 0.18
    const cp1x = p1[0] + (p2[0] - p0[0]) * tension
    const cp1y = p1[1] + (p2[1] - p0[1]) * tension
    const cp2x = p2[0] - (p3[0] - p1[0]) * tension
    const cp2y = p2[1] - (p3[1] - p1[1]) * tension
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2[0]} ${p2[1]}`
  }
  return d
}

const linePath = computed(() => buildSmoothPath(points.value))
const areaPath = computed(
  () => `${linePath.value} L ${WIDTH} ${HEIGHT} L 0 ${HEIGHT} Z`
)
const lastPoint = computed(() => points.value[points.value.length - 1] as Point)
</script>

<template>
  <svg
    class="spark"
    :viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
    preserveAspectRatio="none"
    role="presentation"
    aria-hidden="true"
  >
    <defs>
      <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" :stop-color="color" stop-opacity="0.24" />
        <stop offset="1" :stop-color="color" stop-opacity="0" />
      </linearGradient>
    </defs>
    <path :d="areaPath" :fill="`url(#${gradientId})`" />
    <path
      :d="linePath"
      fill="none"
      :stroke="color"
      stroke-width="1.65"
      stroke-linecap="round"
      stroke-linejoin="round"
      vector-effect="non-scaling-stroke"
    />
    <circle
      :cx="lastPoint[0]"
      :cy="lastPoint[1]"
      r="2.2"
      :fill="color"
      class="spark-end"
    />
  </svg>
</template>

<style scoped>
.spark {
  display: block;
  width: 100%;
  height: 52px;
  margin-top: 2px;
  overflow: visible;
}

.spark-end {
  filter: drop-shadow(0 0 4px currentColor);
}
</style>
