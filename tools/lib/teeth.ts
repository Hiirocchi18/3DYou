/**
 * Natural teeth out of the plain ones of the library. Those have 63 vertices each, short crowns and cut-off corners. Here they grow,
 * get full edges and a smooth surface, enamel that changes from the neck to the edge, and the shade that neighbours throw on each other.
 */
import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from 'three/webgpu'
import { MeshBVH } from 'three-mesh-bvh'
import { clamp, smoothstep } from '@/core/linalg'
import { applyStencil, subdivideQuads, vertexNormals } from '@/core/mesh'

export interface Teeth {
  /** Metres. The points of the gums come first, with the numbers they had. */
  points: Float64Array
  quads: number[]
  /** The vertex of the library's mesh that each point goes along with. */
  parent: number[]
  /** Linear colour of the enamel, and 255 for enamel or 0 for gums. */
  tint: Uint8Array
  /** Share of the light that neighbours leave, as bytes. */
  open: Uint8Array
}

interface Tooth {
  list: number[]
  high: number
  low: number
  front: number
  x: number
  z: number
  upper: boolean
  /** 1 for the central incisors, 8 for the last molars. */
  rank: number
  /** Direction along the row, in the horizontal plane. */
  along: [number, number]
}

/** How much of the slant at the corners of the biting edge remains, by rank. */
const SLANT = { upper: [0.4, 0.5, 0.6, 0.8], lower: [0.4, 0.4, 0.6, 0.8] }
/** Metres above the edge within which corners get fuller. */
const FULLER = 0.0045
/** Neighbours touch each other, also after the smoothing, and incisors are not much narrower at the gum. */
const TOUCHING = 1.03
const NECKS = { upper: 0.14, lower: 0.08 }
/** Linear colours of enamel in the middle of a crown, at its neck and at the edge of an incisor, where light passes through. */
const BODY = [0.62, 0.55, 0.43]
const NECK = [0.56, 0.45, 0.31]
const EDGE = [0.55, 0.51, 0.46]
/** Canines are the darkest and most yellow, the teeth behind them less so. */
const DEEPER = [[1, 1, 1], [0.985, 0.97, 0.95], [0.95, 0.89, 0.79], [0.97, 0.93, 0.86]]
/**
 * The library's teeth stand in a narrow U with a flat front, half a centimetre behind the lips. A natural arch is a parabola: its
 * incisors touch the lips, canines stand 7 mm further back, and molars 5 cm apart. Millimetres of the way forward in the middle,
 * and how fast it gets less towards the sides; and of the way outwards for places so far behind the incisors.
 */
const AHEAD = { upper: 4.1, lower: 3.3, less: 0.0145 }
const OUTWARDS: [number, number][] = [[0, 0.2], [6, 0.8], [12, 2.3], [18, 3.3], [26, 4.2], [36, 4.6]]
/** The gum below the lower teeth stays behind by this much, where a laugh presses lip and chin against it. */
const BELOW = { from: 8, to: 14, less: 3.2 }
/** Height of the visible crown in metres. */
const CROWN = { upper: 0.0095, lower: 0.0075 }
const RAYS = 96
const FAR = 0.008

const byte = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v)))

function sorted(points: Float64Array, faces: number[][]): { gums: number[]; teeth: Tooth[] } {
  const piece = Array.from({ length: points.length / 3 }, (_, i) => i)
  const root = (i: number): number => (piece[i] === i ? i : (piece[i] = root(piece[i])))
  for (const face of faces) for (const v of face) piece[root(v)] = root(face[0])
  const pieces = new Map<number, number[]>()
  piece.forEach((_, v) => pieces.set(root(v), [...(pieces.get(root(v)) ?? []), v]))
  const [gums, ...rest] = [...pieces.values()].sort((a, b) => b.length - a.length)
  const teeth = rest.map((list): Tooth => {
    const of = (c: number) => list.map((v) => points[v * 3 + c])
    const mean = (c: number) => of(c).reduce((a, b) => a + b, 0) / list.length
    return { list, high: Math.max(...of(1)), low: Math.min(...of(1)), front: Math.max(...of(2)), x: mean(0), z: mean(2), upper: false, rank: 0, along: [1, 0] }
  })
  // teeth of both jaws stand in pairs one above the other
  for (const t of teeth) {
    const partner = teeth.filter((o) => Math.abs(o.x - t.x) < 0.006 && Math.abs(o.front - t.front) < 0.006 && o !== t).sort((a, b) => Math.abs(b.high - t.high) - Math.abs(a.high - t.high))[0]
    t.upper = !partner || t.high > partner.high
  }
  if (teeth.length !== 32 || teeth.filter((t) => t.upper).length !== 16) throw new Error('The teeth are not what they were')
  for (const upper of [true, false]) {
    const row = teeth.filter((t) => t.upper === upper)
    const way = (t: Tooth) => Math.atan2(t.x, t.z - 0.08)
    row.sort((a, b) => way(a) - way(b))
    row.forEach((t, i) => {
      const [a, b] = [row[Math.max(0, i - 1)], row[Math.min(15, i + 1)]]
      const l = Math.hypot(b.x - a.x, b.z - a.z)
      t.along = [(b.x - a.x) / l, (b.z - a.z) / l]
      t.rank = i < 8 ? 8 - i : i - 7
    })
  }
  return { gums, teeth }
}

/** Bends both rows of teeth, and the gums with them. What touches stays in touch, since the way depends on nothing but the place. */
function arch(points: Float64Array, { gums, teeth }: { gums: number[]; teeth: Tooth[] }): void {
  const front = Math.max(...teeth.map((t) => t.front))
  const middle = teeth.reduce((sum, t) => sum + (t.upper ? t.low : t.high), 0) / teeth.length
  const bend = (v: number, upper: boolean) => {
    const [x, back] = [Math.abs(points[v * 3]) * 1000, clamp((front - points[v * 3 + 2]) * 1000, 0, 36)]
    const k = Math.max(1, OUTWARDS.findIndex(([d]) => d >= back))
    const [a, b] = [OUTWARDS[k - 1], OUTWARDS[k]]
    const out = a[1] + ((b[1] - a[1]) * (back - a[0])) / (b[0] - a[0])
    const below = upper ? 0 : BELOW.less * smoothstep(BELOW.from, BELOW.to, (middle - points[v * 3 + 1]) * 1000)
    // the middle of the palate stays in the middle
    points[v * 3] += (Math.sign(points[v * 3]) * out * smoothstep(0, 12, x)) / 1000
    points[v * 3 + 2] += ((upper ? AHEAD.upper : AHEAD.lower) - AHEAD.less * x * x - below) / 1000
  }
  for (const t of teeth) for (const v of t.list) bend(v, t.upper)
  for (const v of gums) bend(v, points[v * 3 + 1] > middle)
}

/**
 * The library's front teeth show 6 mm of crown, real ones about 10. Teeth grow from their roots, further at the
 * front, and the edge of the gum steps back a little. Both rows move down until the upper one ends below the lip.
 */
function grow(points: Float64Array, { gums, teeth }: { gums: number[]; teeth: Tooth[] }): void {
  const y = (v: number) => points[v * 3 + 1]
  const z = (v: number) => points[v * 3 + 2]
  const foremost = Math.max(...teeth.map((t) => t.front))
  const share = (front: number) => 1 - smoothstep(0.004, 0.028, foremost - front)
  for (const v of gums) {
    let near = teeth[0]
    let least = Infinity
    for (const t of teeth) for (const o of t.list) {
      const d = Math.hypot(points[v * 3] - points[o * 3], y(v) - y(o), z(v) - z(o))
      if (d < least) [least, near] = [d, t]
    }
    // only the edge that lies on a crown
    points[v * 3 + 1] += (near.upper ? 0.0016 : -0.0013) * share(near.front) * (1 - smoothstep(0.0015, 0.006, least))
  }
  for (const t of teeth) {
    const longer = 1 + (t.upper ? 0.25 : 0.06) * share(t.front)
    const from = t.upper ? t.high : t.low
    for (const v of t.list) points[v * 3 + 1] = from + (y(v) - from) * longer
  }
  for (let v = 0; v < points.length / 3; v++) points[v * 3 + 1] -= 0.0028
}

/** Place along the row from the middle of the tooth, and height above the biting edge, for each of its vertices. */
function flat(points: ArrayLike<number>, t: Tooth, list: number[]): { u: number[]; e: number[]; edge: number } {
  const sign = t.upper ? 1 : -1
  const u = list.map((v) => (points[v * 3] - t.x) * t.along[0] + (points[v * 3 + 2] - t.z) * t.along[1])
  const y = list.map((v) => sign * points[v * 3 + 1])
  const edge = Math.min(...y)
  return { u, e: y.map((v) => v - edge), edge }
}

/** Heights of the outline of the biting edge: the lower side of the hull around a tooth, seen from the front. */
function outline(u: number[], e: number[]): (at: number) => number {
  const order = u.map((_, i) => i).sort((a, b) => u[a] - u[b] || e[a] - e[b])
  const hull: number[] = []
  for (const i of order) {
    while (hull.length > 1) {
      const [a, b] = hull.slice(-2)
      if ((u[b] - u[a]) * (e[i] - e[a]) - (e[b] - e[a]) * (u[i] - u[a]) > 0) break
      hull.pop()
    }
    hull.push(i)
  }
  return (at) => {
    let k = 1
    while (k < hull.length - 1 && u[hull[k]] < at) k++
    const [a, b] = [hull[k - 1], hull[k]]
    return e[a] + ((e[b] - e[a]) * (at - u[a])) / (u[b] - u[a] || 1)
  }
}

export function naturalTeeth(source: Float64Array, faces: number[][]): Teeth {
  const old = source.slice()
  arch(old, sorted(source, faces))
  const rows = sorted(old, faces)
  const { gums, teeth } = rows
  grow(old, rows)

  // gums keep their vertices, crowns get new ones
  const number = new Map(gums.map((v, i) => [v, i]))
  const points = gums.flatMap((v) => [old[v * 3], old[v * 3 + 1], old[v * 3 + 2]])
  const parent = [...gums]
  const quads = faces.filter((f) => number.has(f[0])).flatMap((f) => f.map((v) => number.get(v)!))
  const tint = gums.flatMap(() => [255, 255, 255, 0])
  /** Upper or lower jaw, for each quad. */
  const upperOf: boolean[] = []
  const middle = teeth.reduce((sum, t) => sum + (t.upper ? Math.min(...t.list.map((v) => old[v * 3 + 1])) : Math.max(...t.list.map((v) => old[v * 3 + 1]))), 0) / teeth.length
  for (let q = 0; q < quads.length; q += 4) upperOf.push(quads.slice(q, q + 4).reduce((sum, v) => sum + points[v * 3 + 1], 0) / 4 > middle)

  for (const t of teeth) {
    const kind = t.upper ? 'upper' : 'lower'
    const sign = t.upper ? 1 : -1
    const k = Math.min(t.rank, 4) - 1
    const before = flat(old, t, t.list)
    const rim = outline(before.u, before.e)
    const crown = Float64Array.from(t.list.flatMap((v) => [old[v * 3], old[v * 3 + 1], old[v * 3 + 2]]))
    if (t.rank <= 4)
      t.list.forEach((_, i) => {
        const rise = rim(before.u[i])
        crown[i * 3 + 1] -= sign * rise * (1 - SLANT[kind][k]) * (1 - smoothstep(0, FULLER, before.e[i] - rise))
      })

    const own = new Map(t.list.map((v, i) => [v, i]))
    const fine = subdivideQuads(faces.filter((f) => own.has(f[0])).flatMap((f) => f.map((v) => own.get(v)!)), t.list.length)
    const smooth = applyStencil(fine.stencil, crown, 3)
    const all = Array.from({ length: smooth.length / 3 }, (_, i) => i)
    // smoothing takes a little off every side
    const after = flat(smooth, t, all)
    const width = (u: number[]) => Math.max(...u) - Math.min(...u)
    const wider = (width(before.u) / width(after.u)) * TOUCHING
    const tall = Math.max(...before.e)
    const longer = tall / Math.max(...after.e)
    const first = points.length / 3
    all.forEach((i) => {
      const e = after.e[i] * longer
      const more = after.u[i] * (wider * (t.rank < 4 ? 1 + NECKS[kind] * smoothstep(0.003, 0.0085, e) : 1) - 1)
      points.push(smooth[i * 3] + more * t.along[0], sign * (before.edge + e), smooth[i * 3 + 2] + more * t.along[1])
      let best = fine.stencil.start[i]
      for (let s = best; s < fine.stencil.start[i + 1]; s++) if (fine.stencil.weight[s] > fine.stencil.weight[best]) best = s
      parent.push(t.list[fine.stencil.index[best]])
      const up = e / CROWN[kind]
      const neck = smoothstep(0.45, 1, up)
      const edge = (t.rank < 3 ? 1 : 0.3) * (1 - smoothstep(0, 0.24, up))
      const level = 1 + 0.025 * Math.sin(t.rank * 12.9 + (t.upper ? 0 : 5) + (t.x > 0 ? 2 : 0))
      tint.push(...[0, 1, 2].map((c) => byte((BODY[c] * (1 - neck) * (1 - edge) + NECK[c] * neck + EDGE[c] * edge) * DEEPER[k][c] * level)), 255)
    })
    for (let q = 0; q < fine.quads.length; q += 4) {
      quads.push(...Array.from(fine.quads.slice(q, q + 4), (v) => first + v))
      upperOf.push(t.upper)
    }
  }
  const out = Float64Array.from(points)
  return { points: out, quads, parent, tint: Uint8Array.from(tint), open: openness(out, quads, upperOf) }
}

/** The share of the light from all sides that reaches each point past the teeth and gums of its own jaw. */
function openness(points: Float64Array, quads: number[], upperOf: boolean[]): Uint8Array {
  const tris: number[] = []
  const side: boolean[] = []
  for (let q = 0; q < quads.length; q += 4) {
    const [a, b, c, d] = quads.slice(q, q + 4)
    tris.push(a, b, c, a, c, d)
    side.push(upperOf[q / 4], upperOf[q / 4])
  }
  const normals = vertexNormals(Float32Array.from(points), tris)
  const open = new Uint8Array(points.length / 3)
  for (const upper of [true, false]) {
    const index = tris.filter((_, i) => side[(i / 3) | 0] === upper)
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(Float32Array.from(points), 3))
    geometry.setIndex(index)
    const tree = new MeshBVH(geometry)
    const ray = new Ray(new Vector3(), new Vector3())
    for (const v of new Set(index)) {
      const n = new Vector3(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2])
      const s = new Vector3(Math.abs(n.x) < 0.8 ? 1 : 0, Math.abs(n.x) < 0.8 ? 0 : 1, 0).cross(n).normalize()
      const t = n.clone().cross(s)
      ray.origin.set(points[v * 3], points[v * 3 + 1], points[v * 3 + 2]).addScaledVector(n, 0.00012)
      let free = 0
      for (let i = 0; i < RAYS; i++) {
        // directions that count by their angle to the surface
        const r = Math.sqrt((i + 0.5) / RAYS)
        const a = i * 2.39996
        ray.direction.set(0, 0, 0).addScaledVector(n, Math.sqrt(1 - r * r)).addScaledVector(s, r * Math.cos(a)).addScaledVector(t, r * Math.sin(a))
        const hit = tree.raycastFirst(ray, DoubleSide)
        free += hit ? Math.min(1, hit.distance / FAR) ** 2 : 1
      }
      open[v] = byte(free / RAYS)
    }
  }
  return open
}
