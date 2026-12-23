/**
 * Grows the hairstyles of the catalogue on any head. A recipe says how long the hair is, which way it is combed and
 * how it curls; the strands follow the scalp, fall over ears and shoulders and stay outside the body. Because they
 * grow on the head that wears them, nothing has to be downloaded or refitted.
 */
import type { Strands } from '@/avatar/types'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { bundle, type Rope } from './bundle'
import type { BodyField } from './field'
import { hash, random, skullOf, type RootMask, type Scalp } from './scalp'
import { POINTS, resample, strandLength } from './strands'
import { growTufts, paintStrands } from './tufts'

/** Lengths in metres. Places: crown, forehead, sides, back of the head, nape. */
export interface Recipe {
  crown: number
  front: number
  side: number
  back: number
  nape: number
  /** Cuts everything at a height above (+) or below (-) the chin: at the face and at the back. */
  cut?: [front: number, back: number]
  /** Place of the parting across the head, -1 to 1. Null combs away from the crown. */
  part: number | null
  /** Hair above the forehead goes back (-1) or falls onto the face (1). */
  sweep: number
  /** Combs the top to one side, -1 to 1. */
  lean?: number
  /** Height of the hair above the scalp, and how far roots stand up, 0 to 1. */
  body: number
  stand: number
  /** Radius of curls in metres, length of one turn, and size of the locks that curl together. */
  curl?: { radius: number; pitch: number; lock: number; from?: number; gather?: number }
  /** Tuft radius at root and tip, uneven ends and unruliness. */
  tuft: [root: number, tip: number]
  ragged: number
  frizz: number
  guides: number
  each: number
  /** Strand radius in metres. */
  thick: number
  /** Sides cut shorter towards the ears, 0 to 1. */
  fade?: number
  recede?: number
  rope?: Rope
  /** Linear RGB at root and tip. */
  color: [root: Vec3, tip: Vec3]
}

/** A head to grow hair on. */
export interface Bed {
  scalp: Scalp
  rest: ArrayLike<number>
  field: BodyField
}

const mixTo = (d: Vec3, t: Vec3, k: number) => {
  let l = 0
  for (let c = 0; c < 3; c++) {
    d[c] += (t[c] - d[c]) * k
    l += d[c] * d[c]
  }
  l = Math.sqrt(l) || 1
  for (let c = 0; c < 3; c++) d[c] /= l
}

export function growStyle({ scalp, rest, field }: Bed, recipe: Recipe, seed = 7): Strands {
  const rand = random(seed)
  const skull = skullOf(rest)
  const mask: RootMask = scalp.hairMask({ recede: recipe.recede ?? 0 })
  const roots = scalp.sample(rest, recipe.guides, seed, mask)
  const chin = scalp.model.faceLandmarks(rest)[152 * 3 + 1]
  const guides = new Float32Array(roots.count * POINTS * 3)
  const locks = new Float64Array(roots.count)
  const path = new Float32Array(400 * 3)
  const p: Vec3 = [0, 0, 0]
  const d: Vec3 = [0, 0, 0]
  const n: Vec3 = [0, 0, 0]
  const goal: Vec3 = [0, 0, 0]
  const q: Vec3 = [0, 0, 0]
  const place = (from: Vec3) => {
    for (let c = 0; c < 3; c++) q[c] = (from[c] - skull.center[c]) / skull.radii[c]
    return Math.hypot(q[0], q[1], q[2])
  }
  for (let g = 0; g < roots.count; g++) {
    for (let c = 0; c < 3; c++) {
      p[c] = roots.positions[g * 3 + c]
      n[c] = roots.normals[g * 3 + c]
    }
    const l = place(p)
    const [x, y, z] = [q[0] / l, q[1] / l, q[2] / l]
    const wide = Math.abs(x)
    // shares of the five places
    const top = smoothstep(0.55, 0.85, y)
    const face = smoothstep(0.35, 0.75, z) * smoothstep(0.1, 0.45, y) * (1 - 0.5 * top) * (recipe.fade === undefined ? 1 : 1 - 0.8 * smoothstep(0.35, 0.7, wide))
    const temple = smoothstep(0.5, 0.75, wide) * smoothstep(-0.1, 0.25, z)
    const low = smoothstep(-0.1, -0.5, y)
    const behind = smoothstep(0.1, 0.65, -z)
    let length = lerp(lerp(recipe.side, recipe.back, behind), recipe.nape, low)
    length = lerp(lerp(length, recipe.crown, top), recipe.front, face)
    const faded = (recipe.fade ?? 0) * smoothstep(0.45, -0.15, y)
    // short cuts are shorter at the temples, so that nothing hangs in front of the ears
    if (recipe.fade !== undefined) length = lerp(length, Math.min(length, recipe.nape * 1.3), temple * smoothstep(0.75, 0.35, y))
    length *= (1 - 0.92 * faded) * (0.9 + 0.2 * rand())
    length = Math.max(0.003, length)
    const side = recipe.part === null ? Math.sign(x) || 1 : x > recipe.part * 0.8 * smoothstep(-0.75, 0.6, z) + (rand() - 0.5) * 0.02 ? 1 : -1
    const lean = recipe.lean ?? 0
    const lock = recipe.curl ? Math.floor((p[0] + 9) / recipe.curl.lock) * 7919 + Math.floor((p[1] + 9) / recipe.curl.lock) * 104729 + Math.floor((p[2] + 9) / recipe.curl.lock) * 1299709 + side : g
    locks[g] = lock
    const spread = hash(lock + 9) - 0.5
    const forward = z > 0.05 + 0.5 * spread ? 1 : -1
    const height = recipe.body * (0.35 + 0.65 * smoothstep(-0.4, 0.5, y)) * (0.75 + 0.5 * rand())
    const cut = recipe.cut ? chin + lerp(recipe.cut[0], recipe.cut[1], smoothstep(0.45, -0.35, z)) + (rand() - 0.5) * 0.016 * (1 + 4 * recipe.ragged) : -Infinity

    /** The way hair is combed at a point close to the head. */
    const comb = () => {
      const m = place(p)
      const [a, b, c] = [q[0] / m, q[1] / m, q[2] / m]
      const up = smoothstep(0.2, 0.9, b)
      const brow = smoothstep(0.25, 0.85, c) * smoothstep(0, 0.35, b)
      if (recipe.part === null) {
        // away from the crown, which sits a little behind the top
        goal[0] = a * 1.1 + lean * up
        goal[1] = -0.55 + 0.35 * up
        goal[2] = c + 0.3 + recipe.sweep * (0.5 + brow) * (0.45 + up)
      } else {
        // the parting ends at the crown; behind it hair falls straight
        const parted = smoothstep(-0.75, -0.35, c)
        goal[0] = lerp(a * 0.6, side * (0.35 + 0.9 * up), parted) + lean * up
        goal[1] = -0.75 + 0.3 * up
        goal[2] = -0.2 * (1 - up) + recipe.sweep * (0.35 * up + 1.3 * brow)
      }
      // below the ears hair hangs
      const hang = smoothstep(0.05, -0.5, b) * (recipe.sweep < -1 ? 0.45 : 1)
      goal[0] *= 1 - hang
      goal[1] = lerp(goal[1], -1, hang)
      goal[2] *= 1 - 0.75 * hang
      const k = goal[0] * n[0] + goal[1] * n[1] + goal[2] * n[2]
      let s = 0
      for (let i = 0; i < 3; i++) {
        goal[i] -= n[i] * k
        s += goal[i] * goal[i]
      }
      s = Math.sqrt(s) || 1
      for (let i = 0; i < 3; i++) goal[i] /= s
    }

    comb()
    for (let c = 0; c < 3; c++) d[c] = goal[c] * (1 - recipe.stand) + n[c] * (0.2 + recipe.stand) + (hash(lock + c * 11) - 0.5) * 0.25 * recipe.frizz * 100
    mixTo(d, d, 0)
    let count = 0
    let along = 0
    const step = clamp(length / 40, 0.0006, 0.005)
    for (; count < 400; count++) {
      path.set(p, count * 3)
      if (along >= length || (along > 0.03 && p[1] < cut)) break
      const clear = field.at(p[0], p[1], p[2])
      field.away(p[0], p[1], p[2], n)
      comb()
      const m = place(p)
      const near = 1 - smoothstep(height + 0.004, height + 0.05, clear)
      const onHead = smoothstep(-0.75, -0.05, q[1] / m) * near
      // gravity takes over where the head does not carry the hair any more
      const fall = (1 - onHead) * (1 - recipe.stand * 0.92)
      for (let c = 0; c < 3; c++) goal[c] = goal[c] * onHead * (1 - recipe.stand * 0.85) + (c === 1 ? -1 : 0) * fall + n[c] * recipe.stand * 0.9
      // Hair divides at the shoulders: it falls in front of them or down the back, not over the arms.
      const below = smoothstep(chin + 0.05, chin - 0.07, p[1])
      if (below > 0) {
        const outside = smoothstep(0.06, 0.12, Math.abs(p[0]) + 0.02 * spread)
        const passing = below * smoothstep(chin - 0.16, chin - 0.08, p[1])
        goal[0] -= Math.sign(p[0]) * outside * below * 0.5
        goal[2] += forward * smoothstep(0.03, 0.08, Math.abs(p[0])) * passing * (forward > 0 ? 0.7 : 0.4)
      }
      const rise = clamp((height * smoothstep(0, 0.03, along) - clear) / 0.012, -0.35, 1) * (1 - recipe.stand)
      if (onHead > 0.05) for (let c = 0; c < 3; c++) goal[c] += n[c] * rise * 0.7 * onHead
      mixTo(d, goal, clamp(step / (0.012 + 0.02 * recipe.stand), 0, 0.6))
      for (let c = 0; c < 3; c++) p[c] += d[c] * step
      along += step
      path.set(p, count * 3 + 3)
      const least = Math.min(0.0025 + 0.4 * height, along * 0.5)
      if (field.at(p[0], p[1], p[2]) < least) {
        field.push(path, count * 3 + 3, least)
        for (let c = 0; c < 3; c++) p[c] = path[count * 3 + 3 + c]
      }
    }
    resample(path, Math.max(2, Math.min(400, count + 1)), POINTS, guides, g * POINTS * 3)
  }
  if (recipe.curl) {
    gather(guides, locks, recipe.curl.gather ?? 0.5)
    for (let g = 0; g < roots.count; g++) coil(guides, g, recipe.curl, locks[g], field)
  }
  const { each, thick, color, tuft, ragged, frizz } = recipe
  if (!recipe.rope) return growTufts(guides, roots.triangles, { each, thick, color, ragged, frizz, root: tuft[0], tip: tuft[1] }, field, seed + 4)
  const strands = bundle(guides, roots.triangles, recipe.rope, field, rand)
  paintStrands(strands, color, thick, each, rand)
  return strands
}

/** Draws the guides of each lock together towards their tips, which gives curls and waves their separate strands. */
function gather(guides: Float32Array, locks: Float64Array, amount: number): void {
  const wide = POINTS * 3
  const groups = new Map<number, number[]>()
  locks.forEach((id, g) => {
    const group = groups.get(id)
    if (group) group.push(g)
    else groups.set(id, [g])
  })
  const middle = new Float32Array(wide)
  for (const group of groups.values()) {
    if (group.length < 2) continue
    middle.fill(0)
    for (const g of group) for (let i = 0; i < wide; i++) middle[i] += guides[g * wide + i] / group.length
    for (const g of group)
      for (let i = 1; i < POINTS; i++) {
        const k = amount * smoothstep(0, 0.8, i / (POINTS - 1))
        for (let c = 0; c < 3; c++) guides[g * wide + i * 3 + c] = lerp(guides[g * wide + i * 3 + c], middle[i * 3 + c], k)
      }
  }
}

/** Winds a guide into a helix around its own path. Neighbours in one lock wind together. */
function coil(guides: Float32Array, g: number, curl: NonNullable<Recipe['curl']>, lock: number, field: BodyField): void {
  const a = g * POINTS * 3
  const path = guides.slice(a, a + POINTS * 3)
  const length = strandLength(guides, POINTS, g)
  // a turn needs about six points
  const turns = Math.min((POINTS - 1) / 5.5, length / (curl.pitch * (0.8 + 0.4 * hash(lock + 5))))
  const radius = Math.min(curl.radius * (0.7 + 0.6 * hash(lock + 3)), length * 0.16)
  const calm = smoothstep(0.05, 0.1, curl.pitch)
  const phase = hash(lock) * 6.28
  const turn = hash(lock + 1) < 0.5 ? -1 : 1
  const n: Vec3 = [0, 0, 0]
  for (let i = 1; i < POINTS; i++) {
    const t = i / (POINTS - 1)
    const o = i * 3
    const b = Math.min(POINTS - 1, i + 1) * 3
    let [tx, ty, tz] = [path[b] - path[o - 3], path[b + 1] - path[o - 2], path[b + 2] - path[o - 1]]
    const l = Math.hypot(tx, ty, tz) || 1
    tx /= l
    ty /= l
    tz /= l
    field.away(path[o], path[o + 1], path[o + 2], n)
    // where a strand stands on the skin, any direction across it will do
    if (Math.abs(n[0] * tx + n[1] * ty + n[2] * tz) > 0.9) {
      n[0] = tz
      n[1] = tx
      n[2] = ty
    }
    const k = n[0] * tx + n[1] * ty + n[2] * tz
    let [ux, uy, uz] = [n[0] - tx * k, n[1] - ty * k, n[2] - tz * k]
    const m = Math.hypot(ux, uy, uz) || 1
    ux /= m
    uy /= m
    uz /= m
    const [vx, vy, vz] = [ty * uz - tz * uy, tz * ux - tx * uz, tx * uy - ty * ux]
    const w = radius * smoothstep(0.35, 0.9, turns) * smoothstep(curl.from ?? 0, (curl.from ?? 0) + 0.25, t)
    const angle = phase + turn * t * turns * 6.283
    // long waves swing sideways more than they wind
    const [c, s] = [Math.cos(angle) * w * lerp(1, 0.45, calm), Math.sin(angle) * w]
    for (const [axis, u, v] of [[0, ux, vx], [1, uy, vy], [2, uz, vz]] as const) guides[a + o + axis] = path[o + axis] + u * c + v * s
    field.push(guides, a + o, 0.002)
  }
}

/** Many short hairs on the scalp, for clipped heads. */
export function growStubble({ scalp, rest, field }: Bed, length: number, count: number, thick: number, color: Vec3, seed = 3): Strands {
  const rand = random(seed)
  const roots = scalp.sample(rest, count, seed, scalp.hairMask({}))
  const out: Strands = { count: roots.count, points: POINTS, positions: new Float32Array(roots.count * POINTS * 3), colors: new Uint8Array(roots.count * POINTS * 3), radii: new Float32Array(roots.count), roots: roots.triangles }
  for (let s = 0; s < roots.count; s++) {
    const [nx, ny, nz] = [roots.normals[s * 3], roots.normals[s * 3 + 1], roots.normals[s * 3 + 2]]
    const own = length * (0.75 + 0.5 * rand())
    const lay = [nx + (rand() - 0.5) * 0.5, ny * 0.7 - 0.45 * (1 - Math.max(0, ny)) + (rand() - 0.5) * 0.4, nz + 0.25 + (rand() - 0.5) * 0.4]
    const l = Math.hypot(lay[0], lay[1], lay[2]) || 1
    const tone = 0.6 + 0.8 * rand()
    out.radii[s] = thick * (0.8 + 0.4 * rand())
    for (let i = 0; i < POINTS; i++) {
      const o = (s * POINTS + i) * 3
      const t = (i / (POINTS - 1)) * own
      for (let c = 0; c < 3; c++) {
        out.positions[o + c] = roots.positions[s * 3 + c] + (lay[c] / l) * t
        out.colors[o + c] = Math.round(255 * clamp(color[c] * tone, 0.002, 1))
      }
      if (i > 3) field.push(out.positions, o, Math.min(0.0006, t * 0.3))
    }
  }
  return out
}

