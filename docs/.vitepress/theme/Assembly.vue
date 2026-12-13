<script setup lang="ts">
import { withBase } from 'vitepress'

type SeatColor = 'blue' | 'red' | 'white' | 'rose'
interface Seat {
  id: string
  row: number
  index: number
  angle: number
  x: string
  y: string
  color: SeatColor
  delay: number
}

// Deterministic integer hash in [0, 1) so SSR and client hydration match bit-for-bit.
function hash01(n: number) {
  let x = (n ^ 0x9e3779b9) >>> 0
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}

// The reference diagram has 435 dots, ordered from the inner row outwards.
const rows = [26, 30, 32, 34, 37, 39, 42, 44, 48, 50, 53]
const spacing = 11.575
const seats: Seat[] = []

rows.forEach((count, row) => {
  const radius = (10.5 + row) * spacing
  // Keep the two ends of every arc half a row above the baseline.
  const margin = Math.asin(spacing / (2 * radius))
  const step = (Math.PI - 2 * margin) / (count - 1)
  const split = Math.floor(count / 2)
  for (let index = 0; index < count; index++) {
    const angle = margin + index * step
    let color: SeatColor = index < split ? 'blue' : 'red'
    if ((row === 8 || row === 9) && index === split - 1) color = 'white'
    if (row === rows.length - 1 && index === count - 1) color = 'rose'
    seats.push({
      id: `${row}-${index}`,
      row,
      index,
      angle,
      x: (-radius * Math.cos(angle)).toFixed(2),
      y: (-radius * Math.sin(angle)).toFixed(2),
      color,
      delay: 0,
    })
  }
})

// Tally seats one-by-one from opposite flanks racing inward toward the center aisle.
const tallyStart = 120
const tallySpan = 2000

function tallyDelay(rank: number, total: number, side: 'blue' | 'red') {
  const t = total > 1 ? rank / (total - 1) : 1
  // Brisk opening, deliberate suspenseful beats as both sides approach the center divide.
  const base = 0.68 * t + 0.32 * Math.pow(t, 3.2)
  // Opposing seesaw: blue takes an early edge, red surges mid-count, both clash at center.
  const wave = 0.055 * Math.sin(Math.PI * 2 * t)
  const progress = base + (side === 'blue' ? -wave : wave)
  return Math.round(tallyStart + progress * tallySpan)
}

const blueFront = seats
  .filter((s) => s.color === 'blue')
  .map((seat) => ({
    seat,
    score: seat.angle / (Math.PI / 2) + (hash01(seat.row * 97 + seat.index * 31 + 7) - 0.5) * 0.14,
  }))
  .sort((a, b) => a.score - b.score)

blueFront.forEach(({ seat }, rank) => {
  seat.delay = tallyDelay(rank, blueFront.length, 'blue')
})

const redFront = seats
  .filter((s) => s.color === 'red' || s.color === 'rose')
  .map((seat) => ({
    seat,
    score: (Math.PI - seat.angle) / (Math.PI / 2) + (hash01(seat.row * 83 + seat.index * 47 + 29) - 0.5) * 0.14,
  }))
  .sort((a, b) => a.score - b.score)

redFront.forEach(({ seat }, rank) => {
  seat.delay = tallyDelay(rank, redFront.length, 'red')
})

seats
  .filter((s) => s.color === 'white')
  .sort((a, b) => a.row - b.row)
  .forEach((seat, i) => {
    seat.delay = tallyStart + tallySpan + 70 + i * 80
  })
</script>

<template>
  <div class="assembly" aria-hidden="true">
    <svg viewBox="-268 -272 536 318" fill="none" focusable="false">
      <defs>
        <linearGradient id="brass" x1="0" y1="0" x2=".85" y2="1">
          <stop stop-color="#ac7436" />
          <stop offset=".35" stop-color="#edce8c" />
          <stop offset=".85" stop-color="#ac793b" />
          <stop offset="1" stop-color="#d4ac62" />
        </linearGradient>
      </defs>

      <g stroke="url(#brass)" stroke-width="1.2">
        <path class="rail" pathLength="1" d="M-250 0A250 250 0 0 1 0 -250" />
        <path class="rail" pathLength="1" d="M250 0A250 250 0 0 0 0 -250" />
        <path d="M-108 0a108 108 0 0 1 216 0" />
        <path d="M-250 10H-53 M53 10H250" stroke="#c29f64" stroke-width="1" />
      </g>
      <path d="M-258 0a258 258 0 0 1 516 0" stroke="var(--brass)" stroke-width=".8"
        stroke-dasharray="1 3" opacity=".72" />
      <path class="divide" d="M0 -244V-263" stroke="var(--brass)" stroke-width="1.35" stroke-linecap="round" />

      <g class="seats">
        <circle
          v-for="seat in seats"
          :key="seat.id"
          :cx="seat.x"
          :cy="seat.y"
          r="4.15"
          class="seat"
          :class="seat.color"
          :style="{ '--d': `${seat.delay}ms` }"
        />
      </g>

      <image :href="withBase('/munus.svg')" x="-34" y="-58" width="68" height="68" />
    </svg>
  </div>
</template>

<style scoped>
.assembly {
  --seat-idle: #d8d0c5;
  position: relative;
  isolation: isolate;
  overflow: hidden;
  background:
    radial-gradient(ellipse 46% 62% at 24% 58%, #334cff10, transparent 72%),
    radial-gradient(ellipse 46% 62% at 76% 58%, #f8141410, transparent 72%),
    var(--vp-c-bg);
}
.dark .assembly {
  --seat-idle: #3f3530;
  background:
    radial-gradient(ellipse 46% 62% at 24% 58%, #6178ff1a, transparent 72%),
    radial-gradient(ellipse 46% 62% at 76% 58%, #ff494c1a, transparent 72%),
    var(--vp-c-bg);
}
svg { display: block; width: 100%; }
.seat { fill: var(--seat-color); }
.blue { --seat-color: #33f; }
.red { --seat-color: #f80000; }
.white { --seat-color: #fff; stroke: #9a9eae; stroke-width: .85; }
.rose { --seat-color: #c66; }
.dark .blue { --seat-color: #6178ff; }
.dark .red { --seat-color: #ff494c; }
@media (max-width: 639px) {
  .assembly { grid-row: 1; width: min(80%, 300px); margin: auto; }
}
@media (prefers-reduced-motion: no-preference) {
  .rail {
    stroke-dasharray: 1;
    animation: trace 2.05s cubic-bezier(.38, .08, .25, 1) .08s backwards;
  }
  .divide {
    transform-box: fill-box;
    transform-origin: center bottom;
    animation: lock .28s cubic-bezier(.22, 1.4, .36, 1) 2.1s backwards;
  }
  .seat {
    transform-box: fill-box;
    transform-origin: center;
    animation: tally .32s cubic-bezier(.22, 1.35, .36, 1) var(--d) backwards;
  }
  @keyframes trace { from { stroke-dashoffset: 1; } }
  @keyframes lock {
    from { opacity: 0; transform: scaleY(0); }
    to { opacity: 1; transform: scaleY(1); }
  }
  @keyframes tally {
    0% {
      fill: var(--seat-idle);
      stroke-opacity: 0;
      opacity: .34;
      transform: scale(.48);
    }
    34% {
      fill: var(--seat-color);
      stroke-opacity: 1;
      opacity: 1;
      transform: scale(1.26);
    }
    100% {
      fill: var(--seat-color);
      stroke-opacity: 1;
      opacity: 1;
      transform: scale(1);
    }
  }
}
</style>
