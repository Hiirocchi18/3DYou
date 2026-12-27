/**
 * Movement of loose cloth. A few hundred particles spread over the garment feel inertia, gravity and the
 * legs, and carry the detailed mesh along. Results are written in rest space, so that the usual skinning
 * still applies afterwards, and a body at rest shows exactly the fitted shape.
 */
import type { FittedGarment, GarmentPart } from '@/avatar/types'
import { BONE } from './form'
import { isCloth, type ClothMesh } from './cloth-mesh'
import { RECIPE } from './recipes'
import { SKIN_VERTS, SKIRT_VERTS, type BodyModel } from '@/body/BodyModel'
import { makeRig } from '@/body/skeleton'
import type { Vec3 } from '@/core/vec'

/** A limb or a stretch of the trunk: an axis with the distance of the skin around it, measured on this body. */
interface Limb {
  bone: number
  a: Vec3
  b: Vec3
  /** Two directions across the axis. Angles are measured from the first to the second. */
  side: Vec3
  front: Vec3
  /** ROWS heights by TURNS directions, in metres. */
  radius: Float32Array
  /** Rounded beyond its ends, as a knee is. The trunk just stops. */
  round: boolean
}

/** A limb in the current pose. */
interface Placed {
  a: Vec3
  b: Vec3
  side: Vec3
  front: Vec3
}

const ROWS = 10
const TURNS = 24
const STEP = 1 / 60
const SUBSTEPS = 3
/** More particles than this cost time without looking better. */
const MOST = 460
const LINKS = 4
/** The same for cloth of a photo, where leaving out the farther ones shows as creases in the finer mesh. */
const MANY = 12
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const fade = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

function limbs(model: BodyModel, base: ArrayLike<number>): Limb[] {
  const { joints } = makeRig(model.joints(base))
  const make = (bone: string, a: Vec3, b: Vec3, round: boolean, share: number): Limb => {
    const axis = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const l = Math.hypot(axis[0], axis[1], axis[2]) || 1
    const u = axis.map((x) => x / l)
    // the axis is never close to x, because the body stands
    const s = Math.hypot(1 - u[0] * u[0], u[0] * u[1], u[0] * u[2])
    const side: Vec3 = [(1 - u[0] * u[0]) / s, (-u[0] * u[1]) / s, (-u[0] * u[2]) / s]
    const front: Vec3 = [u[1] * side[2] - u[2] * side[1], u[2] * side[0] - u[0] * side[2], u[0] * side[1] - u[1] * side[0]]
    const radius = new Float32Array(ROWS * TURNS)
    for (let v = 0; v < SKIN_VERTS; v++) {
      let w = 0
      for (let k = 0; k < 4; k++) if (model.skinBones[v * 4 + k] === BONE[bone]) w += model.skinWeights[v * 4 + k]
      if (w < share) continue
      const p = [base[v * 3] - a[0], base[v * 3 + 1] - a[1], base[v * 3 + 2] - a[2]]
      const t = (p[0] * u[0] + p[1] * u[1] + p[2] * u[2]) / l
      if (t < -0.05 || t > 1.05) continue
      const [x, y] = [p[0] * side[0] + p[1] * side[1] + p[2] * side[2], p[0] * front[0] + p[1] * front[1] + p[2] * front[2]]
      const at = Math.round(clamp(t) * (ROWS - 1)) * TURNS + (Math.round((Math.atan2(y, x) / (2 * Math.PI) + 1) * TURNS) % TURNS)
      radius[at] = Math.max(radius[at], Math.hypot(x, y))
    }
    // directions without skin take the largest value beside them
    for (let round = 0; round < TURNS; round++) {
      const before = radius.slice()
      let empty = false
      for (let i = 0; i < radius.length; i++) {
        if (before[i]) continue
        const row = Math.floor(i / TURNS)
        const turn = i % TURNS
        radius[i] = Math.max(before[row * TURNS + ((turn + 1) % TURNS)], before[row * TURNS + ((turn + TURNS - 1) % TURNS)], row ? before[i - TURNS] : 0, row < ROWS - 1 ? before[i + TURNS] : 0)
        empty ||= !radius[i]
      }
      if (!empty) break
    }
    return { bone: BONE[bone], a, b, side, front, radius, round }
  }
  const { pelvis, spine_01, spine_03, thigh_l } = joints
  return [
    ...['l', 'r'].flatMap((s) => [make(`thigh_${s}`, joints[`thigh_${s}`], joints[`calf_${s}`], true, 0.35), make(`calf_${s}`, joints[`calf_${s}`], joints[`foot_${s}`], true, 0.5)]),
    make('pelvis', [0, thigh_l[1] - 0.02, pelvis[2]], [0, spine_01[1], spine_01[2]], false, 0.4),
    make('spine_02', [0, spine_01[1], spine_01[2]], [0, spine_03[1], spine_03[2]], false, 0.25),
  ]
}

/** One garment in motion. Tight clothes report `active` false and cost nothing. */
export class ClothSim {
  readonly active: boolean
  /** Parts that move, with the rest positions to draw. The arrays are reused every step. */
  readonly parts: { part: GarmentPart; positions: Float32Array }[] = []

  private readonly count: number = 0
  private readonly rest: Float32Array = new Float32Array(0)
  private readonly free: Float32Array = new Float32Array(0)
  private readonly bones: Uint16Array = new Uint16Array(0)
  private readonly weights: Float32Array = new Float32Array(0)
  private readonly x: Float32Array = new Float32Array(0)
  private readonly old: Float32Array = new Float32Array(0)
  private readonly target: Float32Array = new Float32Array(0)
  private readonly last: Float32Array = new Float32Array(0)
  private readonly blend: Float32Array = new Float32Array(0)
  private readonly shift: Float32Array = new Float32Array(0)
  private readonly pairs: Uint16Array = new Uint16Array(0)
  private readonly lengths: Float32Array = new Float32Array(0)
  private readonly soft: Float32Array = new Float32Array(0)
  /** The first so many pairs are threads between neighbours. */
  private readonly threads: number = 0
  /** How far each particle is from where plain skinning puts it, and sums of that with a count. */
  private readonly moved: Float32Array = new Float32Array(0)
  private readonly mean: Float32Array = new Float32Array(0)
  private readonly limbs: Limb[] = []
  private readonly keep: Float32Array = new Float32Array(0)
  /** Side of each limb a particle rests on, as a direction across the limb. */
  private readonly home: Float32Array = new Float32Array(0)
  private readonly links: { moving: Uint32Array; ids: Uint16Array; weights: Float32Array }[] = []
  private readonly pull: number = 4
  private readonly weight: number = 1
  /** How often the way of each particle is averaged with its neighbours: the folds of a photo are in its mesh already. */
  private readonly even: number = 0
  /** Particles that carry each vertex. */
  private readonly per: number = LINKS
  private readonly halfway = new Float32Array(56 * 16)
  private clock = 0
  private fresh = true

  constructor(garment: FittedGarment, body: { model: BodyModel; positions: Float32Array }) {
    const recipe = RECIPE.get(garment.id)
    const clothes = garment.parts.filter((p): p is GarmentPart & { mesh: ClothMesh } => isCloth(p.mesh))
    // skirts, dresses, coats and long tops of a photo tell by what they are bound to that they hang across both legs
    const hangs = recipe ? recipe.source.hang === 'skirt' : garment.slot !== 'shoes' && clothes.some(({ mesh }) => hangsFree(mesh))
    const open = garment.slot === 'outer'
    this.active = (hangs || open) && clothes.length > 0
    if (!this.active) return
    const { model, positions: base } = body
    const joints = makeRig(model.joints(base)).joints
    const from = hangs ? joints.pelvis[1] + 0.03 : joints.spine_03[1] - 0.02
    const reach = hangs ? 0.22 : 0.3

    const least = recipe ? 0.35 : 0.8
    this.per = recipe ? LINKS : MANY
    // how freely each vertex swings: more with distance from the skin and below the waist or chest
    const looseness = clothes.map(({ mesh }) => {
      const p = mesh.positions
      const out = new Float32Array(p.length / 3)
      for (let v = 0; v < out.length; v++) {
        const d = [0, 0, 0]
        for (let c = 0; c < 3; c++) {
          d[c] = p[v * 3 + c]
          for (let k = 0; k < 3; k++) d[c] -= mesh.bindWeights[v * 3 + k] * base[mesh.bindIds[v * 3 + k] * 3 + c]
        }
        let arm = 0
        for (let k = 0; k < 4; k++) if (ARM_BONES.has(mesh.bones[v * 4 + k])) arm += mesh.weights[v * 4 + k]
        const gap = hangs ? least + (1 - least) * fade(0.01, 0.07, Math.hypot(d[0], d[1], d[2])) : 0.75 * fade(0.012, 0.06, Math.hypot(d[0], d[1], d[2]))
        out[v] = fade(0, reach, from - p[v * 3 + 1]) * gap * (1 - fade(0.05, 0.4, arm))
      }
      return out
    })

    // particles: a sample of the vertices, no two closer than the spacing
    const seeds: { part: number; vertex: number }[] = []
    const grid = new Map<number, number[]>()
    let spacing = 0.03
    const cell = (x: number, y: number, z: number) => (Math.floor(x / spacing) + 200) * 160000 + (Math.floor(y / spacing) + 50) * 400 + Math.floor(z / spacing) + 200
    const near = (p: Float32Array, v: number, visit: (id: number, d: number) => void, rings = 1) => {
      for (let i = -rings; i <= rings; i++)
        for (let j = -rings; j <= rings; j++)
          for (let k = -rings; k <= rings; k++) {
            const list = grid.get(cell(p[v * 3] + i * spacing, p[v * 3 + 1] + j * spacing, p[v * 3 + 2] + k * spacing))
            if (list) for (const id of list) {
              const s = seeds[id]
              const q = clothes[s.part].mesh.positions
              visit(id, Math.hypot(p[v * 3] - q[s.vertex * 3], p[v * 3 + 1] - q[s.vertex * 3 + 1], p[v * 3 + 2] - q[s.vertex * 3 + 2]))
            }
          }
    }
    for (;;) {
      clothes.forEach(({ mesh }, part) => {
        for (let v = 0; v < looseness[part].length; v++) {
          // the lowest fixed row takes part too, as the edge everything hangs from
          if (looseness[part][v] <= 0 && !(mesh.positions[v * 3 + 1] < from + spacing * 1.5)) continue
          let clear = true
          near(mesh.positions, v, (_id, d) => (clear &&= d >= spacing))
          if (!clear) continue
          const at = cell(mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2])
          const list = grid.get(at)
          if (list) list.push(seeds.length)
          else grid.set(at, [seeds.length])
          seeds.push({ part, vertex: v })
        }
      })
      if (seeds.length <= MOST) break
      spacing *= Math.sqrt(seeds.length / MOST) * 1.04
      seeds.length = 0
      grid.clear()
    }
    const n = seeds.length
    this.count = n
    this.rest = new Float32Array(n * 3)
    this.free = new Float32Array(n)
    this.bones = new Uint16Array(n * 4)
    this.weights = new Float32Array(n * 4)
    seeds.forEach(({ part, vertex }, i) => {
      const { mesh } = clothes[part]
      for (let c = 0; c < 3; c++) this.rest[i * 3 + c] = mesh.positions[vertex * 3 + c]
      for (let k = 0; k < 4; k++) {
        this.bones[i * 4 + k] = mesh.bones[vertex * 4 + k]
        this.weights[i * 4 + k] = mesh.weights[vertex * 4 + k]
      }
      this.free[i] = looseness[part][vertex]
    })

    // each vertex follows the particles around it, and cloth that touches makes threads between particles
    const threads = new Set<number>()
    clothes.forEach(({ mesh }, part) => {
      const count = mesh.positions.length / 3
      const nearest = new Int32Array(count).fill(-1)
      const moving: number[] = []
      const ids: number[] = []
      const weights: number[] = []
      const reachOut = spacing * 1.9
      for (let v = 0; v < count; v++) {
        const found: [id: number, w: number][] = []
        let best = Infinity
        near(mesh.positions, v, (id, d) => {
          if (d < best) {
            best = d
            nearest[v] = id
          }
          if (d < reachOut) found.push([id, (1 - (d / reachOut) ** 2) ** 2])
        }, 2)
        if (looseness[part][v] <= 0 || !found.length) continue
        found.sort((p, q) => q[1] - p[1])
        const used = found.slice(0, this.per)
        const total = used.reduce((s, [, w]) => s + w, 0) || 1
        moving.push(v)
        for (let k = 0; k < this.per; k++) {
          ids.push(used[k]?.[0] ?? used[0][0])
          weights.push(used[k] ? used[k][1] / total : 0)
        }
      }
      for (let i = 0; i < mesh.indices.length; i++) {
        const [p, q] = [nearest[mesh.indices[i]], nearest[mesh.indices[i - (i % 3) + ((i + 1) % 3)]]]
        if (p >= 0 && q >= 0 && p !== q) threads.add(Math.min(p, q) * n + Math.max(p, q))
      }
      if (!moving.length) return
      this.parts.push({ part: clothes[part], positions: mesh.positions.slice() })
      this.links.push({ moving: Uint32Array.from(moving), ids: Uint16Array.from(ids), weights: Float32Array.from(weights) })
    })
    // the tube of a coat begins in front of its upper part, with no common corner: at the hips one holds on to the other
    if (!recipe)
      for (let i = 0; i < n; i++) {
        if (this.rest[i * 3 + 1] < joints.thigh_l[1] - 0.1) continue
        for (let j = i + 1; j < n; j++) if (this.rest[j * 3 + 1] >= joints.thigh_l[1] - 0.1 && this.distance(i, j) < spacing * 1.3) threads.add(i * n + j)
      }
    const around: number[][] = Array.from({ length: n }, () => [])
    for (const key of threads) {
      around[Math.floor(key / n)].push(key % n)
      around[key % n].push(Math.floor(key / n))
    }
    // threads over two steps keep the cloth from folding like paper
    const bends = new Set<number>()
    for (let i = 0; i < n; i++) for (const a of around[i]) for (const b of around[a]) if (b > i && !threads.has(i * n + b) && Math.abs(this.distance(i, b) - this.distance(i, a) - this.distance(a, b)) < spacing * 0.14) bends.add(i * n + b)
    const stiff = clothes[0].fabric.stiffness
    const all = [...threads, ...bends]
    this.pairs = Uint16Array.from(all.flatMap((key) => [Math.floor(key / n), key % n]))
    this.lengths = Float32Array.from(all, (key) => this.distance(Math.floor(key / n), key % n))
    this.soft = Float32Array.from(all, (_, i) => (i < threads.size ? 0.9 : 0.04 + 0.3 * stiff))
    this.pull = 1.6 + 7 * stiff + (open ? 5 : 0)
    this.weight = clothes[0].fabric.weight
    this.even = recipe ? 0 : 4

    this.x = this.rest.slice()
    this.old = this.rest.slice()
    this.target = this.rest.slice()
    this.last = this.rest.slice()
    this.blend = new Float32Array(n * 9)
    this.shift = new Float32Array(n * 3)
    this.moved = new Float32Array(n * 3)
    this.mean = new Float32Array(n * 4)
    this.threads = threads.size
    this.limbs = limbs(model, base)
    this.placed = this.limbs.map(({ a, b, side, front }) => ({ a: [...a], b: [...b], side: [...side], front: [...front] }))
    // cloth that lies closer to the skin at rest may stay there
    this.keep = new Float32Array(n * this.limbs.length)
    this.home = new Float32Array(n * this.limbs.length * 2)
    this.limbs.forEach((limb, j) => {
      for (let i = 0; i < n; i++) {
        const at = i * this.limbs.length + j
        this.keep[at] = Math.min(0.009, this.clearance(this.rest, i, limb, this.placed[j]) - 0.0005)
        this.home[at * 2] = this.hit.across
        this.home[at * 2 + 1] = this.hit.ahead
      }
    })
  }

  private distance(i: number, j: number): number {
    const r = this.rest
    return Math.hypot(r[i * 3] - r[j * 3], r[i * 3 + 1] - r[j * 3 + 1], r[i * 3 + 2] - r[j * 3 + 2])
  }

  private readonly placed: Placed[] = []
  /** 0 for a limb that stands as at rest, 1 for one that is bent. */
  private readonly bent = new Float32Array(8)
  private readonly hit = { nx: 0, ny: 0, nz: 0, across: 0, ahead: 0 }

  /** Distance of a particle from the skin of a limb. Leaves the direction in `hit`. */
  private clearance(x: Float32Array, i: number, limb: Limb, { a, b, side, front }: Placed): number {
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const px = x[i * 3] - a[0]
    const py = x[i * 3 + 1] - a[1]
    const pz = x[i * 3 + 2] - a[2]
    const along = (px * ux + py * uy + pz * uz) / (ux * ux + uy * uy + uz * uz || 1)
    const { hit } = this
    hit.across = hit.ahead = 0
    if (!limb.round && (along < 0 || along > 1)) return 1
    const t = clamp(along)
    const nx = px - ux * t
    const ny = py - uy * t
    const nz = pz - uz * t
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1e-6
    hit.across = (nx * side[0] + ny * side[1] + nz * side[2]) / l
    hit.ahead = (nx * front[0] + ny * front[1] + nz * front[2]) / l
    // far away needs no closer look
    if (l > 0.32) return 1
    const turn = (Math.atan2(hit.ahead, hit.across) / (2 * Math.PI) + 1) * TURNS
    const t0 = Math.floor(turn)
    const row = Math.min(ROWS - 2, Math.floor(t * (ROWS - 1)))
    const fr = t * (ROWS - 1) - row
    const ft = turn - t0
    const c0 = t0 % TURNS
    const c1 = (t0 + 1) % TURNS
    const r = limb.radius
    const near = r[row * TURNS + c0] * (1 - ft) + r[row * TURNS + c1] * ft
    const next = r[row * TURNS + TURNS + c0] * (1 - ft) + r[row * TURNS + TURNS + c1] * ft
    hit.nx = nx / l
    hit.ny = ny / l
    hit.nz = nz / l
    return l - (near * (1 - fr) + next * fr)
  }

  /** Shows cloth at rest in a held pose, for avatars that do not move. */
  settle(matrices: Float32Array): void {
    this.fresh = true
    this.step(0, matrices)
  }

  /** Forgets all movement, for example after a jump to another pose. */
  reset(): void {
    this.fresh = true
  }

  /** Advances by `dt` seconds. `matrices` are the 56 skin matrices of the new pose. */
  step(dt: number, matrices: Float32Array): void {
    if (!this.active || !this.count) return
    if (this.fresh || dt > 0.25 || !(dt >= 0)) {
      this.fresh = false
      this.clock = 0
      // the way from the resting body to the pose decides on which side of a raised thigh the cloth ends up
      for (let stage = 0; stage <= STAGES; stage++) {
        this.aim(between(matrices, stage / STAGES, this.halfway))
        if (!stage) {
          this.x.set(this.target)
          this.old.set(this.target)
        }
        this.last.set(this.target)
        for (let i = 0; i < 4; i++) this.advance(1, 0.8)
      }
      // a held pose shows cloth that has come to rest
      for (let i = 0; i < 20; i++) this.advance(1, 0.8)
      this.write()
      return
    }
    this.last.set(this.target)
    this.aim(matrices)
    this.clock = Math.min(this.clock + dt, STEP * 3)
    const steps = Math.floor(this.clock / STEP)
    this.clock -= steps * STEP
    for (let s = 1; s <= steps; s++) this.advance(s / steps, 0)
    if (steps) this.write()
  }

  /** Where plain skinning puts every particle. */
  private aim(m: Float32Array): void {
    const { rest, target, blend, bones, weights } = this
    for (let i = 0; i < this.count; i++) {
      const x = rest[i * 3]
      const y = rest[i * 3 + 1]
      const z = rest[i * 3 + 2]
      for (let r = 0; r < 3; r++) {
        let a = 0
        let b = 0
        let c = 0
        let d = 0
        for (let k = 0; k < 4; k++) {
          const w = weights[i * 4 + k]
          if (!w) continue
          const o = bones[i * 4 + k] * 16 + r
          a += w * m[o]
          b += w * m[o + 4]
          c += w * m[o + 8]
          d += w * m[o + 12]
        }
        blend[i * 9 + r * 3] = a
        blend[i * 9 + r * 3 + 1] = b
        blend[i * 9 + r * 3 + 2] = c
        target[i * 3 + r] = a * x + b * y + c * z + d
      }
    }
    for (let j = 0; j < this.limbs.length; j++) {
      const limb = this.limbs[j]
      const to = this.placed[j]
      const o = limb.bone * 16
      for (let r = 0; r < 3; r++) {
        const [mx, my, mz] = [m[o + r], m[o + 4 + r], m[o + 8 + r]]
        to.a[r] = mx * limb.a[0] + my * limb.a[1] + mz * limb.a[2] + m[o + 12 + r]
        to.b[r] = mx * limb.b[0] + my * limb.b[1] + mz * limb.b[2] + m[o + 12 + r]
        to.side[r] = mx * limb.side[0] + my * limb.side[1] + mz * limb.side[2]
        to.front[r] = mx * limb.front[0] + my * limb.front[1] + mz * limb.front[2]
      }
      // how far the limb has turned against the hips: the skin bulges there, and what is worn below the cloth with it
      let same = 0
      for (let c = 0; c < 12; c++) if (c % 4 < 3) same += m[o + c] * m[BONE.pelvis * 16 + c]
      this.bent[j] = this.even ? fade(0.05, 0.4, Math.acos(clamp((same - 1) / 2, -1, 1))) : 0
    }
  }

  /** One sixtieth of a second. `part` is the way from the last pose to the new one. */
  private advance(part: number, calm: number): void {
    const { x, old, free, target, last, pairs, lengths, soft, limbs, keep, home, blend, placed } = this
    const h = STEP / SUBSTEPS
    const n = this.count
    const hold = Math.exp(-(1.4 + 2.2 / Math.max(0.5, this.weight)) * h) * (1 - calm)
    const back = 1 - Math.exp(-this.pull * h)
    const fall = 9.81 * h * h
    for (let s = 0; s < SUBSTEPS; s++) {
      for (let i = 0; i < n; i++) {
        const f = free[i]
        const o = i * 3
        for (let c = 0; c < 3; c++) {
          const aim = last[o + c] + (target[o + c] - last[o + c]) * part
          if (f <= 0) {
            x[o + c] = old[o + c] = aim
            continue
          }
          const now = x[o + c]
          // at rest gravity is already part of the shape; only the change of direction acts
          const g = -(c === 1 ? 1 : 0) + blend[i * 9 + c * 3 + 1]
          let next = now + (now - old[o + c]) * hold + g * fall * f
          next += (aim - next) * (back + (1 - f) ** 3 * 0.25)
          old[o + c] = now
          x[o + c] = next
        }
      }
      for (let k = 0; k < lengths.length; k++) {
        const i = pairs[k * 2] * 3
        const j = pairs[k * 2 + 1] * 3
        const fi = free[pairs[k * 2]]
        const fj = free[pairs[k * 2 + 1]]
        const sum = fi + fj
        if (sum <= 0) continue
        const dx = x[j] - x[i]
        const dy = x[j + 1] - x[i + 1]
        const dz = x[j + 2] - x[i + 2]
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6
        // cloth resists stretching and gives way when pushed together
        const q = ((l - lengths[k]) / l / sum) * (l > lengths[k] ? soft[k] : soft[k] * 0.3)
        x[i] += dx * q * fi
        x[i + 1] += dy * q * fi
        x[i + 2] += dz * q * fi
        x[j] -= dx * q * fj
        x[j + 1] -= dy * q * fj
        x[j + 2] -= dz * q * fj
      }
      for (let j = 0; j < limbs.length; j++)
        for (let i = 0; i < n; i++) {
          if (free[i] <= 0) continue
          const own = keep[i * limbs.length + j]
          const gap = this.clearance(x, i, limbs[j], placed[j]) - (own + Math.max(0, OVER - own) * this.bent[j])
          if (gap >= 0) continue
          // cloth that a sudden move threw to the wrong side of a leg may return through it
          const at = (i * limbs.length + j) * 2
          if (home[at] * this.hit.across + home[at + 1] * this.hit.ahead < -0.35) continue
          x[i * 3] -= this.hit.nx * gap
          x[i * 3 + 1] -= this.hit.ny * gap
          x[i * 3 + 2] -= this.hit.nz * gap
          // cloth sticks a little to what pushes it
          for (let c = 0; c < 3; c++) old[i * 3 + c] += (x[i * 3 + c] - old[i * 3 + c]) * 0.15
        }
    }
  }

  /** Brings evened out cloth back out of the legs and the trunk. */
  private lift(): void {
    const { target, moved, mean, free, limbs, keep, home, placed } = this
    for (let i = 0; i < target.length; i++) mean[i] = target[i] + moved[i]
    for (let j = 0; j < limbs.length; j++)
      for (let i = 0; i < this.count; i++) {
        if (free[i] <= 0) continue
        const at = i * limbs.length + j
        const gap = this.clearance(mean, i, limbs[j], placed[j]) - (keep[at] + Math.max(0, OVER - keep[at]) * this.bent[j])
        if (gap >= 0 || home[at * 2] * this.hit.across + home[at * 2 + 1] * this.hit.ahead < -0.35) continue
        moved[i * 3] -= this.hit.nx * gap
        moved[i * 3 + 1] -= this.hit.ny * gap
        moved[i * 3 + 2] -= this.hit.nz * gap
        for (let c = 0; c < 3; c++) mean[i * 3 + c] = target[i * 3 + c] + moved[i * 3 + c]
      }
  }

  /** Turns movements back to rest space and hands them to the vertices. */
  private write(): void {
    const { x, target, blend, shift, free, moved, mean, pairs } = this
    for (let i = 0; i < moved.length; i++) moved[i] = x[i] - target[i]
    for (let i = 0; i < moved.length; i += 3)
      if (!(Math.hypot(moved[i], moved[i + 1], moved[i + 2]) < 5)) {
        this.fresh = true
        moved[i] = moved[i + 1] = moved[i + 2] = 0
      }
    for (let round = 0; round < this.even; round++) {
      for (let i = 0; i < this.count; i++) for (let c = 0; c < 4; c++) mean[i * 4 + c] = c < 3 ? moved[i * 3 + c] : 1
      for (let k = 0; k < this.threads; k++) {
        const i = pairs[k * 2]
        const j = pairs[k * 2 + 1]
        for (let c = 0; c < 3; c++) {
          mean[i * 4 + c] += moved[j * 3 + c]
          mean[j * 4 + c] += moved[i * 3 + c]
        }
        mean[i * 4 + 3]++
        mean[j * 4 + 3]++
      }
      for (let i = 0; i < this.count; i++) if (free[i] > 0) for (let c = 0; c < 3; c++) moved[i * 3 + c] = mean[i * 4 + c] / mean[i * 4 + 3]
      if (round % 2) this.lift()
    }
    for (let i = 0; i < this.count; i++) {
      const o = i * 3
      if (free[i] <= 0) {
        shift[o] = shift[o + 1] = shift[o + 2] = 0
        continue
      }
      const dx = moved[o]
      const dy = moved[o + 1]
      const dz = moved[o + 2]
      const b = i * 9
      const a00 = blend[b]
      const a01 = blend[b + 1]
      const a02 = blend[b + 2]
      const a10 = blend[b + 3]
      const a11 = blend[b + 4]
      const a12 = blend[b + 5]
      const a20 = blend[b + 6]
      const a21 = blend[b + 7]
      const a22 = blend[b + 8]
      const c0 = a11 * a22 - a12 * a21
      const c1 = a12 * a20 - a10 * a22
      const c2 = a10 * a21 - a11 * a20
      const det = a00 * c0 + a01 * c1 + a02 * c2
      if (Math.abs(det) < 0.02) {
        shift[o] = shift[o + 1] = shift[o + 2] = 0
        continue
      }
      shift[o] = (c0 * dx + (a02 * a21 - a01 * a22) * dy + (a01 * a12 - a02 * a11) * dz) / det
      shift[o + 1] = (c1 * dx + (a00 * a22 - a02 * a20) * dy + (a02 * a10 - a00 * a12) * dz) / det
      shift[o + 2] = (c2 * dx + (a01 * a20 - a00 * a21) * dy + (a00 * a11 - a01 * a10) * dz) / det
    }
    for (let p = 0; p < this.parts.length; p++) {
      const { part, positions } = this.parts[p]
      const from = part.mesh.positions
      const { moving, ids, weights } = this.links[p]
      const per = this.per
      for (let i = 0; i < moving.length; i++) {
        const v = moving[i] * 3
        let dx = 0
        let dy = 0
        let dz = 0
        for (let k = i * per; k < i * per + per; k++) {
          const w = weights[k]
          const s = ids[k] * 3
          dx += w * shift[s]
          dy += w * shift[s + 1]
          dz += w * shift[s + 2]
        }
        positions[v] = from[v] + dx
        positions[v + 1] = from[v + 1] + dy
        positions[v + 2] = from[v + 2] + dz
      }
    }
  }
}

/** Distance in metres that cloth of a photo keeps from the skin of a bent limb, so that tights stay below it. */
const OVER = 0.014

/** Steps in which cloth is led from the resting body to a pose. */
const STAGES = 12

/** The skin matrices a share of the way from the resting body, standing where the hips of the pose are, to a pose. */
function between(m: Float32Array, share: number, out: Float32Array): Float32Array {
  if (share >= 1) return m
  // the resting body is the one of which every part moves as the pelvis does
  for (let i = 0; i < out.length; i++) out[i] = m[i] * share + m[BONE.pelvis * 16 + (i % 16)] * (1 - share)
  return out
}

/** Whether a good part of a garment is bound to the surface that spans the legs. */
function hangsFree({ bindIds }: ClothMesh): boolean {
  let n = 0
  for (let i = 0; i < bindIds.length; i += 3) if (bindIds[i] >= SKIRT_VERTS[0] && bindIds[i] < SKIRT_VERTS[1]) n++
  return n * 3 > bindIds.length * 0.03
}

const ARM_BONES = new Set(Object.entries(BONE).filter(([name]) => /^(upperarm|lowerarm|hand)_/.test(name)).map(([, b]) => b))
