/** handturn.ts: angle between every seen hand and the forearm that the pose network has for it, in the photo; hands do not fold back onto their arms */
import { readFileSync, readdirSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
for (const f of readdirSync(`${S}/lab/arms`).sort()) {
  const r = deserialize(readFileSync(`${S}/lab/arms/${f}`)) as any, len = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  const mid = (a: number, c: 'x' | 'y') => (r.pose[a][c] + r.pose[a + 1][c]) / 2, wm = (a: number) => [0, 1, 2].map((k) => (r.pose[a].world[k] + r.pose[a + 1].world[k]) / 2)
  const ppm = Math.hypot(mid(11, 'x') - mid(23, 'x'), mid(11, 'y') - mid(23, 'y')) / Math.max(0.2, len(wm(11), wm(23)))
  for (const [k, side] of ['l', 'r'].entries()) { const h = r.hands[side]; if (!h) continue
    const e = r.pose[13 + k], w = r.pose[15 + k], hx = h[27] - h[0], hy = h[28] - h[1], ax = h[0] - e.x, ay = h[1] - e.y, turn = (Math.acos((hx * ax + hy * ay) / (Math.hypot(hx, hy) * Math.hypot(ax, ay))) * 180) / Math.PI
    console.log(f.slice(0, 3), side, 'turn', turn.toFixed(0).padStart(4), 'forearm', (Math.hypot(ax, ay) / ppm).toFixed(2), 'm, world', len(e.world, w.world).toFixed(2), 'hand', (Math.hypot(hx, hy) / ppm).toFixed(3), 'wrist marks apart', (Math.hypot(w.x - h[0], w.y - h[1]) / ppm).toFixed(3), 'elbow seen', e.visibility.toFixed(2)) }
}
