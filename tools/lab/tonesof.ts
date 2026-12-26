/** tonesof.ts packs…: skin, lips and brows of scans with their luminance, the hair's colour and the irises */
import { readFileSync, existsSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
const srgb = (c: any) => [...c].map((v: number) => Math.round(255 * Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))).join(','), lum = (c: any) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]).toFixed(3)
for (const n of process.argv.slice(2)) { const f = `${S}/lab/${n}.bin`; if (!existsSync(f)) continue; const { scan } = deserialize(readFileSync(f)), t = scan.tones; console.log(n, Object.entries(t).map(([k, v]: any) => (v && v.length === 3 ? `${k} ${srgb(v)} (${lum(v)})` : `${k} ${JSON.stringify(v)?.slice(0, 40)}`)).join('  '), 'iris', srgb(scan.eyes.iris), lum(scan.eyes.iris)) }
