/** fitonly.ts tag keys...: repeats only the body fit (no surface) and keeps it as <tag>fit_<key>.bin; prints how far joints moved from fit_<key>.bin */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { readPack } from '@/core/pack'
import { ScanBuilder } from '@/scan/build'
import { placeOf } from '@/fit/human'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const model = await loadBody(), suit = await readPack<any>(new Uint8Array(readFileSync('/home/user/3DYou/public/assets/suit.pack')).buffer as any)
const [tag, ...keys] = process.argv.slice(2)
for (const key of keys) {
  const reading = await loadReading(key); reading.detail = { x: 0, y: 0, scale: 1, image: raw(key) }
  const b = new ScanBuilder({ model, suit: { pieces: suit.arrays.suitPiece as any, layout: { uv: suit.arrays.suitUv as any, corners: suit.arrays.suitCorners as any } }, skins: [] as any, loadSkin: async (f: string) => raw(f) }, reading, { height: null, frame: null })
  const t = performance.now(), fit = (b as any).fit(); writeFileSync(`${S}/lab/${tag}fit_${key}.bin`, serialize(fit))
  const old = `${S}/lab/fit_${key.replace(/^n/, '')}.bin`, before = existsSync(old) ? deserialize(readFileSync(old)) : null
  const names = ['head', 'upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r', 'thigh_l', 'calf_l', 'foot_l', 'thigh_r', 'calf_r', 'foot_r']
  const rel = (st: any, n: string) => { const p = placeOf(st, n), h = placeOf(st, 'pelvis'); return p.map((v: number, c: number) => v - h[c]) }
  console.log(key, ((performance.now() - t) / 1000).toFixed(0), 's', before ? names.map((n) => { const d = rel(fit.state, n).map((v: number, c: number) => 100 * (v - rel(before.state, n)[c])); return `${n} ${d.map((v: number) => v.toFixed(0)).join(',')}` }).join(' | ') : names.map((n) => `${n} ${rel(fit.state, n).map((v: number) => (100 * v).toFixed(0)).join(',')}`).join(' | '))
}
