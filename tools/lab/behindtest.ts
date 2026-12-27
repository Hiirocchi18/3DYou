/** behindtest.ts from to keys...: hides hands behind the body on the fits <from>fit_<key>.bin with the code at hand, keeps <to>fit_<key>.bin, draws was | now from the camera, the side and behind */
import { readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { skinMatrices } from '@/body/skeleton'
import { quadTriangles } from '@/fit/body'
import { distinctHands } from '@/fit/hands'
import { skinPoints } from '@/fit/human'
import { isBehind, isTucked, tuckHand } from '@/fit/tuck'
import { pixelsPerMetre } from '@/photo/scale'
import { loadBody, loadReading, png, S, shade } from './lib'
const [from, to, ...keys] = process.argv.slice(2), model = await loadBody(), triangles = quadTriangles(model.quads), size = 420
for (const key of keys) {
  const r: any = await loadReading(key), reading = { ...r, hands: distinctHands(r.hands, r.pose, pixelsPerMetre(r.pose)) }, ppm0 = pixelsPerMetre(reading.pose)
  const kept = deserialize(readFileSync(`${S}/lab/${from}fit_${key}.bin`)), { camera, mask, state: old } = kept, ppm = camera.focal / -old.world.p[0][2], state = structuredClone(old), { rig, shape, world } = state
  const of = (st: any) => { const p = new Float32Array(13380 * 3); skinPoints(model.shape(st.shape), model.skinBones, model.skinWeights, st.matrices, p); return p }
  const posed = of(state)
  for (const side of ['l', 'r'] as const) { const tucked = isTucked(reading, side, ppm0), behind = !tucked && isBehind(reading, side); console.log(key, side, 'tucked', tucked, 'behind', behind); if (behind) { const t = performance.now(); tuckHand({ model, reading, camera, mask, rig, posed, triangles, ppm, behind }, world, side); console.log('  ', ((performance.now() - t) / 1000).toFixed(1), 's') } }
  state.matrices.set(skinMatrices(rig, world)); writeFileSync(`${S}/lab/${to}fit_${key}.bin`, serialize({ ...kept, state }))
  const hip = old.world.p[1], cells: Uint8ClampedArray[] = []
  for (const st of [old, state]) for (const yaw of [0, 90, 180, 270]) {
    const p = of(st), a = (yaw * Math.PI) / 180, q = new Float32Array(p.length)
    for (let v = 0; v < p.length; v += 3) { const [x, y, z] = [p[v] - hip[0], p[v + 1] - hip[1], p[v + 2] - hip[2]]; q[v] = x * Math.cos(a) + z * Math.sin(a); q[v + 1] = y - 0.12; q[v + 2] = z * Math.cos(a) - x * Math.sin(a) - 3 }
    cells.push(shade(q, triangles, { width: size, height: size, focal: size * 2.6, cx: size / 2, cy: size / 2 } as any, size))
  }
  const W = size * 4, all = new Uint8ClampedArray(W * size * 2 * 3); cells.forEach((c, i) => { for (let y = 0; y < size; y++) all.set(c.subarray(y * size * 3, (y + 1) * size * 3), ((Math.floor(i / 4) * size + y) * W + (i % 4) * size) * 3) })
  png(`${S}/lab/behind_${key}.png`, W, size * 2, all)
}
