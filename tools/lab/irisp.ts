/** irisp.ts names,by,comma keys...: eye colours of stored packs, with the ratios r/g, b/g and the level against the white */
import { existsSync, readFileSync } from 'node:fs'
import { unpackScan } from '@/project/scan'
import { S } from './lib'
const [names, ...keys] = process.argv.slice(2), f = (v: any) => Array.from(v as number[]).map((x) => x.toFixed(3)).join(' ')
for (const k of keys) for (const n of names.split(',')) { const file = `${S}/lab/${n}_${k}.pack`; if (!existsSync(file)) continue; const s = await unpackScan(new Uint8Array(readFileSync(file))) as any, i = s.eyes.iris
  console.log(k, n, 'iris', f(i), `r/g ${(i[0] / i[1]).toFixed(2)} b/g ${(i[2] / i[1]).toFixed(2)}`, 'white', f(s.eyes.white), 'on eyes', s.shade?.eyes?.map(f).join(' | '), 'skin', f(s.tones.skin), 'brows', f(s.tones.brows)) }
