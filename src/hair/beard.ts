/** Grows beards, moustaches and stubble on a head at rest. Used for the catalogue and for photos. */
import type { Strands } from '@/avatar/types'
import { lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { Face, BeardPlace } from './face'
import type { BodyField } from './field'
import { hash, random, skullOf, type RootMask, type Scalp } from './scalp'
import { POINTS } from './strands'

export interface BeardShape {
  /** Density of each part, 0 to 1. */
  parts: BeardPlace
  /** Length of each part in metres. */
  lengths: BeardPlace
  count: number
  /** Bend of the hairs, 0 straight to 1 curly. */
  curl: number
  /** Strand radius in metres. */
  radius: number
  /** How far hairs stand off the skin compared with the usual, 0 to 1. */
  stand?: number
}

export function growBeard(scalp: Scalp, face: Face, rest: ArrayLike<number>, field: BodyField, shape: BeardShape, seed: number, where?: RootMask): Strands | null {
  const drawn = face.mask(shape.parts)
  const roots = scalp.sample(rest, shape.count, seed, where ? (q, p) => drawn(q, p) * where(q, p) : drawn)
  if (!roots.count) return null
  const rand = random(seed + 5)
  const { count } = roots
  const out: Strands = { count, points: POINTS, positions: new Float32Array(count * POINTS * 3), colors: new Uint8Array(count * POINTS * 3).fill(30), radii: new Float32Array(count), roots: roots.triangles }
  const place: BeardPlace = { moustache: 0, chin: 0, cheeks: 0, neck: 0 }
  // the same head at average size: parts are drawn there
  const here = skullOf(rest)
  const wide = here.radii[0]
  for (let s = 0; s < count; s++) {
    const spot: Vec3 = [0, 0, 0]
    const p: Vec3 = [0, 0, 0]
    const n: Vec3 = [0, 0, 0]
    const [a, b, c] = [roots.triangles[s * 3] * 3, roots.triangles[s * 3 + 1] * 3, roots.triangles[s * 3 + 2] * 3]
    for (let k = 0; k < 3; k++) {
      p[k] = roots.positions[s * 3 + k]
      n[k] = roots.normals[s * 3 + k]
      spot[k] = (scalp.average[a + k] + scalp.average[b + k] + scalp.average[c + k]) / 3
    }
    face.beard(spot, place)
    const sum = place.moustache + place.chin + place.cheeks + place.neck || 1
    let length = 0
    for (const k of ['moustache', 'chin', 'cheeks', 'neck'] as const) length += (place[k] / sum) * shape.lengths[k]
    // towards its edges a beard gets shorter before it gets thinner
    length *= (0.6 + 0.6 * rand()) * (where ? 0.4 + 0.6 * where(p, spot) : 1)
    const side = p[0] / wide
    // moustache hairs part under the nose and sweep to the corners; the rest falls and leans to the chin
    const m = place.moustache / sum
    const t: Vec3 = [m * Math.sign(side) * smoothstep(0.02, 0.22, Math.abs(side)) * 1.5 - (1 - m) * side * 0.25, -1, (1 - m) * 0.25]
    const d = t[0] * n[0] + t[1] * n[1] + t[2] * n[2]
    const stand = lerp(0.9, 0.42, smoothstep(0.002, 0.012, length)) * (shape.stand ?? 1)
    // only longer hairs hang, short ones keep to the skin below the jaw as well
    const sag = 0.5 * smoothstep(0.004, 0.012, length)
    // hairs of one lock lean the same way
    const cell = Math.floor(p[0] / 0.006) * 7919 + Math.floor(p[1] / 0.006) * 104729 + Math.floor(p[2] / 0.006) * 1299709
    const v: Vec3 = [0, 0, 0]
    for (let k = 0; k < 3; k++) v[k] = (t[k] - n[k] * d) + n[k] * stand + (hash(cell + k) - 0.5) * 0.5 + (rand() - 0.5) * 0.35
    const l = Math.hypot(v[0], v[1], v[2])
    for (let k = 0; k < 3; k++) v[k] /= l
    const step = length / (POINTS - 1)
    const phase = hash(cell + 9) * 6.28 + rand()
    const pos = out.positions
    for (let i = 0; i < POINTS; i++) {
      const o = (s * POINTS + i) * 3
      pos[o] = p[0]
      pos[o + 1] = p[1]
      pos[o + 2] = p[2]
      if (i) field.push(pos, o, Math.min(0.0012, 0.0002 + i * step * 0.3))
      const f = i / (POINTS - 1)
      const swing = shape.curl * 0.9
      p[0] = pos[o] + (v[0] + Math.sin(phase + f * 9) * swing * f) * step
      p[1] = pos[o + 1] + (v[1] - f * sag) * step
      p[2] = pos[o + 2] + (v[2] + Math.cos(phase + f * 8) * swing * f) * step
    }
    out.radii[s] = shape.radius * (0.75 + 0.5 * rand())
  }
  return out
}
