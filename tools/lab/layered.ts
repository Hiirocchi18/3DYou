/** layered.ts from to keys…: packs in which tops and jackets of the photo lie in layer LAYER (23 when left out), over made-up trousers */
import { readFileSync, writeFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { packScan } from '@/project/scan'
import { S } from './lib'
const [from, to, ...keys] = process.argv.slice(2)
for (const key of keys) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${from}_${key}.bin`))
  for (const g of scan.garments) if (g.slot === 'top' || g.slot === 'outer') g.layer = +(process.env.LAYER ?? 20) + g.layer
  writeFileSync(`${S}/lab/${to}_${key}.pack`, await packScan(scan)); console.log(key, scan.garments.map((g: any) => g.id + ' ' + g.layer).join(' '))
}
