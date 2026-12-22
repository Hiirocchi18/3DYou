/**
 * Cuts the plain tank top and shorts every avatar wears from MakeHuman's "tights" helper surface. The cut
 * runs on the subdivided surface along smooth hem curves; each new vertex lies on an edge between two
 * existing ones, so the garment follows every body shape and pose without extra data.
 */
import { applyStencil, subdivideQuads, triangulate } from '@/core/mesh'
import type { Joints } from '@/body/skeleton'

export interface BaseLayer {
  /** Vertex = lerp(A, B, T) over the subdivided tights. */
  a: Uint16Array<ArrayBuffer>
  b: Uint16Array<ArrayBuffer>
  t: Uint8Array<ArrayBuffer>
  tris: Uint16Array<ArrayBuffer>
  /** Per triangle: 1 tank, 0 shorts. */
  part: Uint8Array<ArrayBuffer>
  /** Per body quad: 1 hidden below the tank, 2 hidden below the shorts. */
  hidden: Uint8Array<ArrayBuffer>
}

/** Signed distance to the garment edge in metres, positive inside. */
function coverage(x: number, y: number, z: number, j: Joints): number {
  const ax = Math.abs(x)
  let f = Infinity
  for (const s of ['l', 'r'] as const) {
    const hip = j[`thigh_${s}`]
    const knee = j[`calf_${s}`]
    if (Math.sign(x) !== Math.sign(hip[0]) && ax > 1e-5) continue
    const d = [knee[0] - hip[0], knee[1] - hip[1], knee[2] - hip[2]]
    const length = Math.hypot(d[0], d[1], d[2])
    const along = ((x - hip[0]) * d[0] + (y - hip[1]) * d[1] + (z - hip[2]) * d[2]) / length
    f = Math.min(f, 0.45 * length - along)
  }
  const shoulder = j.upperarm_l
  const neck = j.neck_01
  // armhole: a line in the frontal plane from the strap to below the armpit
  const strap = [shoulder[0] * 0.7, shoulder[1] + 0.045]
  const pit = [shoulder[0] * 0.98, shoulder[1] - 0.105]
  const e = [pit[0] - strap[0], pit[1] - strap[1]]
  const l = Math.hypot(e[0], e[1])
  f = Math.min(f, ((ax - strap[0]) * e[1] - (y - strap[1]) * e[0]) / l)
  // neckline: a scoop, deeper in front
  const front = Math.min(1, Math.max(0, (z - neck[2] + 0.035) / 0.09))
  const u = Math.min(1.4, ax / (shoulder[0] * 0.52))
  return Math.min(f, neck[1] + 0.03 - (0.055 + 0.105 * front) * (1 - u ** 2.4) - y)
}

export function cutBaseLayer(base: Float32Array, joints: Joints, tights: number[], bodyQuads: number[], bodyVerts: number): BaseLayer {
  const hd = subdivideQuads(tights, base.length / 3)
  const p = applyStencil(hd.stencil, base, 3)
  const count = p.length / 3
  const used = new Uint8Array(count)
  for (const v of hd.quads) used[v] = 1
  const field = new Float32Array(count).fill(-9)
  for (let v = 0; v < count; v++) if (used[v]) field[v] = coverage(p[v * 3], p[v * 3 + 1], p[v * 3 + 2], joints)

  const ids = new Map<number, number>()
  const a: number[] = []
  const b: number[] = []
  const t: number[] = []
  const vertex = (i: number, j: number, at: number) => {
    const lo = Math.min(i, j)
    const hi = Math.max(i, j)
    const key = lo * count + hi
    let id = ids.get(key)
    if (id === undefined) {
      id = a.length
      ids.set(key, id)
      a.push(lo)
      b.push(hi)
      t.push(Math.round((lo === hi ? 0 : i === lo ? at : 1 - at) * 255))
    }
    return id
  }
  const tris: number[] = []
  const part: number[] = []
  const waist = joints.spine_01[1] + 0.035
  const all = triangulate(hd.quads)
  for (let i = 0; i < all.length; i += 3) {
    const tri = [all[i], all[i + 1], all[i + 2]]
    const poly: number[] = []
    for (let k = 0; k < 3; k++) {
      const v = tri[k]
      const w = tri[(k + 1) % 3]
      if (field[v] > 0) poly.push(vertex(v, v, 0))
      if (field[v] > 0 !== field[w] > 0) poly.push(vertex(v, w, field[v] / (field[v] - field[w])))
    }
    const y = (p[tri[0] * 3 + 1] + p[tri[1] * 3 + 1] + p[tri[2] * 3 + 1]) / 3
    for (let k = 1; k + 1 < poly.length; k++) {
      if (poly[0] === poly[k] || poly[k] === poly[k + 1] || poly[0] === poly[k + 1]) continue
      tris.push(poly[0], poly[k], poly[k + 1])
      part.push(y > waist ? 1 : 0)
    }
  }

  // body faces well inside the cloth are hidden, so nothing can show through it
  const near = new Float32Array(bodyVerts).fill(-9)
  const surface: number[] = []
  for (let v = 0; v < count; v++) if (used[v]) surface.push(v)
  for (let v = 0; v < bodyVerts; v++) {
    let best = 0.06 ** 2
    for (const s of surface) {
      const d = (p[s * 3] - base[v * 3]) ** 2 + (p[s * 3 + 1] - base[v * 3 + 1]) ** 2 + (p[s * 3 + 2] - base[v * 3 + 2]) ** 2
      if (d < best) {
        best = d
        near[v] = field[s]
      }
    }
  }
  const hidden = new Uint8Array(bodyQuads.length / 4)
  for (let q = 0; q < hidden.length; q++) {
    const v = bodyQuads.slice(q * 4, q * 4 + 4)
    if (Math.min(...v.map((i) => near[i])) < 0.028) continue
    hidden[q] = v.reduce((s, i) => s + base[i * 3 + 1], 0) / 4 > waist ? 1 : 2
  }
  return { a: Uint16Array.from(a), b: Uint16Array.from(b), t: Uint8Array.from(t), tris: Uint16Array.from(tris), part: Uint8Array.from(part), hidden }
}
