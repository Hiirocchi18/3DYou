/** armrules.ts: what the arm rules say about everybody in arms/, against the old thresholds */
import { readFileSync, readdirSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
import { armAtRim, armBeside, handInPocket } from '@/fit/arms'
import { withoutImagined } from '@/fit/start'
for (const f of readdirSync(`${S}/lab/arms`).sort()) {
  const r = deserialize(readFileSync(`${S}/lab/arms/${f}`)) as any, len = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  const mid = (a: number, c: 'x' | 'y') => (r.pose[a][c] + r.pose[a + 1][c]) / 2, wm = (a: number) => [0, 1, 2].map((k) => (r.pose[a].world[k] + r.pose[a + 1].world[k]) / 2)
  const ppm = Math.hypot(mid(11, 'x') - mid(23, 'x'), mid(11, 'y') - mid(23, 'y')) / Math.max(0.2, len(wm(11), wm(23)))
  const pose = withoutImagined(r.pose, r.hands, r.body, ppm)
  const say = (['l', 'r'] as const).map((side) => { const k = side === 'l' ? 0 : 1, e = pose[13 + k].visibility, w = pose[15 + k].visibility, z = r.pose[15 + k].world[2], unseen = !r.hands[side] && e < 0.3 && w < 0.6
    return `${side}: ${r.hands[side] ? 'hand found ' : 'no hand    '} elbow ${e.toFixed(2)} wrist ${w.toFixed(2)} z ${z.toFixed(2).padStart(5)} ${unseen ? 'HANGS' : 'as seen'}${armBeside(r.pose, side, r.body, ppm) ? ' beside' : ''}${unseen && armAtRim(pose, side, r.body, ppm) ? ' → at the rim' : ''}${!r.hands[side] && handInPocket(pose, side, r.body, ppm) ? ' + POCKET' : ''}` })
  console.log(f.slice(0, 3), 'ppm', ppm.toFixed(0).padStart(5), '|', say.map((s) => s.padEnd(84)).join('| '))
}
