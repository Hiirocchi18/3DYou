/** stub3.ts prefix keys...: how the new rule sees stubble: per half lip/chin/jaw roughness against the cheek, roughness itself, darkness, and the verdict */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { bristles, stubbleOf } from '@/bake/stubble'
import { percentile } from '@/core/image'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const model = await loadBody(), [prefix, ...keys] = process.argv.slice(2)
for (const key of keys) try {
  const reading = await loadReading(key); reading.detail = { x: 0, y: 0, scale: 1, image: raw(key) } as any
  const b: any = new ScanBuilder({ model, suit: null as any, skins: [], loadSkin: async () => null as any }, reading, { height: null, frame: null })
  const file = [prefix, 'b8', 'hs8'].map((p) => `${S}/lab/${p}_shaped_${key}.bin`).find(existsSync)
  if (file) Object.assign(b, deserialize(readFileSync(file)))
  else { const fit = `${S}/lab/${prefix}_fit_${key}.bin`; if (!existsSync(fit)) { console.log(key, 'no fit'); continue } b.fit = () => deserialize(readFileSync(fit)); b.shape(marksOf(reading).tapes); writeFileSync(`${S}/lab/${prefix}_shaped_${key}.bin`, serialize({ body: b.body, light: b.light })) }
  const t = performance.now(), shot = b.skinShot(), list = bristles({ model, points: b.body.points, shot, light: b.light.onSkin ?? b.light.light, covered: null }), ms = performance.now() - t
  const med = (l: any[]) => percentile(l.map((s) => s.level), 0.5), tex = (l: any[]) => Math.sqrt(percentile(l.map((s) => s.rough ** 2), 0.6)), of = (p: string, h: number) => list.filter((s) => s.place === p && s.half === h), all = list.filter((s) => s.place === 'cheek')
  const row = [0, 1].map((h) => { const c = of('cheek', h).length < 24 ? all : of('cheek', h); return ['lip', 'chin', 'jaw'].map((p) => { const l = of(p, h); return l.length < 24 ? `- (${l.length})` : `${(tex(l) / tex(c)).toFixed(2)}×/${tex(l).toFixed(3)}/${(med(l) - med(c)).toFixed(2)}` }).join('  ') })
  console.log(key.padEnd(4), stubbleOf(list).toFixed(2), `${((shot.camera.focal / -b.body.points[2]) / 1000).toFixed(1)}px/mm`, row.join(' | '), `${ms.toFixed(0)} ms`)
} catch (e: any) { console.log(key, String(e.stack).slice(0, 300)) }
