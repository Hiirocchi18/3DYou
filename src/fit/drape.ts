/**
 * The shape cloth takes on the side the photo does not show. At every height it spans the outermost points of
 * the body (so it bridges the spine and the seat), and below them it hangs down and only slowly returns to
 * the body. Everything here works on resting positions: metres, y up, soles at 0, the person facing +z.
 */
import { BONES, TWISTS } from '@/body/skeleton'
import { clamp, smoothstep } from '@/core/linalg'
import type { Edges } from './edges'
import type { Patch } from './patch'

const TURNS = 72
const ROW = 0.01
/** How fast cloth returns to the body below a point it hangs from (metres sideways per metre down). */
const RETURN = 0.22

/** Every bone the skin follows, by name. */
const NAMES = [...BONES, ...TWISTS.map(([name]) => name)]
const ARM = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/
const LEG = /^(thigh|calf|foot|ball)/

interface Column {
  low: number
  rows: number
  /** Centre per row, and the reach of the cloth per row and direction. */
  cx: Float32Array
  cz: Float32Array
  reach: Float32Array
}

/** Spans and hangs one vertical piece (the trunk or a leg) made of the given vertices. */
function column(points: Float32Array, members: number[], low: number, high: number, hangFrom: number, centred: boolean): Column {
  const rows = Math.max(2, Math.ceil((high - low) / ROW) + 1)
  const box = Array.from({ length: rows }, () => [Infinity, -Infinity, Infinity, -Infinity])
  const inRows = (v: number, visit: (row: number) => void) => {
    const at = (points[v * 3 + 1] - low) / ROW
    const row = Math.floor(at)
    for (let r = row; r <= row + 1; r++) if (r >= 0 && r < rows) visit(r)
  }
  for (const v of members)
    inRows(v, (r) => {
      const b = box[r]
      b[0] = Math.min(b[0], points[v * 3])
      b[1] = Math.max(b[1], points[v * 3])
      b[2] = Math.min(b[2], points[v * 3 + 2])
      b[3] = Math.max(b[3], points[v * 3 + 2])
    })
  const cx = new Float32Array(rows)
  const cz = new Float32Array(rows)
  let last = box.find((b) => b[0] < b[1]) ?? [0, 0, 0, 0]
  for (let r = 0; r < rows; r++) {
    if (box[r][0] < box[r][1]) last = box[r]
    cx[r] = centred ? 0 : (last[0] + last[1]) / 2
    cz[r] = (last[2] + last[3]) / 2
  }
  // the outermost point in every direction, and from those the hull
  const support = new Float32Array(rows * TURNS).fill(-1)
  const cos = Array.from({ length: TURNS }, (_, k) => Math.cos((k / TURNS) * 2 * Math.PI))
  const sin = Array.from({ length: TURNS }, (_, k) => Math.sin((k / TURNS) * 2 * Math.PI))
  for (const v of members)
    inRows(v, (r) => {
      const x = points[v * 3] - cx[r]
      const z = points[v * 3 + 2] - cz[r]
      for (let k = 0; k < TURNS; k++) support[r * TURNS + k] = Math.max(support[r * TURNS + k], x * cos[k] + z * sin[k])
    })
  const reach = new Float32Array(rows * TURNS)
  for (let r = rows - 1; r >= 0; r--)
    for (let k = 0; k < TURNS; k++) {
      let hull = Infinity
      for (let d = -16; d <= 16; d++) {
        const s = support[r * TURNS + ((k + d + TURNS) % TURNS)]
        if (s > 0) hull = Math.min(hull, s / cos[(d + TURNS) % TURNS])
      }
      if (hull === Infinity) hull = 0
      // the piece above, seen from this row's centre
      const hang = r + 1 < rows && low + r * ROW < hangFrom ? reach[(r + 1) * TURNS + k] + (cx[r + 1] - cx[r]) * cos[k] + (cz[r + 1] - cz[r]) * sin[k] - RETURN * ROW : 0
      reach[r * TURNS + k] = Math.max(hull, hang)
    }
  return { low, rows, cx, cz, reach }
}

/** How far a point has to move sideways to reach the cloth, as x and z. */
function sideways(c: Column, x: number, y: number, z: number): [number, number] {
  const at = clamp((y - c.low) / ROW, 0, c.rows - 1.001)
  const r = Math.floor(at)
  const f = at - r
  const dx = x - (c.cx[r] + f * (c.cx[r + 1] - c.cx[r]))
  const dz = z - (c.cz[r] + f * (c.cz[r + 1] - c.cz[r]))
  const radius = Math.hypot(dx, dz)
  if (radius < 1e-4) return [0, 0]
  const turn = ((Math.atan2(dz, dx) / (2 * Math.PI) + 1) % 1) * TURNS
  const k = Math.floor(turn) % TURNS
  const g = turn - Math.floor(turn)
  const one = (row: number) => c.reach[row * TURNS + k] * (1 - g) + c.reach[row * TURNS + ((k + 1) % TURNS)] * g
  const out = Math.max(0, one(r) * (1 - f) + one(r + 1) * f - radius)
  return [(dx / radius) * out, (dz / radius) * out]
}

/** Draped copy of a patch around the body; `points` are its resting positions. */
export function drape(patch: Patch, points: Float32Array, edges: Edges): Float32Array {
  const n = patch.count
  const arm = new Float32Array(n)
  const leg = new Float32Array(n)
  for (let i = 0; i < n * 4; i++) {
    const name = NAMES[patch.bones[i]]
    if (ARM.test(name)) arm[i >> 2] += patch.weights[i]
    else if (LEG.test(name)) leg[i >> 2] += patch.weights[i]
  }
  let crotch = Infinity
  let top = 0
  let ankle = 0.1
  let shoulder = 0
  for (let v = 0; v < n; v++) {
    const [x, y] = [Math.abs(points[v * 3]), points[v * 3 + 1]]
    if (x < 0.015 && arm[v] < 0.5) crotch = Math.min(crotch, y)
    if (arm[v] < 0.5) top = Math.max(top, y)
    if (arm[v] > 0.45 && arm[v] < 0.55) shoulder = Math.max(shoulder, y)
  }
  ankle = Math.min(ankle, crotch * 0.15)
  const trunk: number[] = []
  const sides: [number[], number[]] = [[], []]
  for (let v = 0; v < n; v++) {
    if (arm[v] > 0.5) continue
    const y = points[v * 3 + 1]
    if (y > crotch - 0.01 && arm[v] < 0.3) trunk.push(v)
    if (y < crotch + 0.14 && leg[v] > 0.2) sides[points[v * 3] > 0 ? 0 : 1].push(v)
  }
  // shoulders carry the cloth, but their width does not hang down the sides
  const body = column(points, trunk, crotch - 0.01, top, shoulder - 0.14, true)
  const legs = sides.map((members) => column(points, members, ankle, crotch + 0.14, Infinity, false))

  const normals = patch.normals(points)
  const out = points.slice()
  const moved = new Float32Array(n)
  for (let v = 0; v < n; v++) {
    if (arm[v] > 0.5) continue
    const [x, y, z] = [points[v * 3], points[v * 3 + 1], points[v * 3 + 2]]
    const upper = smoothstep(crotch - 0.05, crotch + 0.02, y)
    // what faces up or down (the crotch, the shoulders) stays where it is
    const aside = 1 - smoothstep(0.45, 0.85, Math.abs(normals[v * 3 + 1]))
    let px = 0
    let pz = 0
    if (upper > 0) {
      const s = sideways(body, x, Math.max(y, crotch), z)
      const fade = upper * (1 - smoothstep(shoulder - 0.16, shoulder - 0.06, y)) * (1 - smoothstep(0.3, 0.6, arm[v]))
      px += s[0] * fade
      pz += s[1] * fade
    }
    if (upper < 1) {
      const s = sideways(legs[x > 0 ? 0 : 1], x, y, z)
      const fade = (1 - upper) * smoothstep(ankle, ankle + 0.06, y)
      px += s[0] * fade
      pz += s[1] * fade
    }
    const size = Math.hypot(px, pz)
    const soft = size > 0 ? (aside * 0.12 * Math.tanh(size / 0.12)) / size : 0
    out[v * 3] += px * soft
    out[v * 3 + 2] += pz * soft
    // trouser legs do not cross the middle
    if (y < crotch && out[v * 3] * x < 0) out[v * 3] = Math.sign(x) * 0.002
    moved[v] = Math.hypot(px, pz) * aside
  }
  // even out the steps between rows and where trunk and legs meet, without going back towards the body
  let share = moved.map((m) => 0.6 * smoothstep(0.001, 0.006, m))
  for (let ring = 0; ring < 2; ring++)
    share = share.map((s, i) => {
      let most = s
      for (let e = edges.start[i]; e < edges.start[i + 1]; e++) most = Math.max(most, 0.6 * share[edges.list[e]])
      return most
    })
  let now = out
  let next = out.slice()
  for (let step = 0; step < 24; step++) {
    for (let i = 0; i < n; i++) {
      if (!share[i]) continue
      const count = edges.start[i + 1] - edges.start[i]
      for (let c = 0; c < 3; c++) {
        let sum = 0
        for (let e = edges.start[i]; e < edges.start[i + 1]; e++) sum += now[edges.list[e] * 3 + c]
        next[i * 3 + c] = now[i * 3 + c] + share[i] * (sum / count - now[i * 3 + c])
      }
    }
    ;[now, next] = [next, now]
  }
  return now
}
