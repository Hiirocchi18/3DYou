/**
 * Runs the product's scan builder on stored readings: NAME=mine t40.ts keys... writes mine_<key>.bin (scan and marks)
 * and mine_<key>.pack (what the viewer page opens). NAME defaults to "scan". The body fit is kept in fit_<key>.bin
 * and only repeated with FRESH=1. FIT=mine_ keeps it in mine_fit_<key>.bin, so that nobody else is disturbed.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { readPack } from '@/core/pack'
import { packScan } from '@/project/scan'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
import type { Rgba } from '@/core/image'
const shrink = (p: Rgba, most: number): Rgba => { const k = Math.min(1, most / Math.max(p.width, p.height)), w = Math.round(p.width * k), h = Math.round(p.height * k), data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) { const X0 = Math.floor(x / k), X1 = Math.max(X0 + 1, Math.floor((x + 1) / k)), Y0 = Math.floor(y / k), Y1 = Math.max(Y0 + 1, Math.floor((y + 1) / k)); let s = 0, n = 0; for (let j = Y0; j < Math.min(p.height, Y1); j++) for (let i = X0; i < Math.min(p.width, X1); i++) { s += p.data[(j * p.width + i) * 4 + c]; n++ } data[(y * w + x) * 4 + c] = n ? s / n : 255 }
  return { width: w, height: h, data } }
const model = await loadBody(), suit = await readPack<any>(new Uint8Array(readFileSync('/home/user/3DYou/public/assets/suit.pack')).buffer as any)
const skins = JSON.parse(readFileSync('/home/user/3DYou/public/assets/skins/skins.json', 'utf8'))
for (const key of process.argv.slice(2)) {
  const reading = await loadReading(key), photo = raw(key); reading.detail = { x: 0, y: 0, scale: 1, image: photo }
  const t = [performance.now()], lap = (n: string) => { t.push(performance.now()); console.log(key, n, ((t.at(-1)! - t.at(-2)!) / 1000).toFixed(1), 's') }
  const b = new ScanBuilder({ model, suit: { pieces: suit.arrays.suitPiece as any, layout: { uv: suit.arrays.suitUv as any, corners: suit.arrays.suitCorners as any } }, skins, loadSkin: async (f) => raw(f.match(/skin-\d+/)![0]) }, reading, { height: null, frame: null })
  // the fit takes longest and rarely changes: FRESH=1 repeats it
  const file = `${S}/lab/${process.env.FIT ?? ''}fit_${key}.bin`, own = (b as any).fit.bind(b)
  ;(b as any).fit = () => { if (process.env.FRESH !== '1' && existsSync(file)) return deserialize(readFileSync(file)); const f = own(); writeFileSync(file, serialize(f)); return f }
  const marks = marksOf(reading); lap('marks')
  const tapes = b.shape(marks.tapes); lap('shape')
  b.clothes(); lap('clothes'); b.hair(); lap('hair')
  const scan = await b.paint(shrink(photo, 1600), `lab-${key}`); lap('paint')
  console.log(key, 'frame', scan.shape.macros.frame.toFixed(2), 'tapes', tapes.map((v) => `${v.id} ${v.metres?.toFixed(2)}`).join(' '), 'notes', scan.notes.join(' ') || '-', 'gaze', scan.gaze.yaw.toFixed(2), scan.gaze.pitch.toFixed(2), 'hip', scan.pose.hip.map((v) => v.toFixed(2)).join(' '), 'cam', scan.camera.position.map((v) => v.toFixed(2)).join(' '))
  console.log(key, 'eyes', JSON.stringify(scan.eyes, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)), 'tones', JSON.stringify(scan.tones, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)), 'garments', scan.garments.map((g) => g.id).join(' '), 'hair', scan.hair?.count, 'beard', scan.beard?.count)
  const name = `${S}/lab/${process.env.NAME ?? 'scan'}_${key}`
  writeFileSync(`${name}.pack`, await packScan(scan))
  writeFileSync(`${name}.bin`, serialize({ scan, marks: { outline: marks.outline, face: marks.face, hands: marks.hands, tapes } }))
}
