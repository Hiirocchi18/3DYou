/** waist.ts packs…: how high the hem of the photo's top and the waistband of the trousers go, against the crotch (cm), around the body, for LAYER=n (layer of the photo's top) */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { loadBody, S } from './lib'
import { specFromScan } from '@/scan'
import { fitOutfit } from '@/wardrobe'
import { SKIN_VERTS } from '@/body/BodyModel'
import { packsFromDisk } from '/home/user/3DYou/tests/wardrobe/packs'
packsFromDisk()
const model = await loadBody()
for (const name of process.argv.slice(2)) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${name}.bin`)) as any
  const rest = model.shape(scan.shape).map((v, i) => v + scan.residual[i])
  let crotch = Infinity
  for (let v = 0; v < SKIN_VERTS; v++) if (Math.abs(rest[v * 3]) < 0.012 && rest[v * 3 + 1] > 0.5) crotch = Math.min(crotch, rest[v * 3 + 1])
  if (process.env.LAYER) for (const g of scan.garments) if (g.slot === 'top' || g.slot === 'outer') g.layer = +process.env.LAYER
  const spec = specFromScan(scan) as any, fitted = await fitOutfit(spec.outfit, { model, positions: rest } as any, { scans: Object.fromEntries(scan.garments.map((g: any) => [g.id, g])) })
  console.log(name, 'crotch', (crotch * 100).toFixed(1), 'cm; items', fitted.map((g) => `${g.id}(${g.layer})`).join(' '))
  for (const g of fitted) {
    if (g.slot !== 'top' && g.slot !== 'bottom' && g.slot !== 'outer') continue
    const ends = new Array(12).fill(g.slot === 'bottom' ? -Infinity : Infinity), off = new Array(12).fill(0)
    for (const { mesh } of g.parts) for (const v of new Set(mesh.indices)) {
      const [x, y, z] = [mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]]
      if (Math.abs(x) > 0.24 || y < crotch - 0.1) continue
      const a = Math.floor(((Math.atan2(x, z) / Math.PI + 1) / 2) * 12) % 12
      if (g.slot === 'bottom' ? y > ends[a] : y < ends[a]) { ends[a] = y; off[a] = Math.hypot(x, z) }
    }
    console.log('  ', g.id.padEnd(14), g.slot === 'bottom' ? 'highest' : 'lowest ', ends.map((y) => ((y - crotch) * 100).toFixed(0).padStart(4)).join(''), ' | from the axis', off.map((o) => (o * 100).toFixed(0).padStart(3)).join(''))
  }
}
