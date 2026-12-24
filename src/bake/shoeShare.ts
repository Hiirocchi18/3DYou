/**
 * Which pixels show the shoes. The networks name things by their looks and may call the toe of a shoe background, or a thing
 * that is carried. Once the shoes are laid over the feet of the person, whatever lies there and is nothing else is shoe.
 */
import type { Rig } from '@/body/skeleton'
import type { Plane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { skinPositions } from '@/core/mesh'
import { projectPoints, renderDepth } from '@/core/raster'
import type { FeetFit } from '@/fit/feet'
import { facesOf, shapeShoe } from '@/fit/shoe'
import { lastOf, shoeSkin, toRest } from '@/fit/shoePose'
import type { ShoePhoto } from './shoeSkin'
import { SKIN } from './shot'

/** Heights at rest between which it is no longer certain that this is the shoe. */
const SURE = [0.085, 0.105]

/** The share of shoe with the gaps closed. `others` are the shares of the other clothes. */
export function shoeShare({ shot, share, crop }: Omit<ShoePhoto, 'legs'>, legs: ShoePhoto['legs'], { plan, feet }: FeetFit, rig: Rig, matrices: ArrayLike<number>, others: Plane[]): Plane {
  const { width: W, height: H } = share
  const [ox, oy] = shot.toPhoto(0, 0)
  const scale = shot.toPhoto(1, 0)[0] - ox
  const k = W / (2 * crop.half)
  const { focal, cx, cy } = shot.camera
  const camera = { width: W, height: H, focal: focal * scale * k, cx: (ox + cx * scale - crop.cx + crop.half) * k, cy: (oy + cy * scale - crop.cy + crop.half) * k }
  const points: number[] = []
  const heights: number[] = []
  const faces: number[] = []
  for (const found of [feet.l, feet.r]) {
    if (!found) continue
    const last = lastOf(rig, plan, found.form)
    for (const sheet of shapeShoe(plan, found.form, { columns: 48, upper: 14 }).sheets) {
      const skin = shoeSkin(last, sheet.points)
      const rest = toRest(last, sheet.points, skin)
      for (const f of facesOf(sheet)) faces.push(heights.length + f)
      for (const v of skinPositions(rest, skin.bones, skin.weights, matrices)) points.push(v)
      for (let i = 1; i < rest.length; i += 3) heights.push(rest[i])
    }
  }
  if (!faces.length) return share
  const shoes = renderDepth(projectPoints(camera, Float32Array.from(points)), faces, W, H)
  const hiding = renderDepth(projectPoints(camera, legs.points), legs.triangles, W, H).inverse.data
  const kinds = new Float32Array(4)
  const data = share.data.slice()
  shoes.triangle.forEach((t, i) => {
    if (t < 0 || data[i] > 0.99 || 1 / shoes.inverse.data[i] - 1 / Math.max(1e-6, hiding[i]) > 0.004) return
    const [X, Y] = [((i % W) + 0.5) / k + crop.cx - crop.half, (Math.floor(i / W) + 0.5) / k + crop.cy - crop.half]
    const inside = shot.material((X - ox) / scale, (Y - oy) / scale, kinds)
    const height = heights[faces[t * 3]]
    const free = 1 - others.reduce((sum, o) => sum + o.data[i], 0) - kinds[SKIN]
    data[i] = Math.max(data[i], smoothstep(0.1, 0.5, inside) * (1 - smoothstep(SURE[0], SURE[1], height)) * smoothstep(0.3, 0.8, free))
  })
  return { ...share, data }
}
