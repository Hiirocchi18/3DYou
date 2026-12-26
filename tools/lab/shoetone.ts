/** shoetone.ts packs...: own colour of each garment of the photo (median and 85th percentile, sRGB), its share `exposed`, and the scan's exposure */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
for (const n of process.argv.slice(2)) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${n}.bin`))
  for (const g of scan.garments) {
    const { color } = g.maps, l: number[][] = []
    for (let i = 0; i < color.data.length; i += 4 * 17) if (color.data[i + 3] >= 128) l.push([color.data[i], color.data[i + 1], color.data[i + 2]])
    const at = (q: number) => [0, 1, 2].map((c) => l.map((v) => v[c]).sort((a, b) => a - b)[Math.floor(l.length * q)]).join('/')
    if (l.length) console.log(n, g.id.padEnd(14), 'median', at(0.5), '85%', at(0.85), 'exposed', g.exposed?.toFixed(2))
  }
}
