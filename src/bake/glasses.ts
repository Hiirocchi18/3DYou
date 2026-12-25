/**
 * Turns traced glasses into something to wear: a rounded frame with arms over the ears, lenses, and two pictures. One
 * holds the colours that frame and lenses have by themselves, the other what the photo shows on them, reflections included.
 */
import type { ScanGarment } from '@/avatar/types'
import { BONE } from '@/body/skeleton'
import { floatImage, linearToSrgb, luminance, plane, pullPush, rgba, type FloatImage } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { frontNormal, onFront, TIP, type Arm, type Glasses, type Shown, type Sight } from '@/fit/glasses'
import { MOST_SEEN } from './lit'

const MM = 0.001
/** Thickness of the front and radius of its edges, for plastic and for wire. */
const THICK = [3.4 * MM, 1.7 * MM]
const ROUND = [1.15 * MM, 0.85 * MM]
/** Thickness of the arms. */
const SLIM = [2.7 * MM, 1.5 * MM]
/** Corners of the meshes are this far apart. */
const FRAME_CELL = 0.7 * MM
const LENS_CELL = 1.6 * MM
/** Lenses reach into the rim, and are a part of a ball with this radius. */
const TUCK = 0.7 * MM
const BALL = 0.16
/** Corners around an arm. */
const AROUND = 14
/** Width of the pictures. */
const WIDE = 1024
/** How much of what is behind them clear and dark lenses hide. */
const CLEAR = 0.05
const DARK = 0.97

export interface GlassesBake {
  glasses: Glasses
  /** Base vertices at rest: the bridge of the nose, and the head beside the top of the left and the right ear. */
  rest: ArrayLike<number>
  bridge: number
  ears: { l: number[]; r: number[] }
  sight: Sight
  towards: Vec3
  shown: (x: number, y: number, out: Shown) => void
  color: (x: number, y: number, out: number[]) => void
  /** Light of the photo on a surface that faces a direction in the space of the resting head. */
  lamp: (normal: Vec3, out: number[]) => void
  dark: boolean
}

interface Mesh {
  positions: number[]
  normals: number[]
  /** Pixels of the pictures. */
  at: number[]
  /** How far along an arm a corner lies: 0 at the hinge, 1 at the ear and beyond. */
  along: number[]
  side: number[]
  indices: number[]
}

/**
 * Cuts the part of a grid where a field is positive into triangles whose corners lie exactly on its edge. Returns the
 * corners as positions in cells, whether they lie on the edge, and the triangles.
 */
export function cutOut(field: (x: number, y: number) => number, w: number, h: number): { at: number[]; edge: boolean[]; indices: number[] } {
  const values = new Float32Array((w + 1) * (h + 1))
  for (let j = 0; j <= h; j++) for (let i = 0; i <= w; i++) values[j * (w + 1) + i] = field(i, j)
  const at: number[] = []
  const edge: boolean[] = []
  const indices: number[] = []
  const known = new Map<number, number>()
  const corner = (key: number, x: number, y: number, onEdge: boolean) => {
    let v = known.get(key)
    if (v === undefined) {
      v = edge.length
      known.set(key, v)
      at.push(x, y)
      edge.push(onEdge)
    }
    return v
  }
  const around = [[0, 0], [1, 0], [1, 1], [0, 1]]
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const ring: number[] = []
      for (let k = 0; k < 4; k++) {
        const [ax, ay] = [i + around[k][0], j + around[k][1]]
        const [bx, by] = [i + around[(k + 1) % 4][0], j + around[(k + 1) % 4][1]]
        const [a, b] = [values[ay * (w + 1) + ax], values[by * (w + 1) + bx]]
        if (a > 0) ring.push(corner((ay * (w + 1) + ax) * 3, ax, ay, false))
        if (a > 0 !== b > 0) {
          const t = clamp(a / (a - b), 0.02, 0.98)
          const flat = ay === by
          ring.push(corner((Math.min(ay, by) * (w + 1) + Math.min(ax, bx)) * 3 + (flat ? 1 : 2), ax + (bx - ax) * t, ay + (by - ay) * t, true))
        }
      }
      for (let k = 1; k + 1 < ring.length; k++) indices.push(ring[0], ring[k], ring[k + 1])
    }
  return { at, edge, indices }
}

const unit = ([x, y, z]: Vec3): Vec3 => {
  const l = Math.hypot(x, y, z) || 1
  return [x / l, y / l, z / l]
}
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** The sides of an arm that runs `ahead`: away from the head, and what is its upper side as long as it runs to the ear. */
function across(ahead: Vec3, side: number): { out: Vec3; up: Vec3 } {
  const out = unit([side - ahead[0] * ahead[0] * side, -ahead[1] * ahead[0] * side, -ahead[2] * ahead[0] * side])
  const up = cross(out, ahead)
  return { out, up: [up[0] * side, up[1] * side, up[2] * side] }
}

/** The surface of the rounded front: how far it stands out where the edge is `d` away, and its direction. */
function rounded(glasses: Glasses, u: number, v: number, thin: boolean): { out: number; normal: Vec3 } {
  const [thick, round] = [THICK[+thin] / 2, Math.min(ROUND[+thin], Math.max(0.4 * MM, glasses.rim * 0.5))]
  const d = Math.max(0, glasses.frame(u, v))
  const e = 1 - Math.min(1, d / round)
  const h = 0.35 * MM
  const [gu, gv] = [glasses.frame(u + h, v) - glasses.frame(u - h, v), glasses.frame(u, v + h) - glasses.frame(u, v - h)]
  const g = Math.hypot(gu, gv) || 1
  const up = Math.sqrt(1 - e * e)
  const { roll, bend, tilt } = glasses.front
  // towards the edge in the plane of the sheet
  const [a, b] = [-(gu / g) * (e / round), -(gv / g) * (e / round)]
  const [c, s] = [Math.cos(roll), Math.sin(roll)]
  const U: Vec3 = [c, s, -u / bend]
  const V: Vec3 = [-s, c, tilt]
  const N = frontNormal(glasses.front, u)
  const k = up / thick
  return { out: thick * up, normal: unit([0, 1, 2].map((i) => U[i] * a + V[i] * b + N[i] * k) as Vec3) }
}

export function bakeGlasses(input: GlassesBake): ScanGarment {
  const { glasses, rest, bridge, ears, dark } = input
  const { half, low, high, thin, front, arms } = glasses
  const margin = 1.2 * MM
  // the pictures: the front above, both arms below it
  const scale = WIDE / (2 * (half + margin))
  const [left, top] = [-half - margin, high + margin]
  const frontRows = Math.ceil((high - low + 2 * margin) * scale)
  const lengths = [arms.l, arms.r].map(({ path }) => path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - path[i][0], p[1] - path[i][1], p[2] - path[i][2]), 0))
  const armScale = Math.min(scale, WIDE / (Math.max(...lengths) + 3 * MM))
  const armRows = Math.ceil((Math.max(...arms.l.tall, ...arms.r.tall) + 2 * margin) * armScale)
  const tallest = Math.ceil((frontRows + 2 * armRows) / 4) * 4
  const column = (u: number) => (u - left) * scale
  const row = (v: number) => (top - v) * scale

  const mesh: Mesh = { positions: [], normals: [], at: [], along: [], side: [], indices: [] }
  const add = (p: Vec3, n: Vec3, x: number, y: number, along = 0, side = 0) => {
    mesh.positions.push(...p)
    mesh.normals.push(...n)
    mesh.at.push(x, y)
    mesh.along.push(along)
    mesh.side.push(side)
    return mesh.along.length - 1
  }

  // the frame: its outside and its inside meet in the rounded edge
  const [w, h] = [Math.ceil((2 * (half + margin)) / FRAME_CELL), Math.ceil((high - low + 2 * margin) / FRAME_CELL)]
  const uv = (cut: number[], i: number, cell: number, u0 = left, v0 = top): [number, number] => [u0 + cut[i * 2] * cell, v0 - cut[i * 2 + 1] * cell]
  const frame = cutOut((x, y) => glasses.frame(left + x * FRAME_CELL, top - y * FRAME_CELL), w, h)
  const outside: number[] = []
  const inside: number[] = []
  for (let i = 0; i < frame.edge.length; i++) {
    const [u, v] = uv(frame.at, i, FRAME_CELL)
    const { out, normal } = rounded(glasses, u, v, thin)
    if (frame.edge[i]) {
      outside.push(add(onFront(front, u, v), unit(normal), column(u), row(v)))
      inside.push(outside[i])
      continue
    }
    const N = frontNormal(front, u)
    const flat = N[0] * normal[0] + N[1] * normal[1] + N[2] * normal[2]
    outside.push(add(onFront(front, u, v, out), normal, column(u), row(v)))
    inside.push(add(onFront(front, u, v, -out), unit([0, 1, 2].map((c) => normal[c] - 2 * flat * N[c]) as Vec3), column(u), row(v)))
  }
  // rows run down, so the corners of a cell go clockwise for someone who looks at the face
  for (let k = 0; k < frame.indices.length; k += 3) {
    const [a, b, c] = [frame.indices[k], frame.indices[k + 1], frame.indices[k + 2]]
    mesh.indices.push(outside[a], outside[c], outside[b], inside[a], inside[b], inside[c])
  }

  const strips = (['l', 'r'] as const).map((side, i) => ({ arm: arms[side], side: side === 'l' ? 1 : -1, middle: frontRows + armRows * (i + 0.5) }))
  for (const { arm, side, middle } of strips) sweep(arm, side, SLIM[+thin], armScale, middle, add, mesh.indices)

  // lenses are thin, and lie in the middle of the rim
  const from = mesh.indices.length
  const [cu, cv] = glasses.middle
  const around = (glasses.size[0] / 2) * (glasses.size[1] / 2)
  for (const side of [1, -1]) {
    const [u0, v0] = [side * cu - glasses.size[0] / 2 - 3 * MM, cv + glasses.size[1] / 2 + 3 * MM]
    const cut = cutOut((x, y) => glasses.lens(u0 + x * LENS_CELL, v0 - y * LENS_CELL) + TUCK, Math.ceil((glasses.size[0] + 6 * MM) / LENS_CELL), Math.ceil((glasses.size[1] + 6 * MM) / LENS_CELL))
    const first = mesh.along.length
    for (let i = 0; i < cut.edge.length; i++) {
      const [u, v] = uv(cut.at, i, LENS_CELL, u0, v0)
      const [du, dv] = [u - side * cu, v - cv]
      const N = frontNormal(front, u)
      add(onFront(front, u, v, clamp((around - du * du - dv * dv) / (2 * BALL), -0.5 * THICK[+thin], 0.4 * THICK[+thin])), unit([N[0] + du / BALL, N[1] + dv / BALL, N[2]]), column(u), row(v))
    }
    for (let k = 0; k < cut.indices.length; k += 3) mesh.indices.push(first + cut.indices[k], first + cut.indices[k + 2], first + cut.indices[k + 1])
  }

  const { maps, tone } = paint(input, { scale, left, top, frontRows, tallest, strips, armScale })
  const n = mesh.along.length
  const bindIds = new Uint16Array(n * 3)
  const bindWeights = new Float32Array(n * 3)
  const offsets = new Float32Array(n * 3)
  const uvs = new Float32Array(n * 2)
  const bones = new Uint16Array(n * 4)
  const weights = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) {
    // the front rides on the nose, and the arms follow the ears
    const [above, , below] = mesh.side[i] < 0 ? ears.r : ears.l
    const t = mesh.along[i]
    const ids = [bridge, above, below]
    const share = [Math.max(0, 1 - t), 1 - Math.abs(1 - t), Math.max(0, t - 1)]
    bindIds.set(ids, i * 3)
    bindWeights.set(share, i * 3)
    for (let c = 0; c < 3; c++) offsets[i * 3 + c] = mesh.positions[i * 3 + c] - ids.reduce((sum, id, k) => sum + share[k] * rest[id * 3 + c], 0)
    uvs.set([mesh.at[i * 2] / WIDE, 1 - mesh.at[i * 2 + 1] / tallest], i * 2)
    bones[i * 4] = BONE.head
    weights[i * 4] = 1
  }
  return {
    id: 'photo:glasses', label: dark ? 'Sunglasses' : 'Glasses', slot: 'glasses', layer: 50,
    bindIds, bindWeights, offsets, uvs, indices: Uint32Array.from(mesh.indices), bones, weights, maps, roughness: thin ? 0.3 : 0.2,
    glass: { from, normals: Float32Array.from(mesh.normals), opacity: dark ? DARK : CLEAR, metal: thin && isMetal(tone) },
  }
}

/** Wire in the grey or the gold of metal; other colours are lacquer. */
function isMetal(tone: Vec3): boolean {
  const [r, g, b] = tone
  const level = luminance(r, g, b)
  return level > 0.05 && b < g * 1.15 && g <= r * 1.1 && r < b * 5
}

/** An arm: rounded, a little higher than thick, with closed ends. */
function sweep(arm: Arm, side: number, thick: number, scale: number, middle: number, add: (p: Vec3, n: Vec3, x: number, y: number, along?: number, side?: number) => number, indices: number[]): void {
  const { path, tall } = arm
  const count = path.length
  // up to the ear the arm hangs between hinge and ear, and behind it on the ear alone
  const ear = count - 1 - TIP
  const rings: number[][] = []
  let length = 0
  for (let n = -1; n <= count + 2; n++) {
    const i = clamp(n, 0, count - 1)
    const p = path[i]
    if (n > 0 && n < count) length += Math.hypot(p[0] - path[n - 1][0], p[1] - path[n - 1][1], p[2] - path[n - 1][2])
    const [a, b] = [path[Math.max(0, i - 1)], path[Math.min(count - 1, i + 1)]]
    const ahead = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]])
    const { out, up } = across(ahead, side)
    // both ends close in a soft curve
    const past = n >= count ? n - count + 1 : 0
    const size = n < 0 ? 0 : [1, 0.86, 0.55, 0][past]
    const further = [0, 0.35, 0.75, 0.9][past] * Math.min(tall[i], 5 * MM) * 0.5
    const t = i < ear ? i / ear : 1 + (i - ear) / TIP
    const ring: number[] = []
    for (let k = 0; k < AROUND; k++) {
      const angle = (k / AROUND) * 2 * Math.PI
      const [c, s] = [Math.cos(angle), Math.sin(angle)]
      const soft = (v: number) => Math.sign(v) * Math.abs(v) ** 0.55
      const [x, q] = [(soft(c) * thick * size) / 2, (soft(s) * tall[i] * size) / 2]
      const place = [0, 1, 2].map((j) => p[j] + out[j] * x + up[j] * q + ahead[j] * further) as Vec3
      const flat = [Math.sign(c) * Math.abs(c) ** 1.45 / thick, Math.sign(s) * Math.abs(s) ** 1.45 / tall[i]]
      const end = n < 0 ? -1 : past ? [0, 0.4, 1, 4][past] : 0
      const m = Math.hypot(flat[0], flat[1]) || 1
      ring.push(add(place, unit([0, 1, 2].map((j) => (out[j] * flat[0] + up[j] * flat[1]) / m + ahead[j] * end) as Vec3), (length + further + MM) * scale, middle - q * scale, t, side))
    }
    rings.push(ring)
  }
  for (let n = 0; n + 1 < rings.length; n++)
    for (let k = 0; k < AROUND; k++) {
      const [a, b, c, d] = [rings[n][k], rings[n][(k + 1) % AROUND], rings[n + 1][(k + 1) % AROUND], rings[n + 1][k]]
      // `out`, `up` and `ahead` make a right-handed system on one side and a left-handed one on the other
      if (side < 0) indices.push(a, b, c, a, c, d)
      else indices.push(a, c, b, a, d, c)
    }
}

interface Layout {
  scale: number
  left: number
  top: number
  frontRows: number
  tallest: number
  strips: { arm: Arm; side: number; middle: number }[]
  armScale: number
}

/** What the photo shows on frame and lenses, and the colours they have in white light. */
function paint(input: GlassesBake, { scale, left, top, frontRows, tallest, strips, armScale }: Layout): { maps: ScanGarment['maps']; tone: Vec3 } {
  const { glasses, dark, sight, towards } = input
  const { front, thin } = glasses
  const seen = floatImage(WIDE, tallest, 3)
  const weight = plane(WIDE, tallest)
  /** 1 on the frame, 2 on lenses, 0 beside both. */
  const what = new Uint8Array(WIDE * tallest)
  const at = { x: 0, y: 0 }
  const there = { glasses: 0, hair: 0 }
  const rgb = [0, 0, 0]
  const lit = [0, 0, 0]
  /** Colour of a place against a white surface, with the certainty of it. */
  const read = (point: Vec3, normal: Vec3, least: number): number => {
    const facing = normal[0] * towards[0] + normal[1] * towards[1] + normal[2] * towards[2]
    if (facing < 0.12) return 0
    const shown = sight(point, at)
    if (shown <= 0) return 0
    input.shown(at.x, at.y, there)
    let w = shown * smoothstep(least, least + 0.3, there.glasses) * (1 - smoothstep(0.2, 0.5, there.hair)) * smoothstep(0.12, 0.35, facing)
    if (w <= 0) return 0
    input.color(at.x, at.y, rgb)
    // a thin rim lies a pixel beside its place now and then, and then the photo shows skin there
    if (!dark) w *= smoothstep(-2.5, 0, glasses.like(rgb))
    input.lamp(normal, lit)
    for (let c = 0; c < 3; c++) rgb[c] = Math.max(0, rgb[c]) / lit[c]
    return w
  }
  const put = (k: number, w: number) => {
    for (let c = 0; c < 3; c++) seen.data[k * 3 + c] += rgb[c] * w
    weight.data[k] += w
  }

  const h = 0.4 * MM
  for (let y = 0; y < frontRows; y++)
    for (let x = 0; x < WIDE; x++) {
      let [u, v] = [left + (x + 0.5) / scale, top - (y + 0.5) / scale]
      const k = y * WIDE + x
      const [frame, lens] = [glasses.frame(u, v), glasses.lens(u, v)]
      if (Math.max(frame, lens) < -MM) continue
      what[k] = lens > 0 ? 2 : 1
      if (lens > 0 && !dark) continue
      if (lens <= 0 && frame < 0.6 * MM && lens < -0.6 * MM) {
        // pixels at the outline mix with whatever is around
        const [gu, gv] = [glasses.frame(u + h, v) - glasses.frame(u - h, v), glasses.frame(u, v + h) - glasses.frame(u, v - h)]
        const g = Math.hypot(gu, gv) || 1
        u += (gu / g) * (0.6 * MM - frame)
        v += (gv / g) * (0.6 * MM - frame)
      }
      const surface = lens > 0 ? { out: 0, normal: unit([0, 1, 2].map((c) => frontNormal(front, u)[c] + (c === 0 ? (u - Math.sign(u) * glasses.middle[0]) / BALL : c === 1 ? (v - glasses.middle[1]) / BALL : 0)) as Vec3) } : rounded(glasses, u, v, thin)
      const least = dark ? 0.35 : 0.08
      const w = read(onFront(front, u, v, surface.out), surface.normal, least)
      if (w > 0) put(k, w)
      if (w > 0.3) continue
      // the other half knows more about this place, though not what is mirrored here
      const mirrored: Vec3 = lens > 0 ? unit([-surface.normal[0], surface.normal[1], surface.normal[2]]) : rounded(glasses, -u, v, thin).normal
      const other = read(onFront(front, -u, v, surface.out), mirrored, least)
      if (other > 0) put(k, other * 0.04)
    }
  for (const [i, { arm, side, middle }] of strips.entries()) {
    const { path, tall } = arm
    let from = 0
    for (let n = 0; n + 1 < path.length; n++) {
      const [a, b] = [path[n], path[n + 1]]
      const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
      const ahead = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]])
      const { out, up } = across(ahead, side)
      const [x0, x1] = [Math.floor((from + MM) * armScale), Math.min(WIDE, Math.floor((from + length + MM) * armScale))]
      from += length
      const reach = (Math.max(tall[n], tall[n + 1]) / 2 + 0.8 * MM) * armScale
      for (let x = x0; x < x1; x++)
        for (let y = Math.max(frontRows + i, Math.floor(middle - reach)); y < Math.min(tallest, middle + reach); y++) {
          const k = y * WIDE + x
          what[k] = 1
          const t = (x + 0.5 - x0) / Math.max(1, x1 - x0)
          const limit = Math.max(0, lerp(tall[n], tall[n + 1], t) / 2 - 0.5 * MM)
          const q = clamp((middle - y - 0.5) / armScale, -limit, limit)
          const point = [0, 1, 2].map((c) => lerp(a[c], b[c], t) + up[c] * q + out[c] * SLIM[+thin] * 0.5) as Vec3
          const w = n < path.length - 1 - TIP ? read(point, out, 0.3) : 0
          if (w > 0) put(k, w)
        }
    }
  }

  const sure = weight.data.map((w) => Math.min(1, w * 20))
  for (let k = 0; k < weight.data.length; k++) if (weight.data[k] > 0) for (let c = 0; c < 3; c++) seen.data[k * 3 + c] /= weight.data[k]
  const tone = usualColour(seen, (k) => (what[k] === 1 ? weight.data[k] : 0), 0.15, 0.6) ?? [0.02, 0.018, 0.016]
  // lenses are often darker at the top than at the bottom
  const shades = dark ? gradient(seen, what, weight.data, frontRows) : null
  for (let k = 0; k < sure.length; k++) {
    if (sure[k] > 0 || !what[k]) continue
    const own = what[k] === 2 && shades ? shades[Math.min(frontRows - 1, (k / WIDE) | 0)] : tone
    for (let c = 0; c < 3; c++) seen.data[k * 3 + c] = own[c]
    // just enough to stand when nothing better is close by
    sure[k] = 0.02
  }
  pullPush(seen, { ...weight, data: sure })

  const [own, shown] = [rgba(WIDE, tallest), rgba(WIDE, tallest)]
  const [level, usual] = [luminance(...tone), [0, 0, 0]]
  for (let k = 0; k < what.length; k++) {
    const colour = seen.data.subarray(k * 3, k * 3 + 3)
    if (what[k] === 2) for (let c = 0; c < 3; c++) usual[c] = shades ? shades[Math.min(frontRows - 1, (k / WIDE) | 0)][c] : 1
    else {
      // the pattern of the plastic stays, what shines on it goes
      const here = luminance(colour[0], colour[1], colour[2])
      const ratio = here / Math.max(1e-4, level)
      const k2 = level * (ratio < 1 ? Math.max(0.3, ratio) : 1 + (ratio - 1) / (1 + (ratio - 1) * 0.9))
      const hue = 0.75 * (1 - smoothstep(2, 6, ratio)) * smoothstep(0.004, 0.02, here)
      for (let c = 0; c < 3; c++) usual[c] = k2 * lerp(tone[c] / Math.max(1e-4, level), colour[c] / Math.max(1e-4, here), hue)
    }
    for (let c = 0; c < 3; c++) {
      own.data[k * 4 + c] = Math.round(255 * linearToSrgb(clamp(usual[c], 0, 1)))
      shown.data[k * 4 + c] = Math.round(255 * linearToSrgb(clamp(colour[c] / MOST_SEEN, 0, 1)))
    }
    own.data[k * 4 + 3] = shown.data[k * 4 + 3] = 255
  }
  return { maps: { color: own, normal: null, extra: null, seen: shown }, tone }
}

/** Mean colour of the places whose brightness lies between two shares of the sorted list. */
function usualColour(image: FloatImage, weight: (k: number) => number, from: number, to: number): Vec3 | null {
  const list: number[] = []
  const at = (k: number) => luminance(image.data[k * 3], image.data[k * 3 + 1], image.data[k * 3 + 2])
  for (let k = 0; k < image.width * image.height; k += 3) if (weight(k) > 0.3) list.push(k)
  if (list.length < 40) return null
  list.sort((a, b) => at(a) - at(b))
  const part = list.slice(Math.floor(list.length * from), Math.ceil(list.length * to))
  return [0, 1, 2].map((c) => part.reduce((sum, k) => sum + image.data[k * 3 + c], 0) / part.length) as Vec3
}

/**
 * Own colour of dark lenses for each row: what is left without the reflections. Many are nearly black at the top and let the
 * cheek shine through at the bottom, none is the other way round.
 */
function gradient(image: FloatImage, what: Uint8Array, weight: Float32Array, rows: number): Vec3[] | null {
  const band = Math.max(4, Math.round(rows / 24))
  /** Bands with the same colour, from the top: where they begin and end, and that colour. */
  const steps: { from: number; to: number; colour: Vec3 }[] = []
  for (let y = 0; y < rows; y += band) {
    const colour = usualColour(image, (k) => (what[k] === 2 && k >= y * WIDE && k < (y + band) * WIDE ? weight[k] : 0), 0.1, 0.45)
    if (!colour) continue
    steps.push({ from: y, to: y + band, colour })
    // the sky on the upper half of a lens is no lighter tint: bands that get darker on the way down belong together
    for (let n = steps.length - 1; n > 0 && luminance(...steps[n - 1].colour) > luminance(...steps[n].colour); n--) {
      const [above, below] = steps.splice(n - 1, 2)
      const share = (below.to - below.from) / (below.to - below.from + above.to - above.from)
      steps.splice(n - 1, 0, { from: above.from, to: below.to, colour: above.colour.map((v, c) => lerp(v, below.colour[c], share)) as Vec3 })
    }
  }
  if (!steps.length) return null
  // a tint has no steps: from the middle of one to the middle of the next
  const middle = (n: number) => (steps[n].from + steps[n].to) / 2
  return Array.from({ length: rows }, (_, y) => {
    let n = 0
    while (n < steps.length - 1 && middle(n + 1) < y) n++
    const next = Math.min(steps.length - 1, n + 1)
    const t = next === n ? 0 : smoothstep(middle(n), middle(next), y)
    return steps[n].colour.map((v, c) => clamp(lerp(v, steps[next].colour[c], t), 0.004, 0.45)) as Vec3
  })
}
