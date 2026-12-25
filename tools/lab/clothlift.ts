/** clothlift.ts fitprefix keys…: the clothes step alone; how far wrists, elbows and hands come forward, and how much of each seen hand is hidden by clothes before and after (NOLIFT=1: without the step) */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { readPack } from '@/core/pack'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { BONE, BONES } from '@/body/skeleton'
import { projectPoints, renderDepth } from '@/core/raster'
import { skinPositions } from '@/core/mesh'
import { viewCamera } from '@/fit/surface'
import { atRest } from '@/scan/frame'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const [prefix, ...keys] = process.argv.slice(2), model = await loadBody(), suit = await readPack<any>(new Uint8Array(readFileSync('/home/user/3DYou/public/assets/suit.pack')).buffer as any)
const skins = JSON.parse(readFileSync('/home/user/3DYou/public/assets/skins/skins.json', 'utf8'))
for (const key of keys) {
  const reading = await loadReading(key), photo = raw(key); reading.detail = { x: 0, y: 0, scale: 1, image: photo }
  const b = new ScanBuilder({ model, suit: { pieces: suit.arrays.suitPiece as any, layout: { uv: suit.arrays.suitUv as any, corners: suit.arrays.suitCorners as any } }, skins, loadSkin: async () => null as any }, reading, { height: null, frame: null }) as any
  const file = `${S}/lab/${prefix}${key}.bin`; b.fit = () => deserialize(readFileSync(file)); b.shape(marksOf(reading).tapes)
  const world = () => b.body.state.world, at = () => ['lowerarm_l', 'hand_l', 'lowerarm_r', 'hand_r'].map((n) => [...world().p[(BONE as any)[n]]]), start = at(), lift = b.armsForward.bind(b)
  const hidden = (what: string) => { const v = b.reading.body, cam = viewCamera(b.body.camera, v.crop, v.size), size = v.size, xy = projectPoints(cam, b.body.points)
    const layers = b.garments.length ? b.garments.filter((g: any) => g.slot !== 'shoes').map((g: any) => ({ p: skinPositions(atRest(g, b.body.own.rest), g.bones, g.weights, b.body.state.matrices), t: g.indices })) : [{ p: b.worn.points, t: b.worn.triangles }], depth = layers.map((l: any) => renderDepth(projectPoints(cam, l.p), l.t, size, size).inverse.data)
    for (const s of ['l', 'r']) { let [n, h] = [0, 0]; for (let i = 0; i < 13380; i++) { const name = BONES[model.skinBones[i * 4]] ?? ''; if (!/^(hand|thumb|index|middle|ring|pinky)/.test(name) || !name.endsWith('_' + s)) continue; const k = Math.floor(xy[i * 3 + 1]) * size + Math.floor(xy[i * 3]); if (!(v.classes.bodySkin.data[k] > 0.5)) continue; n++; if (depth.some((d: any) => d[k] > xy[i * 3 + 2] * 1.0015)) h++ }
      console.log(key, what, s, `seen points of the hand ${n}, behind clothes ${n ? Math.round((100 * h) / n) : 0} %`) } }
  b.armsForward = (c: any) => { hidden('before'); const from = at(), t = performance.now(); if (!process.env.NOLIFT) lift(c); console.log(key, 'lift took', (performance.now() - t).toFixed(0), 'ms, forward by cm (elbow l, wrist l, elbow r, wrist r):', at().map((p, i) => ((p[2] - from[i][2]) * 100).toFixed(1)).join(' ')); hidden('after ') }
  const t = performance.now(); b.clothes(); console.log(key, 'clothes', ((performance.now() - t) / 1000).toFixed(0), 's, all in all moved', at().map((p, i) => Math.hypot(...p.map((v, c) => (v - start[i][c]) * 100)).toFixed(1)).join(' '), 'cm')
}
