import { handsInFront } from '@/fit/start'
import { pixelsPerMetre } from '@/photo/scale'
import { loadReading } from './lib'
for (const key of process.argv.slice(2)) {
  const r = await loadReading(key), ppm = pixelsPerMetre(r.pose), after = handsInFront(r.pose, r.hands, ppm)
  console.log(key, 'ppm', ppm.toFixed(0), 'hands', !!r.hands.l, !!r.hands.r)
  for (const i of [11, 13, 15, 12, 14, 16]) console.log(i, 'photo', r.pose[i].x.toFixed(0), r.pose[i].y.toFixed(0), 'vis', r.pose[i].visibility.toFixed(2), 'world', r.pose[i].world.map((v: number) => (v * 100).toFixed(0)).join(' '), '->', after[i].world.map((v: number) => (v * 100).toFixed(0)).join(' '))
}
