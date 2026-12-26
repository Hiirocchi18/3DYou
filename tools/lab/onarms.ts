/** onarms.ts packs…: how many triangles of each garment lie on each part of the arms and shoulders (by the strongest bone) */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
import { BONES } from '@/body/skeleton'
const parts = ['clavicle_l', 'upperarm_l', 'lowerarm_l', 'clavicle_r', 'upperarm_r', 'lowerarm_r']
for (const name of process.argv.slice(2)) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${name}.bin`)) as any
  for (const g of scan.garments) {
    const { data, width, height } = g.maps.color, count = new Map<string, number>()
    for (let t = 0; t < g.indices.length; t += 3) {
      const [a, b, c] = [g.indices[t], g.indices[t + 1], g.indices[t + 2]], at = (k: number) => (g.uvs[a * 2 + k] + g.uvs[b * 2 + k] + g.uvs[c * 2 + k]) / 3
      const x = Math.min(width - 1, Math.floor(at(0) * width)), y = Math.min(height - 1, Math.floor((1 - at(1)) * height))
      if (data[(y * width + x) * 4 + 3] < 148) continue
      let best = 0; for (let k = 1; k < 4; k++) if (g.weights[a * 4 + k] > g.weights[a * 4 + best]) best = k
      const n = BONES[g.bones[a * 4 + best]] ?? `twist${g.bones[a * 4 + best]}`
      count.set(n, (count.get(n) ?? 0) + 1)
    }
    if (g.slot === 'top' || g.slot === 'outer' || g.slot === 'dress') console.log(name, g.id.padEnd(12), [...count].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join('  '))
  }
}
