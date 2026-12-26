/** enamel.ts from to: copies a scan's pack data with the enamel that today's rule (KEPT in src/scan/colours.ts) gives to the teeth it measured */
import { readFileSync, writeFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
const [from, to] = process.argv.slice(2), clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const src = readFileSync(`${process.env.ROOT}/src/scan/colours.ts`, 'utf8').match(/const KEPT = (\{[^}]*\})/)![1], KEPT = new Function('return ' + src)()
const { scan } = deserialize(readFileSync(`${S}/lab/${from}.bin`)), m = scan.shade.mouth, b = 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]
const enamel = m.map((v: number) => clamp(b ** KEPT.level, KEPT.least, KEPT.most) * clamp(v / b, 0.75, 1.3) ** KEPT.hue)
console.log(from, 'mouth', m.map((v: number) => v.toFixed(2)).join(), 'enamel', scan.shade.enamel?.map((v: number) => v.toFixed(2)).join(), '->', enamel.map((v: number) => v.toFixed(2)).join(), 'deep', scan.shade.deep?.map((v: number) => v.toFixed(2)).join())
scan.shade.enamel = enamel
const { packScan } = await import(`${process.env.ROOT}/src/project/scan.ts`)
writeFileSync(`${S}/lab/${to}.pack`, await packScan(scan))
