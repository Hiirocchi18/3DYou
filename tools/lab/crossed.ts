/** crossed.ts files...: how far (cm) the right and left hand lie in front of the other arm, and arm places from the chest wall */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { placeOf } from '@/fit/human'
import { S } from './lib'
for (const f of process.argv.slice(2)) {
  const { state } = deserialize(readFileSync(`${S}/lab/${f}.bin`)) as any
  const say: string[] = []
  for (const [s, o] of [['l', 'r'], ['r', 'l']]) for (const place of [`hand_${s}`, `middle_01_${s}`]) for (const [from, to] of [[`upperarm_${o}`, `lowerarm_${o}`], [`lowerarm_${o}`, `hand_${o}`]]) {
    const [h, a, b] = [place, from, to].map((n) => placeOf(state, n)); const [hx, hy, ax, ay, bx, by] = [h, a, b].flatMap((v) => [v[0] / -v[2], v[1] / -v[2]])
    const along = Math.min(1, Math.max(0, ((hx - ax) * (bx - ax) + (hy - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2))), off = Math.hypot(hx - ax - along * (bx - ax), hy - ay - along * (by - ay)) * -h[2]
    if (off < 0.12) say.push(`${place}/${from}: along ${along.toFixed(2)} off ${(off * 100).toFixed(0)} front ${(100 * (h[2] - a[2] - along * (b[2] - a[2]))).toFixed(1)}`)
  }
  console.log(f, say.join(' | '))
}
