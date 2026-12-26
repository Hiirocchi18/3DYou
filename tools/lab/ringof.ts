/** ringof.ts pack…: garments of a scan with layer, size of the mesh, the bones that carry them, and their usual colour */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { BONES } from '@/body/skeleton'
import { S } from './lib'
for (const n of process.argv.slice(2)) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${n}.bin`))
  console.log(n, 'notes', JSON.stringify(scan.notes))
  for (const g of scan.garments) {
    const by = new Map<string, number>()
    for (let v = 0; v < g.bones.length / 4; v++) { const b = BONES[g.bones[v * 4]] ?? `t${g.bones[v * 4]}`; by.set(b, (by.get(b) ?? 0) + 1) }
    const c = [0, 0, 0]; let k = 0; const d = g.maps.color.data; for (let i = 0; i < d.length; i += 4 * 97) if (d[i + 3] > 128) { for (let q = 0; q < 3; q++) c[q] += d[i + q]; k++ }
    console.log(' ', g.id, g.slot, 'layer', g.layer, 'triangles', g.indices.length / 3, 'colour', c.map((v) => Math.round(v / Math.max(1, k))).join('/'), [...by].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([b, m]) => `${b} ${m}`).join(', '))
  }
}
