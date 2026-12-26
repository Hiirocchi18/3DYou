/** coatwhy.ts prefix keys...: how the garments of a photo are told apart with the fits <prefix>_fit_<key>.bin (ROOT = a snapshot with prints in src/fit/{layers,garments}.ts) */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
import { readPack } from '@/core/pack'
import { BONES } from '@/body/skeleton'
/** triangles on both upper arms */
const armsOf = (g: any) => { const n = { l: 0, r: 0 } as any; for (let t = 0; t < g.indices.length; t += 3) { const v = g.indices[t], bone = BONES[g.bones[v * 4]]; if (bone === 'upperarm_l') n.l++; if (bone === 'upperarm_r') n.r++ } return n.l + n.r ? `[arms ${n.l}/${n.r}]` : '' }
import { png } from './lib'
;(globalThis as any).dumpLabel = (data: Uint8Array, n: number) => png(`${S}/lab/labels_${process.env.TAG ?? 'x'}.png`, n, n, data)
;(globalThis as any).dumpCarried = (data: Uint8Array, n: number) => png(`${S}/lab/carried_${process.env.TAG ?? 'x'}.png`, n, n, data)
const model = await loadBody(), suit = await readPack<any>(new Uint8Array(readFileSync('/home/user/3DYou/public/assets/suit.pack')).buffer as any), [prefix, ...keys] = process.argv.slice(2)
for (const key of keys) {
  const file = `${S}/lab/${prefix}_shaped_${key}.bin`, fit = `${S}/lab/${prefix}_fit_${key}.bin`, reading = await loadReading(key); reading.detail = { x: 0, y: 0, scale: 1, image: raw(key) } as any
  const b: any = new ScanBuilder({ model, suit: { pieces: suit.arrays.suitPiece as any, layout: { uv: suit.arrays.suitUv as any, corners: suit.arrays.suitCorners as any } }, skins: [], loadSkin: async () => null as any }, reading, { height: null, frame: null })
  if (existsSync(file)) Object.assign(b, deserialize(readFileSync(file)))
  else { b.fit = () => deserialize(readFileSync(fit)); b.shape(marksOf(reading).tapes); writeFileSync(file, serialize({ body: b.body, light: b.light })) }
  console.log(key, prefix); const t = performance.now(); try { b.clothes(); console.log('  ->', b.garments.map((g: any) => `${g.id}(${g.layer})${armsOf(g)}`).join(' '), ((performance.now() - t) / 1000).toFixed(0), 's') } catch (e: any) { console.log(String(e.stack).slice(0, 400)) }
}
