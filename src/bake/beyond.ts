/**
 * The light of the photo behind the edges of what it shows. A mask, a bracelet or an arm in front hide skin that stands in the same
 * light as the skin beside them. Without it they would leave a pale patch with a sharp border.
 */
import type { Rgba } from '@/core/image'
import { clamp } from '@/core/linalg'
import { rasterTriangles } from '@/core/raster'
import type { Edges } from '@/fit/edges'
import { spreadValues } from '@/fit/register'
import { hueByte, ofBytes, shareByte, type Shadow } from './shadows'

/** The skin map as triangles in texels, whose corners belong to points of a net over the body. */
export interface LightNet {
  xy: ArrayLike<number>
  tris: ArrayLike<number>
  corners: ArrayLike<number>
  net: Edges
  size: number
  /** Area of a texel on the body in square metres. */
  texel: number
}

export interface LitMaps {
  /** Blue and alpha hold the light of the photo as the skin material reads it, green how far that is known. */
  extra: Rgba
  /** Its alpha holds the third value of that light. */
  relief: Rgba
  /** The same three bytes per texel from before the light was settled on the photo. */
  before: ArrayLike<number>
  /** How certain the photo shows skin at a texel, 0 to 255. */
  trust: ArrayLike<number>
}

/** So far the light goes on, in metres, and it can be this much brighter there than the smooth light (as a log). */
const REACH = 0.04
const STEP = 0.016
const BRIGHTER = 0.35

const logs = ({ share, warm, rosy }: Shadow) => [Math.log(Math.max(0.01, share)), warm, rosy]

/** As far as the light goes on it stands for everything that keeps light away, so green says that it is known there. */
export function lightBeyond({ xy, tris, corners, net, size, texel }: LightNet, { extra, relief, before, trust }: LitMaps): void {
  const count = net.area.length
  const seen = new Float64Array(count)
  const sums = [0, 1, 2].map(() => new Float64Array(count))
  const now = (o: number) => logs(ofBytes(extra.data[o + 2], extra.data[o + 3], relief.data[o + 3]))
  rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
    if (!trust[pixel]) return
    const here = now(pixel * 4)
    for (const [v, part] of [[corners[t * 3], b0], [corners[t * 3 + 1], b1], [corners[t * 3 + 2], b2]]) {
      const w = (part * trust[pixel]) / 255
      seen[v] += w
      for (let k = 0; k < 3; k++) sums[k][v] += w * here[k]
    }
  })
  const weight = seen.map((w) => w * texel * 25)
  const [near, share, warm, rosy] = [seen, ...sums].map((sum) => spreadValues(net, Float64Array.from(seen, (w, v) => (w > 0 ? sum[v] / w : 0)), weight, STEP, 0, (STEP / REACH) ** 2))
  // a texel on the edge between two triangles is drawn by both
  const done = new Uint8Array(size * size)
  rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
    if (done[pixel]) return
    done[pixel] = 1
    const o = pixel * 4
    const [a, b, c] = [corners[t * 3], corners[t * 3 + 1], corners[t * 3 + 2]]
    const at = (of: ArrayLike<number>) => b0 * of[a] + b1 * of[b] + b2 * of[c]
    const own = trust[pixel] / 255
    extra.data[o + 1] = Math.round(255 * (own + (1 - own) * clamp(at(near), 0, 1)))
    if (own === 1) return
    const here = now(o)
    const old = logs(ofBytes(before[pixel * 3], before[pixel * 3 + 1], before[pixel * 3 + 2]))
    extra.data[o + 2] = shareByte(Math.exp(here[0] + (Math.min(BRIGHTER, at(share)) - old[0]) * (1 - own)))
    extra.data[o + 3] = hueByte(here[1] + (at(warm) - old[1]) * (1 - own))
    relief.data[o + 3] = hueByte(here[2] + (at(rosy) - old[2]) * (1 - own))
  })
}
