/** armwhere.ts: where every arm starts after the rules for unseen ones, to compare two versions of the code (ROOT) */
import { readFileSync, readdirSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
import { hangUnseen, withoutImagined } from '@/fit/start'
for (const f of readdirSync(`${S}/lab/arms`).sort()) {
  const r = deserialize(readFileSync(`${S}/lab/arms/${f}`)) as any, len = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  const mid = (a: number, c: 'x' | 'y') => (r.pose[a][c] + r.pose[a + 1][c]) / 2, wm = (a: number) => [0, 1, 2].map((k) => (r.pose[a].world[k] + r.pose[a + 1].world[k]) / 2)
  const ppm = Math.hypot(mid(11, 'x') - mid(23, 'x'), mid(11, 'y') - mid(23, 'y')) / Math.max(0.2, len(wm(11), wm(23)))
  const pose = hangUnseen(withoutImagined(r.pose, r.hands, r.body, ppm), r.hands, r.body, { width: r.width, height: r.height }, ppm)
  for (const [k, side] of ['l', 'r'].entries()) console.log(f.slice(0, 3), side, `photo ${r.width}x${r.height}`, 'elbow', pose[13 + k].x.toFixed(0), pose[13 + k].y.toFixed(0), pose[13 + k].visibility.toFixed(2), 'wrist', pose[15 + k].x.toFixed(0), pose[15 + k].y.toFixed(0), pose[15 + k].visibility.toFixed(2), 'raw', r.pose[15 + k].visibility.toFixed(2))
}
