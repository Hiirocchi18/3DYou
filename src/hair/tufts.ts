/**
 * The files of the hair catalogue. A file holds a few thousand guides on the average head; every guide becomes a
 * tuft of strands when the style is worn. Styles that come from recipes need no file, see recipes.ts.
 */
import type { Strands } from '@/avatar/types'
import type { Pack, PackArray } from '@/core/pack'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { BodyField } from './field'
import { hash, random } from './scalp'
import { multiply, POINTS, shorten } from './strands'

export interface TuftInfo {
  /** Strands per guide, tuft radius at root and tip, uneven ends, unruliness, strand radius in metres. */
  each: number
  root: number
  tip: number
  ragged: number
  frizz: number
  thick: number
  /** Linear RGB at root and tip. */
  color: [root: Vec3, tip: Vec3]
}

/** Metres per step of the stored numbers: a range of 1.6 m around the origin of the file. */
const UNIT = 0.00005

/** Guides (POINTS xyz each) and their scalp triangles as small numbers. */
export function packTufts(guides: Float32Array, roots: Uint16Array<ArrayBuffer>, info: TuftInfo): { data: TuftInfo & { origin: Vec3 }; arrays: Record<string, PackArray> } {
  const count = roots.length / 3
  const origin: Vec3 = [0, 1.5, 0]
  // each number is stored as the change from the point before, one axis after the other: that gzips well
  const steps = new Int16Array(count * POINTS * 3)
  const last = [0, 0, 0]
  for (let g = 0; g < count; g++)
    for (let c = 0; c < 3; c++)
      for (let i = 0; i < POINTS; i++) {
        const v = Math.round((guides[(g * POINTS + i) * 3 + c] - origin[c]) / UNIT)
        steps[(c * count + g) * POINTS + i] = i ? v - last[c] : v
        last[c] = v
      }
  return { data: { ...info, origin }, arrays: { steps, roots } }
}

export function readTufts({ data, arrays }: Pack<TuftInfo & { origin: Vec3 }>): { guides: Float32Array; roots: Uint16Array } {
  const steps = arrays.steps as Int16Array
  const roots = arrays.roots as Uint16Array
  const count = roots.length / 3
  const guides = new Float32Array(count * POINTS * 3)
  for (let c = 0; c < 3; c++)
    for (let g = 0; g < count; g++) {
      let v = 0
      for (let i = 0; i < POINTS; i++) {
        v += steps[(c * count + g) * POINTS + i]
        guides[(g * POINTS + i) * 3 + c] = data.origin[c] + v * UNIT
      }
    }
  return { guides, roots }
}

/** Grows the strands around the guides and colours them. */
export function growTufts(guides: Float32Array, triangles: Uint16Array, info: TuftInfo, field: BodyField, seed = 11): Strands {
  const rand = random(seed)
  const { each } = info
  const positions = multiply(guides, POINTS, info, rand)
  const count = positions.length / (POINTS * 3)
  const roots = new Uint16Array(count * 3)
  const n: Vec3 = [0, 0, 0]
  for (let s = 0; s < count; s++) {
    const g = Math.floor(s / each)
    roots.set(triangles.subarray(g * 3, g * 3 + 3), s * 3)
    const a = s * POINTS * 3
    // children start beside their guide, where the scalp may be higher or lower
    const d = field.at(positions[a], positions[a + 1], positions[a + 2])
    if (Math.abs(d) > 0.0006) {
      field.away(positions[a], positions[a + 1], positions[a + 2], n)
      for (let c = 0; c < 3; c++) positions[a + c] -= n[c] * (d + 0.0004)
    }
    if (s % each && rand() < info.ragged * 0.4) shorten(positions, POINTS, 0.6 + 0.35 * rand(), a)
  }
  const strands: Strands = { count, points: POINTS, positions, colors: new Uint8Array(count * POINTS * 3), radii: new Float32Array(count), roots }
  paintStrands(strands, info.color, info.thick, each, rand)
  return strands
}

/** Colour from root to tip with the differences between tufts and single hairs that real hair has. */
export function paintStrands(strands: Strands, [root, tip]: [Vec3, Vec3], thick: number, each: number, rand: () => number): void {
  for (let s = 0; s < strands.count; s++) {
    strands.radii[s] = thick * (0.8 + 0.4 * rand())
    const tone = (0.72 + 0.4 * hash(Math.floor(s / each) * 3 + 1)) * (0.75 + 0.5 * rand())
    const warm = (rand() - 0.5) * 0.12
    for (let i = 0; i < POINTS; i++) {
      const t = smoothstep(0.05, 1, i / (POINTS - 1))
      for (let c = 0; c < 3; c++) strands.colors[(s * POINTS + i) * 3 + c] = Math.round(255 * clamp((root[c] + (tip[c] - root[c]) * t) * tone * (1 + warm * (1 - c)), 0.002, 1))
    }
  }
}
