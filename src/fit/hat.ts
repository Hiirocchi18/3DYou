/**
 * Shapes a hat around the person's own head until its outline in the photo's camera is the one that was found there. The
 * crown is a height over the skull in every direction, measured from the middle of the head at rest; a brim or a peak
 * leaves its lower edge. A few numbers place them (tilt, height, width, droop), then every direction gives way to the outline.
 */
import { samplePlane, type Plane } from '@/core/image'
import { clamp, lerp, levenbergMarquardt, smoothstep, solveSPD } from '@/core/linalg'
import type { PhotoCamera } from '@/core/raster'
import type { Vec3 } from '@/core/vec'

export type HatKind = 'knit' | 'cap' | 'brim'

/** A grid of points: `rows` rings one above the other with `AROUND` + 1 points each, the last one on the first. */
export interface HatSheet {
  part: 'crown' | 'over' | 'under'
  rows: number
  positions: Float32Array
  /** Metres that each row lies above the edge of the hat, along the cloth. Negative for what is turned in. */
  along: Float32Array
  /** 0 for points of a peak that are not there. */
  there?: Uint8Array
}

export interface HatShape {
  kind: HatKind
  sheets: HatSheet[]
  /** Middle of the head at rest, from which all directions count. */
  middle: Vec3
  /** Angle of the edge above the horizon of the hat, and the radius of the outside, by direction of a point at rest. */
  under: (x: number, y: number, z: number) => { inside: boolean; radius: number; skull: number; above: number }
  /** Millimetres between the outline of the shape and the one in the photo, in the middle over all directions. */
  miss: number
}

export interface HatSight {
  /** 1 on the hat, and on the person, in the head view. */
  mask: Plane
  person: Plane
  /** The photo's camera in the pixels of that view. */
  camera: PhotoCamera
  /** Takes the head from rest to the photo's camera, column-major. */
  matrix: ArrayLike<number>
}

export interface HatHead {
  /** Base vertices at rest, and the triangles of the skin. */
  rest: ArrayLike<number>
  triangles: ArrayLike<number>
  /** Middle of the skull, a little above the ears. */
  middle: Vec3
}

export const AROUND = 192
const MM = 0.001
const DEG = Math.PI / 180
/** Directions of the outline around the middle of the head. */
const BINS = 120
/** Cells of the map of the skull: around, and from `LOW` to the top. */
const [ACROSS, UP] = [96, 64]
const LOW = -70 * DEG
/** How far the cloth lies above the skull at the edge and on top, hair included. */
const GAP: Record<HatKind, [number, number]> = { knit: [6 * MM, 13 * MM], cap: [5 * MM, 12 * MM], brim: [6 * MM, 14 * MM] }
/** Never closer to the head than this. */
const LEAST = 3 * MM
/** Thickness of cloth, felt or straw. */
const THICK: Record<HatKind, number> = { knit: 3.6 * MM, cap: 1.8 * MM, brim: 2.4 * MM }
/** Room between the skin and the inside of the cloth at its edge, and the angle above the edge over which the crown takes its own shape. */
const [SNUG, SNUG_BELOW] = [1.2 * MM, 16 * DEG]
/** Lowest and highest place of the edge at the back of the head. */
const NAPE = [-15 * DEG, 4 * DEG]
/** What stands out this far from the skull below the crown is a brim or a peak. */
const STANDS_OUT = 30 * MM
/** Rows of the crown, and of a brim. */
const [CROWN_ROWS, BRIM_ROWS] = [56, 18]

type Frame = [Vec3, Vec3, Vec3]
/** The axes of a hat that is tipped back by `pitch` and to the left by `roll`: left, up, front. */
function tipped(pitch: number, roll: number): Frame {
  const [c, s, C, S] = [Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)]
  return [[C, -S, 0], [S * c, C * c, -s], [S * s, C * s, c]]
}
const along = ([x, y, z]: Frame, a: number, e: number): Vec3 => {
  const [u, v, w] = [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)]
  return [x[0] * u + y[0] * v + z[0] * w, x[1] * u + y[1] * v + z[1] * w, x[2] * u + y[2] * v + z[2] * w]
}
const into = (f: Frame, [x, y, z]: Vec3): Vec3 => [f[0][0] * x + f[0][1] * y + f[0][2] * z, f[1][0] * x + f[1][1] * y + f[1][2] * z, f[2][0] * x + f[2][1] * y + f[2][2] * z]

/** Distance from the middle of the head to its surface in every direction at rest, smooth and without the ears' folds. */
export function skullMap({ rest, triangles, middle }: HatHead): (dir: Vec3) => number {
  const map = new Float32Array(ACROSS * UP)
  const put = (x: number, y: number, z: number) => {
    const r = Math.hypot(x, y, z)
    if (r > 0.17 || r < 0.03) return
    const e = Math.asin(y / r)
    if (e < LOW) return
    const i = ((Math.atan2(x, z) / (2 * Math.PI)) * ACROSS + ACROSS) % ACROSS | 0
    const j = Math.min(UP - 1, ((e - LOW) / (Math.PI / 2 - LOW)) * UP) | 0
    map[j * ACROSS + i] = Math.max(map[j * ACROSS + i], r)
  }
  const p = new Float64Array(9)
  for (let t = 0; t < triangles.length; t += 3) {
    let near = true
    for (let k = 0; k < 3; k++)
      for (let c = 0; c < 3; c++) {
        p[k * 3 + c] = rest[triangles[t + k] * 3 + c] - middle[c]
        if (Math.abs(p[k * 3 + c]) > 0.18) near = false
      }
    if (!near) continue
    for (let i = 0; i <= 4; i++)
      for (let j = 0; i + j <= 4; j++) {
        const [a, b, c] = [i / 4, j / 4, (4 - i - j) / 4]
        put(p[0] * a + p[3] * b + p[6] * c, p[1] * a + p[4] * b + p[7] * c, p[2] * a + p[5] * b + p[8] * c)
      }
  }
  // cells that no triangle hit follow their neighbours
  for (let round = 0; round < 40 && map.includes(0); round++) {
    const before = map.slice()
    for (let j = 0; j < UP; j++)
      for (let i = 0; i < ACROSS; i++) {
        if (before[j * ACROSS + i]) continue
        let [sum, n] = [0, 0]
        for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const v = before[clamp(j + y, 0, UP - 1) * ACROSS + ((i + x + ACROSS) % ACROSS)]
          if (!v) continue
          sum += v
          n++
        }
        if (n) map[j * ACROSS + i] = sum / n
      }
  }
  blur(map, ACROSS, UP, 6)
  return ([x, y, z]) => {
    const e = Math.asin(clamp(y, -1, 1))
    const u = (Math.atan2(x, z) / (2 * Math.PI)) * ACROSS + ACROSS - 0.5
    const v = clamp(((e - LOW) / (Math.PI / 2 - LOW)) * UP - 0.5, 0, UP - 1.001)
    const [i, j] = [Math.floor(u), Math.floor(v)]
    const [s, t] = [u - i, v - j]
    const at = (b: number, a: number) => map[b * ACROSS + (a % ACROSS)]
    return (at(j, i) * (1 - s) + at(j, i + 1) * s) * (1 - t) + (at(j + 1, i) * (1 - s) + at(j + 1, i + 1) * s) * t
  }
}

/** Relaxes a map whose rows are closed rings. */
function blur(map: Float32Array, w: number, h: number, rounds: number): void {
  for (let round = 0; round < rounds; round++) {
    const b = map.slice()
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const [l, r] = [b[j * w + ((i + w - 1) % w)], b[j * w + ((i + 1) % w)]]
        const [d, u] = [b[Math.max(0, j - 1) * w + i], b[Math.min(h - 1, j + 1) * w + i]]
        map[j * w + i] = 0.5 * b[j * w + i] + 0.125 * (l + r + d + u)
      }
  }
}

/** The outline of the hat in the photo from the middle of the head: how far it reaches, and what lies beyond. */
interface Outline {
  /** Pixels, 0 where there is no hat in this direction. */
  reach: Float32Array
  /** 1: the hat ends there. 2: something of the person hides where it ends. 3: no hat may be seen beyond `reach`. 0: unknown. */
  ends: Uint8Array
}

function outlineOf({ mask, person }: HatSight, cx: number, cy: number): Outline {
  const { width: w, height: h } = mask
  const reach = new Float32Array(BINS)
  const ends = new Uint8Array(BINS)
  const most = Math.hypot(w, h)
  for (let b = 0; b < BINS; b++) {
    const [dx, dy] = [Math.cos((b / BINS) * 2 * Math.PI), -Math.sin((b / BINS) * 2 * Math.PI)]
    let [last, body, edge] = [0, 0, 0]
    for (let r = 1; r < most; r++) {
      const [x, y] = [cx + dx * r, cy + dy * r]
      if (x < 2 || y < 2 || x > w - 2 || y > h - 2) break
      edge = r
      if (samplePlane(mask, x, y) > 0.5) last = r
      if (samplePlane(person, x, y) > 0.5) body = r
    }
    if (last > edge - 3) reach[b] = last
    else if (!last) {
      if (body < edge - 3) [reach[b], ends[b]] = [body, 3]
    } else {
      // just beyond the hat: background, or hair, a shoulder, a hand
      let beside = 0
      for (let r = 3; r <= 8; r++) beside += samplePlane(person, cx + dx * (last + r), cy + dy * (last + r)) > 0.5 ? 1 : 0
      reach[b] = last + 0.5
      ends[b] = beside > 3 ? 2 : 1
    }
  }
  return { reach, ends }
}

/** How far a set of closed or open lines of points reaches from the middle, by direction. Points are x, y in pixels. */
function reachOf(lines: ArrayLike<number>[], cx: number, cy: number, out: Float32Array): void {
  out.fill(0)
  for (const line of lines)
    for (let i = 0; i + 3 < line.length; i += 2) {
      const [ax, ay, bx, by] = [line[i] - cx, cy - line[i + 1], line[i + 2] - cx, cy - line[i + 3]]
      const from = (Math.atan2(ay, ax) / (2 * Math.PI)) * BINS
      let turn = (Math.atan2(by, bx) / (2 * Math.PI)) * BINS - from
      if (turn > BINS / 2) turn -= BINS
      if (turn < -BINS / 2) turn += BINS
      // a line that passes through the middle tells nothing
      if (Math.abs(turn) > BINS / 5) continue
      const [ra, rb] = [Math.hypot(ax, ay), Math.hypot(bx, by)]
      const [lo, hi] = [Math.ceil(Math.min(from, from + turn)), Math.floor(Math.max(from, from + turn))]
      for (let b = lo; b <= hi; b++) {
        const k = ((b % BINS) + BINS) % BINS
        out[k] = Math.max(out[k], lerp(ra, rb, turn ? (b - from) / turn : 0))
      }
    }
}

/** The same lines across: from every line to the next at the same place. A ring that is seen from its side covers no direction by itself. */
function withRibs(lines: number[][]): number[][] {
  const count = Math.min(...lines.map((l) => l.length))
  const ribs: number[][] = []
  for (let i = 0; i < count; i += 2) ribs.push(lines.flatMap((l) => [l[i], l[i + 1]]))
  return [...lines, ...ribs]
}

/** Values around a ring with weights, made smooth; places without weight follow the nearest that have some. */
function around(values: Float32Array, weight: Float32Array, sigma: number, usual: number, faith = 0.02): Float32Array {
  const n = values.length
  const reach = Math.min(n >> 1, Math.ceil(sigma * 3))
  return Float32Array.from(values, (_, i) => {
    let [sum, all] = [usual * faith, faith]
    for (let k = -reach; k <= reach; k++) {
      const j = (i + k + n) % n
      const w = weight[j] * Math.exp(-0.5 * (k / sigma) ** 2)
      sum += w * values[j]
      all += w
    }
    return sum / all
  })
}

/** The numbers that place a hat with a brim or a peak. */
const [PITCH, ROLL, EDGE, HEIGHT, WIDE, W1, W2, DROOP, D1, D2, D3, YAW] = Array.from({ length: 12 }, (_, i) => i)
/** Half the angle that a peak takes, and its usual length. */
const PEAK = 62 * DEG

export function fitHat(head: HatHead, sight: HatSight): HatShape | null {
  const { middle } = head
  const { camera, matrix: m, mask } = sight
  const skull = skullMap(head)
  const point = (dir: Vec3, r: number, out: number[], at = 0) => {
    const [x, y, z] = [middle[0] + dir[0] * r, middle[1] + dir[1] * r, middle[2] + dir[2] * r]
    const inv = -1 / (m[2] * x + m[6] * y + m[10] * z + m[14])
    out[at] = camera.cx + camera.focal * (m[0] * x + m[4] * y + m[8] * z + m[12]) * inv
    out[at + 1] = camera.cy - camera.focal * (m[1] * x + m[5] * y + m[9] * z + m[13]) * inv
  }
  const spot = [0, 0]
  point([0, 1, 0], 0, spot)
  const [cx, cy] = spot
  const centre = [0, 1, 2].map((r) => m[r] * middle[0] + m[4 + r] * middle[1] + m[8 + r] * middle[2] + m[12 + r])
  const pixel = camera.focal / -centre[2]
  const far = Math.hypot(...centre)
  /** From the head to the camera, at rest. */
  const towards = [0, 1, 2].map((c) => -(m[c * 4] * centre[0] + m[c * 4 + 1] * centre[1] + m[c * 4 + 2] * centre[2]) / far) as Vec3
  const outline = outlineOf(sight, cx, cy)
  const now = new Float32Array(BINS)

  // the head alone, as wide as cloth would make it
  const rings = (frame: Frame, radius: (a: number, e: number, dir: Vec3) => number, low: (a: number) => number, steps = 14, count = 48) =>
    withRibs(Array.from({ length: steps }, (_, j) => {
      const line: number[] = []
      for (let i = 0; i <= count; i++) {
        const a = (i / count) * 2 * Math.PI
        const e = lerp(low(a), Math.PI / 2, j / steps)
        const dir = along(frame, a, e)
        point(dir, radius(a, e, dir), line, i * 2)
      }
      return line
    }))
  const plain = tipped(0, 0)
  reachOf(rings(plain, (_a, _e, dir) => skull(dir) + 0.008, () => LOW * 0.7), cx, cy, now)
  // what stands out beside the crown, on either side of the picture
  const beyond = { l: 0, r: 0 }
  let known = 0
  for (let b = 0; b < BINS; b++) {
    const angle = (b / BINS) * 360
    if (outline.reach[b] && outline.ends[b] !== 3 && angle > 20 && angle < 160) known++
    if (!outline.reach[b] || outline.ends[b] === 3) continue
    const more = (outline.reach[b] - now[b]) / pixel
    const side = angle > 320 || angle < 40 ? 'r' : angle > 140 && angle < 240 ? 'l' : null
    if (side && more > STANDS_OUT) beyond[side] += 1 / BINS
  }
  if (known < BINS / 8) return null
  const [most, least] = [Math.max(beyond.l, beyond.r), Math.min(beyond.l, beyond.r)]
  const kind: HatKind = least > 0.02 ? 'brim' : most > 0.02 ? 'cap' : 'knit'
  const [gap, crownGap] = GAP[kind]

  let frame = plain
  /** The outside of the crown before it follows the outline. */
  let base = (_a: number, e: number, dir: Vec3) => skull(dir) + lerp(gap, crownGap, smoothstep(0.2, 1.2, e))
  let low = new Float32Array(AROUND).fill(8 * DEG)
  let brim: { wide: (a: number) => number; droop: (a: number) => number } | null = null
  if (kind !== 'knit') {
    const placed = place(kind, beyond.l > beyond.r ? -1 : 1)
    frame = placed.frame
    base = placed.base
    low.fill(placed.edge)
    brim = placed
  }

  /** How much further out than `base` the crown stands, by direction in the frame of the hat. */
  const [columns, levels] = [96, 40]
  const more = new Float32Array(columns * levels).fill(1)
  const cell = (a: number, e: number): [number, number] => [((a / (2 * Math.PI)) * columns + 2 * columns) % columns, clamp(((e - LOW) / (Math.PI / 2 - LOW)) * (levels - 1), 0, levels - 1.001)]
  /** The crown as the outline wants it, however the cloth lies further below. */
  const free = (a: number, e: number, dir: Vec3) => {
    const [u, v] = cell(a, e)
    const [i, j] = [Math.floor(u), Math.floor(v)]
    const [s, t] = [u - i, v - j]
    const at = (y: number, x: number) => more[y * columns + (x % columns)]
    const k = (at(j, i) * (1 - s) + at(j, i + 1) * s) * (1 - t) + (at(j + 1, i) * (1 - s) + at(j + 1, i + 1) * s) * t
    return Math.max(skull(dir) + LEAST, base(a, e, dir) * k)
  }
  const radius = (a: number, e: number, dir: Vec3) => {
    const full = free(a, e, dir)
    if (kind === 'brim') return full
    // the outline pulls the whole crown outwards, but cloth ends on the skin: only beside the head the photo shows how far off
    const facing = Math.abs(dir[0] * towards[0] + dir[1] * towards[1] + dir[2] * towards[2])
    return lerp(full, Math.min(full, skull(dir) + SNUG + THICK[kind]), smoothstep(0.1, 0.5, facing) * (1 - smoothstep(0, SNUG_BELOW, e - edgeAt(a))))
  }
  const edgeAt = (a: number) => {
    const u = ((a / (2 * Math.PI)) * AROUND + 2 * AROUND) % AROUND
    const i = Math.floor(u)
    return lerp(low[i % AROUND], low[(i + 1) % AROUND], u - i)
  }
  /** How far a brim or a peak reaches in the picture, before it follows the outline. */
  const rim = new Float32Array(BINS)
  if (brim) {
    const [line, foot]: number[][] = [[], []]
    for (let i = 0; i <= AROUND; i++) {
      const a = (i / AROUND) * 2 * Math.PI
      const [e, out, d] = [edgeAt(a), brim.wide(a), brim.droop(a)]
      const [dir, flat] = [along(frame, a, e), along(frame, a, 0)]
      const r = radius(a, e, dir)
      point([0, 1, 2].map((c) => dir[c] * r + flat[c] * out * Math.cos(d) + frame[1][c] * out * Math.sin(d)) as Vec3, 1, line, i * 2)
      point(dir, r, foot, i * 2)
    }
    reachOf(withRibs([foot, line]), cx, cy, rim)
  }
  const follow = (rounds: number) => {
    for (let round = 0; round < rounds; round++) {
      reachOf(rings(frame, free, edgeAt, 24, 96), cx, cy, now)
      const ratio = new Float32Array(BINS).fill(1)
      const weight = new Float32Array(BINS)
      for (let b = 0; b < BINS; b++) {
        if (outline.ends[b] !== 1 || !now[b]) continue
        const k = outline.reach[b] / now[b]
        // where the rim lies further out than the crown, the outline is that of the rim
        if (brim && (rim[b] > now[b] || (outline.reach[b] - now[b]) / pixel > 12 * MM)) continue
        ratio[b] = clamp(k, 0.75, 1.6)
        weight[b] = 1
      }
      const smooth = around(ratio, weight, kind === 'knit' ? 3 : 1.6, 1, 0.05)
      const change = new Float32Array(columns * levels)
      const q = [0, 0]
      for (let j = 0; j < levels; j++)
        for (let i = 0; i < columns; i++) {
          const [a, e] = [(i / columns) * 2 * Math.PI, LOW + (j / (levels - 1)) * (Math.PI / 2 - LOW)]
          const dir = along(frame, a, e)
          point(dir, free(a, e, dir), q)
          const r = Math.hypot(q[0] - cx, q[1] - cy)
          const b = ((Math.atan2(cy - q[1], q[0] - cx) / (2 * Math.PI)) * BINS + BINS) % BINS
          const [f, g] = [Math.floor(b), b - Math.floor(b)]
          const k = lerp(smooth[f % BINS], smooth[(f + 1) % BINS], g)
          const share = clamp(r / Math.max(1, lerp(now[f % BINS], now[(f + 1) % BINS], g)), 0, 1) ** 2
          // the lower part of the far side does not make the outline: there the cloth just lies on the head
          const far = smoothstep(-0.15, -0.6, dir[0] * towards[0] + dir[1] * towards[1] + dir[2] * towards[2]) * smoothstep(40 * DEG, 10 * DEG, e)
          change[j * columns + i] = 1 + (k - 1) * share * (1 - far)
        }
      blur(change, columns, levels, 2)
      for (let i = 0; i < more.length; i++) more[i] = clamp(more[i] * change[i], 0.8, 1.35)
      // soft cloth has no ledges
      if (kind === 'knit') blur(more, columns, levels, 3)
    }
  }

  /** Where the photo shows the cloth end over forehead, ears and hair. */
  const findEdge = () => {
    const seen = new Float32Array(AROUND)
    const weight = new Float32Array(AROUND)
    const q = [0, 0]
    for (let i = 0; i < AROUND; i++) {
      const a = (i / AROUND) * 2 * Math.PI
      let [inside, out, start] = [0, 0, 0]
      for (let e = 72 * DEG; e > -58 * DEG; e -= 0.75 * DEG) {
        const dir = along(frame, a, e)
        const facing = dir[0] * towards[0] + dir[1] * towards[1] + dir[2] * towards[2]
        if (facing < 0.12) continue
        point(dir, radius(a, e, dir), q)
        if (q[0] < 1 || q[1] < 1 || q[0] > mask.width - 1 || q[1] > mask.height - 1) break
        if (samplePlane(mask, q[0], q[1]) > 0.5) {
          inside++
          out = 0
        } else if (inside > 5) {
          if (!out++) start = e
          if (out > 4) {
            seen[i] = start
            weight[i] = smoothstep(0.12, 0.4, facing)
            break
          }
        }
      }
    }
    // the smooth part of the line goes on around the back, where nobody saw it
    const terms = (a: number) => [1, Math.cos(a), Math.sin(a), Math.cos(2 * a), Math.sin(2 * a)]
    const usual = kind === 'knit' ? [2 * DEG, 10 * DEG, 0, 0, 0] : [6 * DEG, 4 * DEG, 0, 0, 0]
    const trust = [0.4, 1.5, 2, 12, 12]
    const [A, B] = [new Float64Array(25), new Float64Array(5)]
    for (let k = 0; k < 5; k++) {
      A[k * 6] += trust[k]
      B[k] += trust[k] * usual[k]
    }
    for (let i = 0; i < AROUND; i++) {
      const t = terms((i / AROUND) * 2 * Math.PI)
      for (let r = 0; r < 5; r++) {
        B[r] += weight[i] * t[r] * seen[i]
        for (let c = 0; c < 5; c++) A[r * 5 + c] += weight[i] * t[r] * t[c]
      }
    }
    const x = solveSPD(A, B)
    if (!x) return
    const line = Float32Array.from({ length: AROUND }, (_, i) => terms((i / AROUND) * 2 * Math.PI).reduce((sum, t, k) => sum + t * x[k], 0))
    const rest = around(seen.map((v, i) => v - line[i]), weight, 3, 0, 0.6)
    low = line.map((v, i) => {
      const edge = clamp(v + rest[i], -45 * DEG, 60 * DEG)
      // a hat ends at the nape, however steeply its edge falls beside the face
      const behind = smoothstep(95 * DEG, 145 * DEG, Math.min(i, AROUND - i) / AROUND * 2 * Math.PI) * (1 - Math.min(1, weight[i] * 2))
      return lerp(edge, clamp(edge, NAPE[0], NAPE[1]), behind)
    })
    // beside and behind the ears the photo tells little, and hems do not run in waves
    const calm = around(low, new Float32Array(AROUND).fill(1), 6, 0, 0)
    low = low.map((v, i) => lerp(v, calm[i], smoothstep(55 * DEG, 85 * DEG, (Math.min(i, AROUND - i) / AROUND) * 2 * Math.PI)))
  }

  if (kind === 'brim') follow(5)
  else for (let round = 0; round < 3; round++) {
    follow(3)
    findEdge()
  }

  const sheets: HatSheet[] = [crownSheet()]
  if (brim) sheets.push(...flapSheets(brim))
  const lines = sheets.map(({ positions, rows }) => withRibs(Array.from({ length: rows }, (_, j) => {
    const line: number[] = []
    for (let i = 0; i <= AROUND; i++) {
      const v = (j * (AROUND + 1) + i) * 3
      const p: Vec3 = [positions[v] - middle[0], positions[v + 1] - middle[1], positions[v + 2] - middle[2]]
      point(p, 1, line, i * 2)
    }
    return line
  }))).flat()
  reachOf(lines, cx, cy, now)
  const misses: number[] = []
  for (let b = 0; b < BINS; b++) if (outline.ends[b] === 1) misses.push((Math.abs(now[b] - outline.reach[b]) / pixel) * 1000)
  const miss = misses.length ? misses.sort((a, b) => a - b)[misses.length >> 1] : 0
  const under = (x: number, y: number, z: number) => {
    const p: Vec3 = [x - middle[0], y - middle[1], z - middle[2]]
    const r = Math.hypot(...p) || 1e-6
    const dir: Vec3 = [p[0] / r, p[1] / r, p[2] / r]
    const [u, v, w] = into(frame, dir)
    const [a, e] = [Math.atan2(u, w), Math.asin(clamp(v, -1, 1))]
    const above = e - edgeAt(a)
    return { inside: above > 0, radius: radius(a, e, dir), skull: skull(dir), above: above * r }
  }
  return { kind, sheets, middle, under, miss }

  function crownSheet(): HatSheet {
    const thick = THICK[kind]
    // the edge is turned in, so that it is as thick as the cloth
    const fold: [number, number, number][] = brim && kind === 'brim' ? [] : [[8 * DEG, -thick, -0.012 - thick], [0.4 * DEG, -thick, -thick - 0.001], [-0.5 * DEG, -thick * 0.75, -thick * 0.7], [-0.5 * DEG, -thick * 0.25, -thick * 0.3]]
    const rows = fold.length + CROWN_ROWS
    const positions = new Float32Array(rows * (AROUND + 1) * 3)
    const lengths = new Float32Array(rows)
    let sum = 0
    for (let j = 0; j < rows; j++) {
      const own = j - fold.length
      const t = own < 0 ? 0 : own / (CROWN_ROWS - 1)
      for (let i = 0; i <= AROUND; i++) {
        const a = ((i % AROUND) / AROUND) * 2 * Math.PI
        const from = edgeAt(a)
        const e = own < 0 ? from + fold[j][0] : lerp(from, Math.PI / 2, t)
        const dir = along(frame, a, e)
        // the rim of a knitted cap is folded up and stands out a little
        const cuff = kind === 'knit' && own >= 0 ? 0.0012 * Math.sin(Math.PI * clamp((e - from) / (30 * DEG), 0, 1)) : 0
        const r = Math.max(skull(dir) + (own < 0 ? 0.0006 : LEAST), radius(a, e, dir) + cuff + (own < 0 ? fold[j][1] : 0))
        const at = (j * (AROUND + 1) + i) * 3
        for (let c = 0; c < 3; c++) positions[at + c] = middle[c] + dir[c] * r
      }
      if (own > 0) sum += ringGap(positions, j)
      lengths[j] = own < 0 ? fold[j][2] : sum
    }
    return { part: 'crown', rows, positions, along: lengths }
  }

  function flapSheets({ wide, droop }: NonNullable<typeof brim>): HatSheet[] {
    const thick = THICK[kind]
    // the outline pulls at the rim as it does at the crown
    const stretch = new Float32Array(AROUND).fill(1)
    const spotAt = (i: number, s: number, lift: number): Vec3 => {
      const a = ((i % AROUND) / AROUND) * 2 * Math.PI
      const e = edgeAt(a)
      const dir = along(frame, a, e)
      const r = radius(a, e, dir) - 0.002
      const [out, d] = [wide(a) * stretch[i % AROUND] * s, droop(a)]
      const flat = along(frame, a, 0)
      // a brim leaves the crown flat and bends on its way out
      const bend = d * (0.55 + 0.45 * s)
      return [0, 1, 2].map((c) => dir[c] * r + flat[c] * out * Math.cos(bend) + frame[1][c] * (out * Math.sin(bend) + lift)) as Vec3
    }
    const q = [0, 0]
    for (let round = 0; round < 6; round++) {
      const [rim, foot]: number[][] = [[], []]
      for (let i = 0; i <= AROUND; i++) {
        point(spotAt(i, 1, 0), 1, rim, i * 2)
        point(spotAt(i, 0, 0), 1, foot, i * 2)
      }
      reachOf([...rings(frame, radius, edgeAt, 16, 96), ...withRibs([foot, rim])], cx, cy, now)
      const [want, weight] = [new Float32Array(AROUND), new Float32Array(AROUND)]
      for (let i = 0; i < AROUND; i++) {
        const width = wide(((i % AROUND) / AROUND) * 2 * Math.PI)
        if (width < 0.012) continue
        point(spotAt(i, 1, 0), 1, q)
        const r = Math.hypot(q[0] - cx, q[1] - cy)
        const b = Math.round((((Math.atan2(cy - q[1], q[0] - cx) / (2 * Math.PI)) * BINS + BINS) % BINS)) % BINS
        // only the part of the rim that makes the outline
        if (r < now[b] * 0.985) continue
        // a shoulder that hides the end of the brim is where the brim ends at the latest
        if (outline.ends[b] !== 1 && !(outline.ends[b] === 2 && r > outline.reach[b])) continue
        point(spotAt(i, 0.8, 0), 1, q)
        const slope = (r - Math.hypot(q[0] - cx, q[1] - cy)) / (0.2 * width * stretch[i])
        if (slope < 0.25 * pixel) continue
        want[i] = clamp((outline.reach[b] - r) / slope / width, -0.3, 0.3)
        weight[i] = 1
      }
      const step = around(want, weight, 4, 0, 0.3)
      for (let i = 0; i < AROUND; i++) stretch[i] = clamp(stretch[i] + 0.8 * step[i], 0.4, 1.9)
      // where the outline begins and ends the rim would get a corner
      stretch.set(around(stretch, new Float32Array(AROUND).fill(1), 2.5, 0, 0))
    }
    return (['over', 'under'] as const).map((part) => {
      const positions = new Float32Array(BRIM_ROWS * (AROUND + 1) * 3)
      const lengths = new Float32Array(BRIM_ROWS)
      const there = new Uint8Array(BRIM_ROWS * (AROUND + 1)).fill(1)
      let sum = 0
      for (let j = 0; j < BRIM_ROWS; j++) {
        const s = j / (BRIM_ROWS - 1)
        for (let i = 0; i <= AROUND; i++) {
          const at = j * (AROUND + 1) + i
          // both faces meet at the rim
          const round = Math.sqrt(Math.max(0, 1 - Math.max(0, (s - 0.94) / 0.06) ** 2))
          const p = spotAt(i, s, (part === 'over' ? 0.5 : -0.5) * thick * round)
          for (let c = 0; c < 3; c++) positions[at * 3 + c] = middle[c] + p[c]
          if (wide(((i % AROUND) / AROUND) * 2 * Math.PI) < 0.002) there[at] = 0
        }
        if (j) sum += ringGap(positions, j, there)
        lengths[j] = sum
      }
      return { part, rows: BRIM_ROWS, positions, along: lengths, ...(kind === 'cap' && { there }) }
    })
  }

  /** Finds the few numbers that place crown and brim. `side` is where the peak of a cap points in the picture. */
  function place(kind: 'cap' | 'brim', side: number): { frame: Frame; edge: number; base: typeof base; wide: (a: number) => number; droop: (a: number) => number } {
    const parts = (x: ArrayLike<number>) => {
      const frame = tipped(x[PITCH], x[ROLL])
      const hard = kind === 'brim' ? 3 : 2.3
      const base = (a: number, e: number, dir: Vec3) => {
        const wall = skull(along(frame, a, x[EDGE] + 0.12)) * Math.cos(x[EDGE] + 0.12) + gap
        const [c, s] = [Math.cos(e) / wall, Math.max(0, Math.sin(e)) / x[HEIGHT]]
        return Math.max(skull(dir) + gap * (kind === 'brim' ? 1.4 : 0.7), Math.min((c ** hard + s ** hard) ** (-1 / hard), 0.24))
      }
      const wide = kind === 'brim'
        ? (a: number) => Math.max(0.01, x[WIDE] + x[W1] * Math.cos(a) + x[W2] * Math.sin(a))
        : (a: number) => {
            const turned = Math.atan2(Math.sin(a - x[YAW]), Math.cos(a - x[YAW])) / PEAK
            return x[WIDE] * Math.sqrt(Math.max(0, 1 - Math.abs(turned) ** 2.6))
          }
      const droop = kind === 'brim'
        ? (a: number) => x[DROOP] + x[D1] * Math.cos(a) + x[D2] * Math.sin(a) + x[D3] * Math.cos(2 * a)
        : (a: number) => {
            const turned = Math.atan2(Math.sin(a - x[YAW]), Math.cos(a - x[YAW])) / PEAK
            return x[DROOP] - 0.35 * turned * turned
          }
      return { frame, base, wide, droop, edge: x[EDGE] }
    }
    // where the hat ends above the face, column by column
    const COLUMNS = 13
    const lower = Array.from({ length: COLUMNS }, (_, i) => {
      const x = cx + ((i / (COLUMNS - 1)) * 2 - 1) * 0.062 * pixel
      let [inside, last] = [0, 0]
      for (let y = 2; y < mask.height - 2; y++) {
        if (samplePlane(mask, x, y) > 0.5) {
          inside++
          last = y
        } else if (inside > 4 && y - last > 4) break
      }
      return { x, y: inside > 4 && last < mask.height - 6 ? last : NaN }
    })
    const usual = kind === 'brim' ? [0, 0, 14 * DEG, 0.125, 0.065, 0, 0, 0, 0, 0, 0, 0] : [0, 0, 6 * DEG, 0.122, 0.07, 0, 0, -0.15, 0, 0, 0, 0]
    const faith = kind === 'brim' ? [0.2, 0.12, 0.12, 0.012, 0.09, 0.015, 0.012, 0.4, 0.3, 0.12, 0.25, 1e-3] : [0.25, 0.15, 0.12, 0.014, 0.016, 1e-3, 1e-3, 0.25, 1e-3, 1e-3, 1e-3, 0.25]
    const lines: number[][] = []
    const model = new Float32Array(BINS)
    const count = BINS + COLUMNS + 12
    const residuals = (start: number[]) => (x: Float64Array, out: Float64Array) => {
      const { frame, base, wide, droop, edge } = parts(x)
      const N = 60
      lines.length = 0
      lines.push(...rings(frame, base, () => edge, 7, N))
      const lowest = new Float32Array(COLUMNS).fill(-1)
      const flap: number[][] = []
      for (const s of [0, 0.5, 1]) {
        const line: number[] = []
        for (let i = 0; i <= N; i++) {
          const a = (i / N) * 2 * Math.PI
          const dir = along(frame, a, edge)
          const r = base(a, edge, dir)
          const flat = along(frame, a, 0)
          const [w, d] = [wide(a) * s, droop(a) * (0.55 + 0.45 * s)]
          point([0, 1, 2].map((c) => dir[c] * r + flat[c] * w * Math.cos(d) + frame[1][c] * w * Math.sin(d)) as Vec3, 1, line, i * 2)
          // the half of the ring before the face
          const near = flat[0] * towards[0] + flat[1] * towards[1] + flat[2] * towards[2]
          if (!i || near < 0.1) continue
          const [x0, y0, x1, y1] = [line[i * 2 - 2], line[i * 2 - 1], line[i * 2], line[i * 2 + 1]]
          for (let k = 0; k < COLUMNS; k++) {
            const u = lower[k].x
            if (u < Math.min(x0, x1) || u > Math.max(x0, x1) || Math.abs(x1 - x0) < 1e-3) continue
            lowest[k] = Math.max(lowest[k], lerp(y0, y1, (u - x0) / (x1 - x0)))
          }
        }
        flap.push(line)
      }
      lines.push(...withRibs(flap))
      reachOf(lines, cx, cy, model)
      const robust = (d: number) => Math.sign(d) * Math.min(Math.abs(d), Math.sqrt(Math.abs(d) * 0.02))
      for (let b = 0; b < BINS; b++) {
        const d = (model[b] - outline.reach[b]) / pixel
        out[b] = outline.ends[b] === 1 ? robust(d) / 0.004 : outline.ends[b] === 2 || (outline.ends[b] === 0 && outline.reach[b]) ? robust(Math.min(0, d)) / 0.006 : outline.ends[b] === 3 ? robust(Math.max(0, d)) / 0.006 : 0
      }
      for (let k = 0; k < COLUMNS; k++) out[BINS + k] = lowest[k] < 0 || Number.isNaN(lower[k].y) ? 0 : robust((lowest[k] - lower[k].y) / pixel) / 0.003
      for (let k = 0; k < 12; k++) out[BINS + COLUMNS + k] = (x[k] - start[k]) / faith[k]
    }
    const lower0 = [-0.5, -0.45, -15 * DEG, 0.095, 0.02, -0.08, -0.08, -1.1, -0.9, -0.9, -0.7, -Math.PI * 1.5]
    const upper0 = [1, 0.45, 50 * DEG, 0.17, 0.3, 0.08, 0.08, 1.1, 0.9, 0.9, 0.7, Math.PI * 1.5]
    // the peak points forwards or backwards, whichever of both lies on its side of the picture
    const leftwards = m[8] * side
    const starts = kind === 'brim' ? [-0.15, 0.15, 0.45].map((pitch) => ({ ...usual, [PITCH]: pitch })) : [{ ...usual, [YAW]: leftwards > 0 ? 0 : Math.PI }]
    const tries = starts.map((s) => {
      const start = Array.from({ length: 12 }, (_, i) => (s as Record<number, number>)[i])
      const own = usual.slice()
      own[YAW] = start[YAW]
      return levenbergMarquardt(residuals(own), start, count, { maxIterations: 24, steps: new Array<number>(12).fill(0.003), lower: lower0, upper: upper0 })
    })
    return parts(tries.reduce((a, b) => (b.cost < a.cost ? b : a)).x)
  }
}

/** Metres between a ring of points and the one before it, in the middle. */
function ringGap(p: Float32Array, row: number, there?: Uint8Array): number {
  let [sum, n] = [0, 0]
  for (let i = 0; i < AROUND; i++) {
    const [a, b] = [(row * (AROUND + 1) + i) * 3, ((row - 1) * (AROUND + 1) + i) * 3]
    if (there && !there[a / 3]) continue
    sum += Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2])
    n++
  }
  return n ? sum / n : 0
}
