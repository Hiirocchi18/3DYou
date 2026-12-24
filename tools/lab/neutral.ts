/** neutral.ts n... : faces of the CC0 skins before and after neutralFace, as neutral.png */
import { neutralFace } from '@/bake/neutral'
import { headShare } from '@/bake/even'
import { BONE } from '@/body/skeleton'
import { RenderSurface } from '@/body/surface'
import { png, loadBody, S } from './lib'
import { raw } from './stage'
const model = await loadBody(), surface = new RenderSurface(model.quads, 13380, { bones: model.skinBones, weights: model.skinWeights }, { quads: model.uvQuads, uvs: model.uvs }), { bones, weights } = surface.skin, W = 330, H = 420, ids = process.argv.slice(2), out = new Uint8ClampedArray(W * 2 * H * ids.length * 3)
const head = Float32Array.from({ length: surface.pointCount }, (_, i) => { let sum = 0; for (let k = i * 4; k < i * 4 + 4; k++) if (bones[k] === BONE.head || bones[k] === BONE.neck_01) sum += weights[k]; return headShare(sum) })
for (const [row, id] of ids.entries()) {
  const base = raw(`skin-${id}`), t = Date.now(), even = neutralFace(base, model, surface, head); console.log(id, base.width, Date.now() - t, 'ms')
  // the face lies on its side in the map
  for (const [col, im] of [base, even].entries()) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = base.width / 2048, X = Math.floor((1985 - (y / H) * 500) * k), Y = Math.floor((1050 + (x / W - 0.5) * 390) * k), o = (Y * base.width + X) * 4; for (let c = 0; c < 3; c++) out[((row * H + y) * W * 2 + col * W + x) * 3 + c] = im.data[o + c] }
}
png(`${S}/lab/neutral.png`, W * 2, H * ids.length, out)
