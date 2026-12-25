/** mendwhy.ts keys…: for every limb how sure the network is and how much of each bone the cut-out has */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
for (const key of process.argv.slice(2)) {
  const r = deserialize(readFileSync(`${S}/lab/arms/${key}.bin`)) as any, v = r.body, k = v.size / (2 * v.crop.half)
  for (const [name, marks] of Object.entries({ l: [11, 13, 15, 19], r: [12, 14, 16, 20], ll: [23, 25, 27], rl: [24, 26, 28] }) as any) {
    const at = marks.map((i: number) => [(r.pose[i].x - v.crop.cx + v.crop.half) * k, (r.pose[i].y - v.crop.cy + v.crop.half) * k])
    console.log(key, name.padEnd(2), marks.slice(1).map((_: any, b: number) => { let s = 0; for (let t = 0; t <= 16; t++) { const x = Math.floor(at[b][0] + ((at[b + 1][0] - at[b][0]) * t) / 16), y = Math.floor(at[b][1] + ((at[b + 1][1] - at[b][1]) * t) / 16); s += (v.matte.data[y * v.size + x] ?? 0) > 0.5 ? 1 : 0 } return `sure ${((r.pose[marks[b]].visibility + r.pose[marks[b + 1]].visibility) / 2).toFixed(2)} shown ${(s / 17).toFixed(2)}` }).join(' | '))
  }
}
