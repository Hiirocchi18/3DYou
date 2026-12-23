/**
 * Styles from Humanoit's hair studio (MIT, https://github.com/azakhary/humanoit). Its designer writes locks for a
 * generic egg-shaped head; here they are laid onto the average head of this app and settled on its shoulders.
 */
import { authorHair } from '@vendor/humanoit/hair/hair-studio/author.js'
import { contactField } from '@vendor/humanoit/hair/hair-studio/contact.js'
import { designHair, finishDesign } from '@vendor/humanoit/hair/hair-studio/design/fit.js'
import { settle } from '@vendor/humanoit/hair/hair-studio/settle.js'
import { triangulate } from '@/core/mesh'
import { clamp, smoothstep } from '@/core/linalg'
import type { Bed } from '@/hair/grow'
import { POINTS } from '@/hair/strands'

export interface DesignSpec {
  family: 'bob' | 'straight' | 'layers' | 'waves' | 'curls' | 'crop' | 'ponytail' | 'bun' | 'braid'
  seed?: number
  part?: number
  fringe?: 'open' | 'curtain' | 'wispy' | 'blunt'
  tuck?: 'none' | 'left' | 'right' | 'both'
  ends?: [number, number]
  backEnd?: number
  lift?: number
  wave?: number
  period?: number
  spread?: number
  turnIn?: number
  tipFullness?: number
  frizz?: number
  curl?: { preset?: 'blowout' | 'hollywood' | 'beach' | 'ringlets' | 'coils'; radius?: number; pitch?: number; start?: number; variation?: number }
}

export interface LockGroom {
  curlGuides?: unknown
}

/** The designer's head in metres: middle and half axes. */
const ORIGIN = [0, 1.61, 0.01]
const EGG = [0.084, 0.111, 0.105]
const LOCKS = 480

/** Distance from the middle of the skull to the skin for every direction, in the designer's scale. */
class SkinRadius {
  private readonly table: Float32Array
  constructor(
    { field, scalp }: Bed,
    scale: number,
    private readonly w = 144,
    private readonly h = 80,
  ) {
    this.table = new Float32Array(w * h)
    const { center: [cx, cy, cz], radii } = scalp.skull
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const lat = ((j + 0.5) / h - 0.5) * Math.PI
        const lon = ((i + 0.5) / w - 0.5) * 2 * Math.PI
        const [x, y, z] = [Math.sin(lon) * Math.cos(lat), Math.sin(lat), Math.cos(lon) * Math.cos(lat)]
        // walk in from outside until the skin is reached
        let r = 0.135
        // below the jaw the neck and the shoulders are in the way, which `settle` takes care of
        if (y < -0.62 || field.at(cx + x * r, cy + y * r, cz + z * r) < 0.0004) {
          this.table[j * w + i] = 1 / Math.hypot(x / EGG[0], y / EGG[1], z / EGG[2])
          continue
        }
        for (let k = 0; k < 60; k++) {
          const d = field.at(cx + x * r, cy + y * r, cz + z * r)
          if (d < 0.0004) break
          r -= Math.min(d, 0.004)
        }
        // hair lies on the head, not on the ears
        this.table[j * w + i] = Math.min(r, 1.04 / Math.hypot(x / radii[0], y / radii[1], z / radii[2])) / scale
      }
  }

  at(x: number, y: number, z: number): number {
    const { w, h, table } = this
    const u = w * (0.5 + Math.atan2(x, z) / (2 * Math.PI)) - 0.5
    const v = clamp(h * (0.5 + Math.asin(clamp(y, -1, 1)) / Math.PI) - 0.5, 0, h - 1.001)
    const i = Math.floor(u)
    const j = Math.floor(v)
    const get = (a: number, b: number) => table[b * w + ((a % w) + w) % w]
    const s = u - i
    return (get(i, j) * (1 - s) + get(i + 1, j) * s) * (1 - (v - j)) + (get(i, j + 1) * (1 - s) + get(i + 1, j + 1) * s) * (v - j)
  }
}

/** Keeps the height of each point above the skin, fully close to the head and less and less away from it. */
function layOn(paths: Float32Array, skin: SkinRadius): void {
  for (let i = 0; i < paths.length; i += 3) {
    const [x, y, z] = [paths[i] - ORIGIN[0], paths[i + 1] - ORIGIN[1], paths[i + 2] - ORIGIN[2]]
    const r = Math.hypot(x, y, z) || 1e-6
    const d = [x / r, y / r, z / r]
    const egg = 1 / Math.hypot(d[0] / EGG[0], d[1] / EGG[1], d[2] / EGG[2])
    const radius = skin.at(d[0], d[1], d[2])
    const near = (1 - smoothstep(0.03, 0.11, r - egg)) * smoothstep(-0.8, -0.43, d[1])
    const point = (i / 3) % POINTS
    let goal = r + (radius - egg) * near
    if (!point) goal = radius
    else if (d[1] > -0.5) goal = Math.max(goal, radius + 0.0015 * Math.min(1, point / 2))
    for (let c = 0; c < 3; c++) paths[i + c] = ORIGIN[c] + d[c] * goal
  }
}

/** Guides (POINTS xyz each) in metres on the average body, about `wanted` of them. */
export function humanoitGuides(spec: DesignSpec, bed: Bed, wanted: number): Float32Array {
  const { center, radii } = bed.scalp.skull
  const scale = (radii[0] / EGG[0] + radii[1] / EGG[1] + radii[2] / EGG[2]) / 3
  const { data, groom } = authorHair(designHair(spec).recipe)
  finishDesign(groom, spec)
  const skin = new SkinRadius(bed, scale)
  layOn(data.fibers, skin)
  layOn(data.src, skin)
  const body = Float32Array.from(bed.rest, (v, i) => (v - center[i % 3]) / scale + ORIGIN[i % 3])
  settle({ out: data.src, holds: new Float32Array(LOCKS).fill(0.2) }, { out: data.fibers, ids: data.links }, contactField([{ positions: body, index: triangulate(bed.scalp.model.quads) }]), null, groom.curlGuides)
  const row = POINTS * 3
  const total = data.fibers.length / row
  const count = Math.min(wanted, total)
  const out = new Float32Array(count * row)
  for (let g = 0; g < count; g++) {
    const from = Math.floor(((g + 0.5) * total) / count) * row
    for (let k = 0; k < row; k++) out[g * row + k] = (data.fibers[from + k] - ORIGIN[k % 3]) * scale + center[k % 3]
  }
  return out
}
