/**
 * Everyday pieces drawn directly on the body shape: tops and trousers cut from the smooth shell around the
 * body, skirts and knitted caps turned around it. They fill the gaps the other two sources leave.
 */
import { BONES, TWISTS } from '@/body/skeleton'
import { RenderSurface } from '@/body/surface'
import type { Sheet } from './cloth-mesh'
import { BONE, type Form, type FormPlan } from './form'
import type { Knobs } from './recipes'

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const ease = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t
/** Value of an adjustment between two ends, with its middle. */
const dial = (k: Knobs, name: string, low: number, middle: number, high: number) => {
  const x = clamp(k[name] ?? 0, -1, 1)
  return x < 0 ? mix(middle, low, -x) : mix(middle, high, x)
}

/** A place on the shell, in terms a pattern can use. */
interface Spot {
  x: number
  y: number
  z: number
  /** Share of arm and foot bones. */
  arm: number
  foot: number
  /** Direction around the limb or trunk, and distance from its axis. */
  turn: number
  radius: number
  leg: boolean
}

export interface Draft {
  /** Cuts, in order. A cut keeps the side where the value is positive, or names both sides. */
  cuts: { at: (s: Spot, form: Form) => number; inside: string | null; outside: string | null }[]
  /** Distance from the shell in metres. */
  room: (s: Spot, k: Knobs, form: Form) => number
}

const surfaces = new WeakMap<FormPlan, RenderSurface>()

/** The shell at rest, one step finer than the base mesh, with cylinder coordinates in metres as texture places. */
function shell(form: Form): { sheet: Sheet; spots: Spot[]; normals: Float32Array } {
  const { plan, base, rig } = form
  let surface = surfaces.get(plan)
  if (!surface) surfaces.set(plan, (surface = new RenderSurface(plan.shell, base.length / 3, plan.skin)))
  const points = surface.points(base)
  const { bones, weights } = surface.skin
  const joint = rig.joints
  const axis = (side: 'l' | 'r', y: number): [number, number] => {
    const chain = [joint[`thigh_${side}`], joint[`calf_${side}`], joint[`foot_${side}`]]
    const at = y > chain[1][1] ? 0 : 1
    const t = clamp((chain[at][1] - y) / (chain[at][1] - chain[at + 1][1]), -0.3, 1)
    return [mix(chain[at][0], chain[at + 1][0], t), mix(chain[at][2], chain[at + 1][2], t)]
  }
  const crotch = joint.thigh_l[1] - 0.075
  const n = surface.pointCount
  const spots: Spot[] = []
  for (let v = 0; v < n; v++) {
    const [x, y, z] = [points[v * 3], points[v * 3 + 1], points[v * 3 + 2]]
    let [arm, foot] = [0, 0]
    for (let k = 0; k < 4; k++) {
      const b = bones[v * 4 + k]
      if (ARM.has(b)) arm += weights[v * 4 + k]
      if (FOOT.has(b)) foot += weights[v * 4 + k]
    }
    const leg = y < crotch
    const [cx, cz] = leg ? axis(x > 0 ? 'l' : 'r', y) : [0, joint.spine_01[2] + 0.03]
    spots.push({ x, y, z, arm, foot, leg, turn: Math.atan2(x - cx, z - cz), radius: Math.hypot(x - cx, z - cz) })
  }
  const normals = new Float32Array(n * 3)
  const t = surface.pointTris
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3]
    const e = [0, 1, 2].map((k) => points[b + k] - points[a + k])
    const f = [0, 1, 2].map((k) => points[c + k] - points[a + k])
    const face = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) normals[v + k] += face[k]
  }
  for (let v = 0; v < n * 3; v += 3) {
    const l = Math.hypot(normals[v], normals[v + 1], normals[v + 2]) || 1
    for (let k = 0; k < 3; k++) normals[v + k] /= l
  }
  // around the trunk and each leg the texture closes at the back, so corners there are doubled
  const corner = new Map<string, number>()
  const from: number[] = []
  const uvs: number[] = []
  const indices = new Uint32Array(t.length)
  for (let i = 0; i < t.length; i += 3) {
    const s = [spots[t[i]], spots[t[i + 1]], spots[t[i + 2]]]
    const leg = s.filter((p) => p.leg).length > 1
    const [cx, cz] = leg ? axis(s[0].x + s[1].x + s[2].x > 0 ? 'l' : 'r', s[0].y) : [0, joint.spine_01[2] + 0.03]
    const turns = s.map((p) => Math.atan2(p.x - cx, p.z - cz))
    const wraps = Math.max(...turns) - Math.min(...turns) > Math.PI
    for (let k = 0; k < 3; k++) {
      const late = wraps && turns[k] < 0
      const key = `${t[i + k]} ${leg ? 1 : 0} ${late ? 1 : 0}`
      let id = corner.get(key)
      if (id === undefined) {
        corner.set(key, (id = from.length))
        from.push(t[i + k])
        uvs.push((turns[k] + (late ? 2 * Math.PI : 0)) * (leg ? 0.075 : 0.15), s[k].y)
      }
      indices[i + k] = id
    }
  }
  const take = (source: ArrayLike<number>) => Float32Array.from({ length: from.length * 3 }, (_, i) => source[from[Math.floor(i / 3)] * 3 + (i % 3)])
  return { sheet: { positions: take(points), uvs: Float32Array.from(uvs), indices, regions: from.map(() => 'main'), occlusion: new Float32Array(from.length) }, spots: from.map((v) => spots[v]), normals: take(normals) }
}

export const ARM: ReadonlySet<number> = new Set([...BONES, ...TWISTS.map(([name]) => name)].flatMap((name, b) => (/^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(name) ? [b] : [])))
const FOOT = new Set(Object.entries(BONE).filter(([name]) => /^(foot|ball)_/.test(name)).map(([, b]) => b))

/** Cuts a sheet along the zero line of a value. Corners on the line exist once per side, so the sides can differ in fabric. */
export function cutAlong(sheet: Sheet, values: ArrayLike<number>, inside: string | null, outside: string | null): Sheet & { blend: [number, number, number][] } {
  const blend: [number, number, number][] = []
  const regions: string[] = []
  const indices: number[] = []
  const n = sheet.regions.length
  const same = new Int32Array(n * 2).fill(-1)
  const made = new Map<number, number>()
  const corner = (side: number, a: number, b: number, t: number): number => {
    const key = (a < b ? a * n + b : b * n + a) * 2 + side
    let id = a === b ? same[a * 2 + side] : (made.get(key) ?? -1)
    if (id < 0) {
      id = blend.length
      if (a === b) same[a * 2 + side] = id
      else made.set(key, id)
      blend.push([a, b, t])
      const name = side ? inside : outside
      regions.push(name === '' || name === null ? sheet.regions[a] : name)
    }
    return id
  }
  for (let i = 0; i < sheet.indices.length; i += 3) {
    const t = [sheet.indices[i], sheet.indices[i + 1], sheet.indices[i + 2]]
    for (const side of [1, 0]) {
      if ((side ? inside : outside) === null) continue
      const on = (v: number) => (side ? values[v] >= 0 : values[v] < 0)
      const ring: number[] = []
      for (let k = 0; k < 3; k++) {
        const [a, b] = [t[k], t[(k + 1) % 3]]
        if (on(a)) ring.push(corner(side, a, a, 0))
        if (on(a) !== on(b)) ring.push(corner(side, a, b, values[a] / (values[a] - values[b])))
      }
      for (let k = 2; k < ring.length; k++) if (ring[0] !== ring[k - 1] && ring[k - 1] !== ring[k] && ring[0] !== ring[k]) indices.push(ring[0], ring[k - 1], ring[k])
    }
  }
  const lerp = (source: Float32Array, size: number) => {
    const out = new Float32Array(blend.length * size)
    blend.forEach(([a, b, t], i) => {
      for (let c = 0; c < size; c++) out[i * size + c] = mix(source[a * size + c], source[b * size + c], t)
    })
    return out
  }
  return { positions: lerp(sheet.positions, 3), uvs: lerp(sheet.uvs, 2), occlusion: lerp(sheet.occlusion, 1), indices: Uint32Array.from(indices), regions, blend }
}

const waistOf = (form: Form) => form.rig.joints.pelvis[1] + 0.075

/** Fuller where cloth stacks up above a cuff, with a few soft folds. */
const stack = (s: Spot, bottom: number, height: number) => {
  const t = clamp((s.y - bottom) / height)
  return t > 0 && t < 1 ? Math.sin(Math.PI * t) ** 2 * (0.6 + 0.4 * Math.sin(s.y * 190 + Math.sin(s.turn * 2 + (s.x > 0 ? 1 : 3)) * 2.2)) : 0
}

const trousers = (ankle: number, cuff: number): Draft['cuts'] => [
  { at: (s, f) => waistOf(f) - s.y - s.arm * 4, inside: '', outside: null },
  { at: (s, f) => s.y - f.rig.joints.foot_l[1] - ankle, inside: '', outside: null },
  { at: (s, f) => s.y - (waistOf(f) - 0.045), inside: 'band', outside: '' },
  ...(cuff ? [{ at: (s: Spot, f: Form) => f.rig.joints.foot_l[1] + ankle + cuff - s.y, inside: 'band', outside: '' }] : []),
]

/** Metres left to the wrist, measured along the forearm. Large on the trunk. */
const toWrist = (s: Spot, f: Form) => {
  const [a, b] = [f.rig.joints.lowerarm_l, f.rig.joints.hand_l]
  const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
  return ((b[0] - Math.abs(s.x)) * (b[0] - a[0]) + (b[1] - s.y) * (b[1] - a[1]) + (b[2] - s.z) * (b[2] - a[2])) / l
}
const onArm = (s: Spot) => s.arm > 0.45

/** A long-sleeved shape: hem below the pelvis joint, end of the sleeves before the wrist, top of the neck. */
const sleeved = (hem: number, wrist: number, neck: number): Draft['cuts'] => [
  { at: (s, f) => Math.max(s.y - f.rig.joints.pelvis[1] + hem, s.arm * 4 - 1), inside: '', outside: null },
  { at: (s, f) => (onArm(s) ? toWrist(s, f) - wrist : 1), inside: '', outside: null },
  { at: (s, f) => f.rig.joints.neck_01[1] + neck + 0.35 * (f.rig.joints.neck_01[2] - s.z) - s.y, inside: '', outside: null },
]
/** Ribbing at hem, cuffs and neck. */
const ribbed = (hem: number, wrist: number, neck: number, width: number): Draft['cuts'] => [
  { at: (s, f) => (s.arm > 0.25 ? -1 : f.rig.joints.pelvis[1] - hem + width - s.y), inside: 'band', outside: '' },
  { at: (s, f) => (onArm(s) ? wrist + width - toWrist(s, f) : -1), inside: 'band', outside: '' },
  { at: (s, f) => (onArm(s) ? -1 : s.y - f.rig.joints.neck_01[1] - neck - 0.35 * (f.rig.joints.neck_01[2] - s.z)), inside: 'band', outside: '' },
]
/** Half the width of an open front, as a value that is negative inside the opening. */
const opening = (s: Spot, f: Form, low: number, deep: number, wide: number) => {
  const { neck_01: neck, pelvis } = f.rig.joints
  if (onArm(s) || s.z < mix(pelvis[2] - 0.01, neck[2] + 0.005, ease(pelvis[1] + 0.05, neck[1] - 0.15, s.y))) return 1
  return Math.abs(s.x) - low - wide * ease(neck[1] - deep, neck[1] + 0.02, s.y)
}
/** Soft cross folds of a wide sleeve and of cloth gathered above ribbing. */
const slack = (s: Spot, f: Form, hem: number) => {
  if (onArm(s)) {
    const d = toWrist(s, f)
    return 0.5 + 0.5 * Math.sin(d * 105 + 1.6 * Math.sin(s.turn + 1) + (s.x > 0 ? 0.6 : 2)) * ease(0.5, 0.05, d)
  }
  return 0.5 + 0.5 * Math.sin(s.turn * 9 + 1.4 * Math.sin(s.turn * 3 + s.y * 9)) * ease(0.24, 0.02, s.y - f.rig.joints.pelvis[1] + hem)
}
/** Rises from the ribbing at hem and cuffs to the full room of the cloth. */
const bloused = (s: Spot, f: Form, hem: number, wrist: number, width: number) =>
  onArm(s) ? ease(width, width + 0.05, toWrist(s, f) - wrist) : ease(width, width + 0.05, s.y - f.rig.joints.pelvis[1] + hem)

export const DRAFTS: Record<string, Draft> = {
  rollneck: {
    cuts: [...sleeved(0.05, 0.004, 0.066), ...ribbed(0.05, 0.004, 0.012, 0.05)],
    room: (s, k, f) => {
      const neck = s.y - f.rig.joints.neck_01[1] - 0.35 * (f.rig.joints.neck_01[2] - s.z)
      const roll = onArm(s) ? 0 : ease(0.012, 0.024, neck)
      const loose = 0.0035 + 0.0065 * (1 + clamp(k.ease ?? 0, -1, 1)) * bloused(s, f, 0.05, 0.004, 0.05)
      return mix(loose, 0.0065 + 0.0035 * Math.sin(Math.PI * clamp((neck - 0.012) / 0.054)), roll) + 0.002 * slack(s, f, 0.05) * (1 - roll)
    },
  },
  cardigan: {
    cuts: [
      ...sleeved(0.07, -0.004, 0.012),
      { at: (s, f) => opening(s, f, 0.024, 0.27, 0.066), inside: '', outside: null },
      ...ribbed(0.07, -0.004, -0.014, 0.05),
      { at: (s, f) => 0.028 - opening(s, f, 0.024, 0.27, 0.066), inside: 'band', outside: '' },
    ],
    room: (s, k, f) => 0.008 + (0.008 * bloused(s, f, 0.07, -0.004, 0.05) + 0.003 * slack(s, f, 0.07)) * (1 + 0.7 * clamp(k.ease ?? 0, -1, 1)),
  },
  bomber: {
    cuts: [
      ...sleeved(0.02, -0.002, 0.034),
      { at: (s, f) => opening(s, f, 0.032, 0.2, 0.022), inside: '', outside: null },
      ...ribbed(0.02, -0.002, 0.0, 0.055),
      { at: (s, f) => 0.007 - opening(s, f, 0.032, 0.2, 0.022), inside: 'zip', outside: '' },
    ],
    room: (s, k, f) => 0.009 + (0.017 * bloused(s, f, 0.02, -0.002, 0.055) + 0.011 * slack(s, f, 0.02) * bloused(s, f, 0.02, -0.002, 0.055)) * (1 + 0.6 * clamp(k.ease ?? 0, -1, 1)),
  },
  tank: {
    cuts: [
      { at: (s, f) => s.y - (f.rig.joints.pelvis[1] - 0.01), inside: '', outside: null },
      // armholes: an oval around the shoulder joint, and a strap left standing beside the neck
      {
        at: (s, f) => {
          const [jx, jy] = f.rig.joints.upperarm_l
          const x = Math.abs(s.x)
          const side = jx - 0.042 - x + 0.42 * Math.max(0, jy - 0.1 - s.y)
          return Math.min(side, 0.35 - s.arm)
        },
        inside: '', outside: null,
      },
      {
        at: (s, f) => {
          const neck = f.rig.joints.neck_01
          const depth = s.z > neck[2] + 0.012 ? 0.125 : 0.05
          const down = (neck[1] + 0.005 - s.y) / depth
          // an oval below the collar bones; nothing remains above its middle beside the neck
          return down < 0 ? Math.abs(s.x) / 0.088 - 1 : Math.hypot(s.x / 0.088, down) - 1
        },
        inside: '', outside: null,
      },
    ],
    room: (s, k, f) => {
      const below = clamp((f.rig.joints.spine_03[1] - s.y) / 0.22)
      return 0.0035 + (0.004 + 0.009 * below) * (1 + clamp(k.ease ?? 0, -1, 1))
    },
  },
  joggers: {
    cuts: trousers(0.03, 0.06),
    room: (s, k, f) => {
      const j = f.rig.joints
      const bottom = j.foot_l[1] + 0.03
      if (s.y > waistOf(f) - 0.045 || s.y < bottom + 0.06) return 0.005
      const edge = Math.min(ease(0, 0.09, waistOf(f) - 0.045 - s.y), ease(0, 0.05, s.y - bottom - 0.06))
      const shape = 0.012 + 0.011 * ease(j.thigh_l[1], j.calf_l[1], s.y + 0.1) + 0.011 * stack(s, bottom + 0.05, 0.17) + 0.005 * stack(s, j.calf_l[1] - 0.09, 0.2)
      return 0.005 + edge * shape * (1.15 + 0.8 * clamp(k.ease ?? 0, -1, 1))
    },
  },
  'wide-trousers': {
    cuts: trousers(-0.02, 0),
    room: (s, k, f) => {
      const j = f.rig.joints
      const down = clamp((j.thigh_l[1] + 0.03 - s.y) / (j.thigh_l[1] - j.foot_l[1]))
      if (!s.leg) return 0.005 + 0.012 * ease(0.03, 0.14, waistOf(f) - s.y)
      const target = mix(0.095, dial(k, 'width', 0.095, 0.135, 0.175), down) * (1 + 0.035 * Math.sin(s.turn * 5 + (s.x > 0 ? 0 : 2)) * down)
      return Math.max(0.012, target * (1 + 0.12 * clamp(k.ease ?? 0, -1, 1)) - s.radius)
    },
  },
  socks: {
    cuts: [
      { at: (s, f) => Math.min(f.rig.joints.foot_l[1] + 0.15 - s.y, 0.5 - s.arm), inside: '', outside: null },
      { at: (s, f) => s.y - (f.rig.joints.foot_l[1] + 0.11), inside: 'band', outside: '' },
    ],
    room: (s, _k, f) => 0.0016 + 0.0016 * Math.min(1, Math.max(0, (s.y - f.rig.joints.foot_l[1] - 0.09) / 0.03)),
  },
}

/** Cuts a draft for one body at rest. */
export function draftSheet(name: string, form: Form, k: Knobs): Sheet {
  const draft = DRAFTS[name]
  if (!draft) throw new Error(`There is no draft called "${name}"`)
  const body = shell(form)
  let sheet: Sheet = body.sheet
  let { spots, normals } = body
  for (const cut of draft.cuts) {
    const next = cutAlong(sheet, spots.map((s) => cut.at(s, form)), cut.inside, cut.outside)
    const old = { spots, normals }
    spots = next.blend.map(([a, b, t]) => {
      const [p, q] = [old.spots[a], old.spots[b]]
      if (a === b) return p
      return { ...p, x: mix(p.x, q.x, t), y: mix(p.y, q.y, t), z: mix(p.z, q.z, t), arm: mix(p.arm, q.arm, t), foot: mix(p.foot, q.foot, t), radius: mix(p.radius, q.radius, t) }
    })
    normals = new Float32Array(next.blend.length * 3)
    next.blend.forEach(([a, b, t], i) => {
      for (let c = 0; c < 3; c++) normals[i * 3 + c] = mix(old.normals[a * 3 + c], old.normals[b * 3 + c], t)
    })
    sheet = next
  }
  spots.forEach((s, i) => {
    const room = draft.room(s, k, form)
    // wide legs widen away from their axis, not along the skin
    const n = s.leg && name !== 'socks' ? [Math.sin(s.turn), normals[i * 3 + 1] * 0.2, Math.cos(s.turn)] : [normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]]
    for (let c = 0; c < 3; c++) sheet.positions[i * 3 + c] += n[c] * room
  })
  return sheet
}

/** Greatest distance of the body from an upright axis, per height and direction, rounded like a taut band. */
function outline(form: Form, y: number, cx: number, cz: number, directions: number, band = 0.018, arms = false): Float32Array {
  const { rest, plan } = form
  const out = new Float32Array(directions)
  const points: [number, number][] = []
  for (let v = 0; v < plan.source.length; v++) {
    if (Math.abs(rest[v * 3 + 1] - y) > band) continue
    if (!arms && ARM.has(plan.bones[v * 4]) && plan.weights[v * 4] > 0.3) continue
    points.push([rest[v * 3] - cx, rest[v * 3 + 2] - cz])
  }
  // the support line of a convex shape: a band spans hollows instead of following them
  const support = Float32Array.from({ length: directions }, (_, i) => {
    const a = (i / directions) * 2 * Math.PI
    return points.reduce((m, [x, z]) => Math.max(m, x * Math.sin(a) + z * Math.cos(a)), 0)
  })
  for (let i = 0; i < directions; i++) {
    let r = Infinity
    for (let j = -directions / 4 + 1; j < directions / 4; j++) r = Math.min(r, support[(i + j + directions) % directions] / Math.cos((j / directions) * 2 * Math.PI))
    out[i] = r
  }
  return out
}

/** Builds a tube from rows of rings. */
function tube(rows: { ring: Float32Array; y: (turn: number) => number; region: string; v: number }[], cx: number, cz: number, around: number): Sheet {
  const n = rows[0].ring.length
  const positions: number[] = []
  const uvs: number[] = []
  const regions: string[] = []
  for (const row of rows)
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * 2 * Math.PI + Math.PI
      const r = row.ring[(i + n / 2) % n]
      positions.push(cx + Math.sin(a) * r, row.y(a), cz + Math.cos(a) * r)
      uvs.push((i / n) * around, row.v)
      regions.push(row.region)
    }
  const indices: number[] = []
  const w = n + 1
  for (let r = 0; r + 1 < rows.length; r++) {
    if (rows[r].region !== rows[r + 1].region) continue
    for (let i = 0; i < n; i++) indices.push(r * w + i, (r + 1) * w + i, r * w + i + 1, r * w + i + 1, (r + 1) * w + i, (r + 1) * w + i + 1)
  }
  return { positions: Float32Array.from(positions), uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices), regions, occlusion: new Float32Array(regions.length) }
}

/** A flared skirt with a waistband. The folds deepen towards the hem. */
export function skirtSheet(form: Form, k: Knobs): Sheet {
  const n = 160
  const { joints } = form.rig
  const [cx, cz] = [0, joints.pelvis[2] - 0.005]
  const top = waistOf(form) + 0.015
  const hip = joints.thigh_l[1] - 0.005
  const ground = joints.foot_l[1]
  const hem = mix(top, ground, dial(k, 'length', 0.42, 0.74, 0.985))
  const flare = dial(k, 'flare', 0.07, 0.26, 0.42)
  const folds = 11
  const rows: Parameters<typeof tube>[0] = []
  const height = 0.035
  for (let r = 0; r <= 4; r++) {
    const y = top - (height * r) / 4
    rows.push({ ring: outline(form, y, cx, cz, n).map((x) => x + 0.005), y: () => y, region: 'band', v: -y })
  }
  const start = top - height
  const count = Math.max(24, Math.round((start - hem) / 0.013))
  let around = 0
  // the body between waist and hips, taken over a tall band so that single points of the mesh leave no bumps
  const levels = 9
  const reach = start - hip + 0.06
  const bodies: Float32Array[] = []
  for (let l = 0; l < levels; l++) {
    const here = outline(form, start - (reach * l) / (levels - 1), cx, cz, n, 0.024)
    bodies.push(l ? here.map((x, i) => Math.max(x, bodies[l - 1][i])) : here)
  }
  const level = (l: number) => bodies[Math.min(levels - 1, Math.max(0, l))]
  for (let r = 0; r <= count; r++) {
    const y = mix(start, hem, r / count)
    const at = Math.min(levels - 1, ((start - y) / reach) * (levels - 1))
    const l = Math.floor(at)
    const t = at - l
    // a cubic blend of neighbouring levels, which rounds the corners between them
    const w = [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6]
    const widest = bodies[0].map((_, i) => w.reduce((sum, share, j) => sum + share * level(l + j - 1)[i], 0) + 0.002)
    const down = start - y
    const deep = ease(0.02, 0.35, down)
    const ring = widest.map((x, i) => {
      const a = (i / n) * 2 * Math.PI
      const fold = Math.sin(a * folds + 0.9 * Math.sin(a * 2 + 1) + 0.25 * Math.sin(down * 9)) + 0.35 * Math.sin(a * (folds * 2 - 3) + 2)
      return x + 0.006 + flare * down * (0.55 + 0.45 * deep) + fold * deep * (0.004 + flare * down * 0.13)
    })
    around = Math.max(around, 2 * Math.PI * (ring.reduce((s, x) => s + x, 0) / n))
    rows.push({ ring, y: () => y, region: 'main', v: down })
  }
  const sheet = tube(rows, cx, cz, around)
  shadeFolds(sheet, rows, n)
  return sheet
}

/** Valleys of the folds lie in shadow. */
function shadeFolds(sheet: Sheet, rows: { ring: Float32Array }[], n: number): void {
  rows.forEach(({ ring }, r) => {
    for (let i = 0; i <= n; i++) {
      const at = (i + n / 2) % n
      let near = 0
      for (let j = -9; j <= 9; j++) near += ring[(at + j + n) % n] / 19
      sheet.occlusion[r * (n + 1) + i] = clamp((near - ring[at]) * 32)
    }
  })
}

/** Height of the crown and depth of the head above the ears. */
function headSize(form: Form): { crown: number; front: number; back: number } {
  const { rest, plan } = form
  const from = form.rig.joints.head[1] + 0.1
  let [crown, front, back] = [-Infinity, -Infinity, Infinity]
  for (let v = 0; v < plan.source.length; v++) {
    const y = rest[v * 3 + 1]
    crown = Math.max(crown, y)
    if (y > from) {
      front = Math.max(front, rest[v * 3 + 2])
      back = Math.min(back, rest[v * 3 + 2])
    }
  }
  return { crown, front, back }
}

/** A cap with six panels, a button and a curved peak. */
export function capSheet(form: Form, k: Knobs): Sheet {
  const n = 144
  const head = form.rig.joints.head
  const { crown, front, back } = headSize(form)
  const cz = (front + back) / 2 - 0.002
  const low = head[1] + (crown - head[1]) * dial(k, 'height', 0.34, 0.41, 0.48)
  const wall = outline(form, low + 0.008, 0, cz, n, 0.012).map((x) => x + 0.0055)
  const top = crown + 0.011
  // sits a little lower at the back
  const y = (h: number, fade: number) => (a: number) => h + Math.cos(a) * 0.012 * fade
  const rows: Parameters<typeof tube>[0] = []
  const count = 40
  for (let r = 0; r <= count; r++) {
    const t = (r / count) * (Math.PI / 2)
    const rise = Math.sin(t)
    const h = mix(low, top, rise)
    const here = h < crown - 0.02 ? outline(form, h, 0, cz, n, 0.012) : null
    // the front panels stand upright before they turn over
    const ring = wall.map((x, i) => {
      const a = (i / n) * 2 * Math.PI
      const upright = 0.5 + 0.5 * Math.cos(a)
      const dome = Math.max(0, 1 - rise ** (2.5 + 1.1 * upright)) ** 0.5
      const seam = Math.abs(((i / n) * 6) % 1 - 0.5) * 2
      const groove = 0.0011 * ease(0.93, 1, seam) * Math.min(1, dome * 4)
      return Math.max(0.0006, x * dome, here ? here[i] + 0.004 : 0) - groove * (r < count ? 1 : 0)
    })
    rows.push({ ring, y: y(h, 1 - rise), region: 'main', v: t * 0.13 })
  }
  const cap = tube(rows, 0, cz, 2 * Math.PI * 0.095)
  // the peak leaves the crown below the front panels and curves down to both sides
  const positions = Array.from(cap.positions)
  const uvs = Array.from(cap.uvs)
  const regions = cap.regions
  const indices = Array.from(cap.indices)
  const across = 40
  const along = 12
  const long = 0.068
  const curve = dial(k, 'peak', 0.012, 0.024, 0.04)
  const ringAt = (a: number) => {
    const at = ((a / (2 * Math.PI)) * n + n) % n
    const i = Math.floor(at)
    return mix(wall[i % n], wall[(i + 1) % n], at - i)
  }
  for (const [side, lift] of [[1, 0.0016], [-1, -0.0016]]) {
    const first = regions.length
    for (let j = 0; j <= along; j++)
      for (let i = 0; i <= across; i++) {
        const s = (i / across) * 2 - 1
        const a = s * 1.02
        const r = ringAt(a) - 0.002
        const t = j / along
        const out = long * Math.sqrt(Math.max(0, 1 - Math.abs(s) ** 2.6)) * t
        const [x, z] = [Math.sin(a) * r, Math.cos(a) * r + out]
        // both sheets meet at the rim
        const edge = Math.min(1, (1 - t) * 6, (1 - Math.abs(s)) * 9)
        const h = low + 0.004 + Math.cos(a) * 0.012 - (curve * (x / 0.085) ** 2 + 0.12 * out) + lift * edge
        positions.push(x, h, cz + z)
        uvs.push(x, z + 0.3)
        regions.push(side > 0 ? 'peak' : 'under')
      }
    const w = across + 1
    for (let j = 0; j < along; j++)
      for (let i = 0; i < across; i++) {
        const [a, b, c, d] = [0, 1, w, w + 1].map((o) => first + j * w + i + o)
        if (side > 0) indices.push(a, c, b, b, c, d)
        else indices.push(a, b, c, b, d, c)
      }
  }
  // the covered button on top
  const first = regions.length
  const dots = 14
  for (let r = 0; r <= 4; r++)
    for (let i = 0; i <= dots; i++) {
      const [t, a] = [(r / 4) * (Math.PI / 2), (i / dots) * 2 * Math.PI]
      positions.push(Math.sin(a) * 0.0068 * Math.cos(t), top - 0.0015 + 0.0042 * Math.sin(t), cz + Math.cos(a) * 0.0068 * Math.cos(t))
      uvs.push(a * 0.006, t * 0.006)
      regions.push('main')
    }
  for (let r = 0; r < 4; r++)
    for (let i = 0; i < dots; i++) {
      const a = first + r * (dots + 1) + i
      indices.push(a, a + 1, a + dots + 1, a + 1, a + dots + 2, a + dots + 1)
    }
  const occlusion = new Float32Array(regions.length)
  regions.forEach((region, i) => {
    if (region === 'under') occlusion[i] = 0.35
  })
  return { positions: Float32Array.from(positions), uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices), regions, occlusion }
}

/** A knitted cap with a turned-up brim. */
export function beanieSheet(form: Form, k: Knobs): Sheet {
  const n = 128
  const head = form.rig.joints.head
  const { crown, front, back } = headSize(form)
  const cz = (front + back) / 2 - 0.004
  const tall = crown - head[1]
  const low = head[1] + tall * dial(k, 'height', 0.3, 0.4, 0.52)
  const slope = (y: number, fade: number) => (a: number) => y + Math.cos(a) * 0.017 * fade
  const ring = (y: number, extra: number) => outline(form, y, 0, cz, n, 0.012).map((x) => x + extra)
  const rows: Parameters<typeof tube>[0] = []
  const brim = 0.046
  const thick = 0.0045 + 0.002 * clamp(k.ease ?? 0, -1, 1)
  const wall = ring(low + brim * 0.35, 0)
  for (let r = 0; r <= 8; r++) {
    const t = r / 8
    rows.push({ ring: wall.map((x) => x + thick + 0.0045 + 0.003 * Math.sin(Math.PI * t)), y: slope(low + brim * t, 1), region: 'band', v: brim * t })
  }
  const top = crown + 0.03 + 0.028 * clamp(k.slouch ?? 0, -1, 1)
  let last = wall
  const count = 34
  for (let r = 0; r <= count; r++) {
    const t = r / count
    // close rows near the crown, where the cap turns over
    const y = mix(low + brim * 0.5, top, Math.sin((t * Math.PI) / 2))
    const here = y < crown - 0.03 ? ring(y, 0) : null
    const dome = Math.sqrt(Math.max(0, 1 - ((y - low - brim) / (top - low - brim)) ** 2))
    const next = wall.map((x, i) => Math.max(y < low + brim ? x : x * (dome * 0.97 + 0.001), here ? Math.min(here[i], last[i]) : 0))
    const gathers = ease(0.7, 1, t)
    last = next
    rows.push({ ring: next.map((x, i) => Math.max(0.0008, x + thick * Math.min(1, dome * 3) + gathers * 0.0025 * Math.sin((i / n) * 2 * Math.PI * 9) * Math.min(1, x * 30))), y: slope(y, 1 - t * 0.7), region: 'main', v: brim + (y - low) + t * t * 0.05 })
  }
  return tube(rows, 0, cz, 0.58)
}
