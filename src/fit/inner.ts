/** The insides of mouth, nose, ears and eye sockets, which no photo shows: they have to move along with the skin outside. */
import { averageShape, SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { triangulate } from '@/core/mesh'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'

const SIZE = 512
const FAR = 8

/** For every skin vertex of the head that is hidden from all sides, the nearest one outside; -1 for all others. */
export function innerSkin(model: BodyModel): Int32Array {
  const partner = new Int32Array(SKIN_VERTS).fill(-1)
  const rest = model.shape(averageShape())
  const joints = model.joints(rest)
  const [cx, cy, cz] = joints.head
  const low = joints.neck_01[1]
  const triangles = triangulate(model.quads)
  const head: number[] = []
  for (let v = 0; v < SKIN_VERTS; v++) if (rest[v * 3 + 1] > low) head.push(v)
  const visible = new Uint8Array(SKIN_VERTS)
  const camera: PhotoCamera = { width: SIZE, height: SIZE, focal: (SIZE * FAR) / 0.36, cx: SIZE / 2, cy: SIZE / 2 }
  const turned = new Float32Array(SKIN_VERTS * 3)
  for (const pitch of [-0.9, -0.35, 0.1, 0.7])
    for (let k = 0; k < 8; k++) {
      const yaw = (k * Math.PI) / 4 + pitch
      const [s, c, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)]
      for (let v = 0; v < SKIN_VERTS; v++) {
        const x = rest[v * 3] - cx
        const y = rest[v * 3 + 1] - cy - 0.06
        const z = rest[v * 3 + 2] - cz
        const d = c * z - s * x
        turned[v * 3] = c * x + s * z
        turned[v * 3 + 1] = cp * y - sp * d
        turned[v * 3 + 2] = cp * d + sp * y - FAR
      }
      const view = projectPoints(camera, turned)
      const { inverse } = renderDepth(view, triangles, SIZE, SIZE)
      for (const v of head) {
        const i = Math.floor(view[v * 3 + 1]) * SIZE + Math.floor(view[v * 3])
        const front = inverse.data[i] ?? 0
        if (front > 0 && 1 / view[v * 3 + 2] < 1 / front + 0.0015) visible[v] = 1
      }
    }
  const outer = head.filter((v) => visible[v])
  for (const v of head) {
    if (visible[v]) continue
    let best = 0.03 ** 2
    for (const o of outer) {
      const d = (rest[o * 3] - rest[v * 3]) ** 2 + (rest[o * 3 + 1] - rest[v * 3 + 1]) ** 2 + (rest[o * 3 + 2] - rest[v * 3 + 2]) ** 2
      if (d < best) [best, partner[v]] = [d, o]
    }
  }
  return partner
}
