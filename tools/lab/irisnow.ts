/** irisnow.ts name keys...: eye colours of stored scans */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
const [name, ...keys] = process.argv.slice(2), f = (v: any) => (v ? Array.from(v).flat(9).map((x: any) => (+x).toFixed(3)).join(' ') : '-')
for (const k of keys) { const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${k}.bin`)) as any; const { looks, ...rest } = scan.shade ?? {}; console.log(k, 'iris', f(scan.eyes.iris), 'white', f(scan.eyes.white ?? scan.eyes.sclera), 'pupil', scan.eyes.pupil?.toFixed(2), Object.keys(scan.eyes).join(','), '| shade.eyes', f(rest.eyes)) }
