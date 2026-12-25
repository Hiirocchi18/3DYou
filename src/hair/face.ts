/** Where beards and brows grow, drawn once on the average face. */
import type { Vec3 } from '@/core/vec'
import { smoothstep } from '@/core/linalg'
import type { RootMask, Scalp } from './scalp'

/** Parts of the beard with their own length and density. */
export interface BeardPlace {
  /** 0 to 1 each. */
  moustache: number
  /** Chin and the strip below the lower lip. */
  chin: number
  /** Cheeks and jaw up to the sideburns. */
  cheeks: number
  neck: number
}

export class Face {
  private readonly at: (landmark: number) => Vec3
  private readonly nose: Vec3
  private readonly corner: Vec3
  private readonly top: Vec3
  private readonly low: Vec3
  private readonly chin: Vec3
  private readonly ear: Vec3

  constructor(scalp: Scalp) {
    const marks = scalp.model.faceLandmarks(scalp.average)
    this.at = (i) => [marks[i * 3], marks[i * 3 + 1], marks[i * 3 + 2]]
    this.nose = this.at(2)
    this.corner = this.at(291)
    this.top = this.at(0)
    this.low = this.at(17)
    this.chin = this.at(152)
    this.ear = this.at(454)
  }

  /** Shares of the beard's parts at a position on the average head. */
  beard(p: Vec3, out: BeardPlace = { moustache: 0, chin: 0, cheeks: 0, neck: 0 }): BeardPlace {
    const { nose, corner, top, low, chin, ear } = this
    out.moustache = out.chin = out.cheeks = out.neck = 0
    const x = Math.abs(p[0])
    const wide = Math.abs(corner[0])
    if (p[2] < ear[2] - 0.019 || p[1] > ear[1] + 0.022 || p[1] < chin[1] - 0.05) return out
    // lips: an almond between the corners of the mouth
    const middle = p[1] > corner[1] ? top[1] + 0.0025 : low[1] - 0.001
    const half = Math.max(0, 1 - (x / (wide * 1.08)) ** 2) ** 0.6
    const lips = p[1] > corner[1] ? (p[1] - corner[1]) / Math.max(0.0008, (middle - corner[1]) * half) : (corner[1] - p[1]) / Math.max(0.0008, (corner[1] - middle) * half)
    const off = x > wide * 1.06 ? 1 : smoothstep(0.98, 1.15, lips)
    // upper edge: under the nose, down around the mouth, then up along the cheek to the ear
    const s = smoothstep(wide * 1.15, Math.abs(ear[0]) * 0.97, x)
    const lift = corner[1] + 0.004 + (ear[1] + 0.012 - corner[1] - 0.004) * s ** 1.7
    // it thins out right before the ear and up into the sideburn instead of ending in a straight line on the cheek
    const back = smoothstep(ear[2] - 0.019, ear[2] - 0.009, p[2]) * (1 - 0.85 * smoothstep(ear[1] - 0.008, ear[1] + 0.02, p[1]))
    const under = nose[1] - 0.004 - 0.45 * Math.max(0, x - 0.008)
    if (p[1] > corner[1] - 0.004 && x < wide * 1.45) out.moustache = off * smoothstep(-0.0008, 0.0016, under - p[1]) * (1 - smoothstep(wide * 1.12, wide * 1.4, x))
    const below = chin[1] - 0.004 - 0.25 * Math.max(0, chin[2] - p[2])
    const neck = smoothstep(0.004, -0.004, p[1] - below) * (p[2] < chin[2] - 0.012 ? 1 : 0)
    const face = off * smoothstep(-0.002, 0.004, lift - p[1]) * (1 - neck)
    const front = 1 - smoothstep(wide * 0.95, wide * 1.35, x)
    out.chin = (p[1] < corner[1] ? face : 0) * front
    out.cheeks = face * (1 - front) * (1 - out.moustache) * back
    out.neck = neck * smoothstep(-0.024, -0.008, p[1] - chin[1]) * smoothstep(ear[2] - 0.004, ear[2] + 0.004, p[2])
    return out
  }

  mask(weights: BeardPlace): RootMask {
    const place: BeardPlace = { moustache: 0, chin: 0, cheeks: 0, neck: 0 }
    return (_, p) => {
      this.beard(p, place)
      return Math.min(1, place.moustache * weights.moustache + place.chin * weights.chin + place.cheeks * weights.cheeks + place.neck * weights.neck)
    }
  }
}
