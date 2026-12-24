/** eyefit.ts from to keys... : eyes, lips and brows of stored scans (<from>_<key>.bin) anew; writes <to>_<key>.pack and .look.png (light and reflections on both eyes) */
import { readFileSync, writeFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { castShadows } from '@/bake/shadows'
import { packScan } from '@/project/scan'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { qInv } from '@/core/vec'
import { loadBody, loadReading, png, S } from './lib'
import { raw } from './stage'
const model = await loadBody(), [from, to, ...keys] = process.argv.slice(2)
const f = (v: any) => (v ? v.flat().map((x: number) => x.toFixed(3)).join(' ') : '-')
for (const key of keys) {
  const t0 = Date.now(), { scan } = deserialize(readFileSync(`${S}/lab/${from}_${key}.bin`)) as any
  const reading = await loadReading(key), photo = raw(key); reading.detail = { x: 0, y: 0, scale: 1, image: photo } as any
  const b: any = new ScanBuilder({ model, suit: null as any, skins: [], loadSkin: null as any }, reading, { height: null, frame: null })
  b.fit = () => deserialize(readFileSync(`${S}/lab/fit_${key}.bin`))
  // the surface of the stored scan, so that nothing has to be fitted again
  b.shape(marksOf(reading).tapes)
  const [tone] = b.light.albedo, shot = b.skinShot(), beard = null
  const cast = castShadows({ shot, detail: reading.detail, light: b.light.light, tone, face: b.reading.face, points: b.body.points, triangles: b.triangles, beard } as any)
  const turn = scan.camera.rotation
  const { gaze, eyes, shade, lips } = b.features(shot, tone, cast.brows, null, turn)
  console.log(key, ((Date.now() - t0) / 1000).toFixed(1), 's | iris', f(eyes.iris), 'was', f(scan.eyes.iris), '| lashes', eyes.lashes.toFixed(2), 'pupil', eyes.pupil.toFixed(2), '| on eyes', f(shade?.eyes), 'was', f(scan.shade?.eyes), '| looks', shade?.looks?.map((l: any) => (l ? `${l.width}x${l.height}` : 'none')).join(' '))
  const list = (shade?.looks ?? []).filter(Boolean)
  if (list.length) { const w = 384, rows = list.map((l: any) => { const h = Math.round((w * l.height) / l.width), out = new Uint8Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) out[(y * w + x) * 3 + c] = l.data[((l.height - 1 - Math.floor((y * l.height) / h)) * l.width + Math.floor((x * l.width) / w)) * 4 + c]; return { h, out } }), H = rows.reduce((s: number, r: any) => s + r.h, 0), all = new Uint8Array(w * H * 3); let o = 0; for (const r of rows) { all.set(r.out, o); o += r.out.length } await png(`${S}/lab/${to}_${key}.look.png`, w, H, all, 3) }
  writeFileSync(`${S}/lab/${to}_${key}.pack`, await packScan({ ...scan, residual: b.body.residual, expression: b.body.expression, gaze, eyes, shade, tones: { ...scan.tones, ...(lips && { lips }) } }))
}
void qInv
