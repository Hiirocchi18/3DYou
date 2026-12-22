/**
 * Mesh routines on plain typed arrays. Positions are packed xyz in metres, Y up, the avatar facing +Z
 * with its own left side at +X. Triangles are counter-clockwise seen from outside.
 */

/** Area-weighted vertex normals. */
export function vertexNormals(positions: Float32Array, indices: ArrayLike<number>, out: Float32Array = new Float32Array(positions.length)): Float32Array {
  out.fill(0)
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3
    const b = indices[i + 1] * 3
    const c = indices[i + 2] * 3
    const ux = positions[b] - positions[a]
    const uy = positions[b + 1] - positions[a + 1]
    const uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a]
    const vy = positions[c + 1] - positions[a + 1]
    const vz = positions[c + 2] - positions[a + 2]
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    out[a] += nx
    out[a + 1] += ny
    out[a + 2] += nz
    out[b] += nx
    out[b + 1] += ny
    out[b + 2] += nz
    out[c] += nx
    out[c + 1] += ny
    out[c + 2] += nz
  }
  normalizeAll(out)
  return out
}

export function normalizeAll(v: Float32Array): void {
  for (let i = 0; i < v.length; i += 3) {
    const l = Math.hypot(v[i], v[i + 1], v[i + 2])
    if (l > 1e-20) {
      v[i] /= l
      v[i + 1] /= l
      v[i + 2] /= l
    } else {
      v[i] = 0
      v[i + 1] = 1
      v[i + 2] = 0
    }
  }
}

/** Splits quads (a, b, c, d) into triangles (a, b, c) and (a, c, d). */
export function triangulate(quads: ArrayLike<number>): Uint32Array {
  const out = new Uint32Array((quads.length / 4) * 6)
  for (let q = 0, o = 0; q < quads.length; q += 4) {
    out[o++] = quads[q]
    out[o++] = quads[q + 1]
    out[o++] = quads[q + 2]
    out[o++] = quads[q]
    out[o++] = quads[q + 2]
    out[o++] = quads[q + 3]
  }
  return out
}

/** Compressed neighbour lists: neighbours of v are list[start[v] .. start[v + 1]]. */
export interface Adjacency {
  start: Uint32Array
  list: Uint32Array
}

/** One-ring neighbours. The stride is the polygon size (3 for triangles, 4 for quads). */
export function buildAdjacency(faces: ArrayLike<number>, vertexCount: number, stride: 3 | 4 = 3): Adjacency {
  const sets: number[][] = Array.from({ length: vertexCount }, () => [])
  const link = (a: number, b: number) => {
    if (a !== b && !sets[a].includes(b)) sets[a].push(b)
  }
  for (let f = 0; f < faces.length; f += stride) {
    for (let k = 0; k < stride; k++) {
      const a = faces[f + k]
      const b = faces[f + ((k + 1) % stride)]
      link(a, b)
      link(b, a)
    }
  }
  const start = new Uint32Array(vertexCount + 1)
  for (let v = 0; v < vertexCount; v++) start[v + 1] = start[v] + sets[v].length
  const list = new Uint32Array(start[vertexCount])
  for (let v = 0; v < vertexCount; v++) list.set(sets[v], start[v])
  return { start, list }
}

/**
 * Relaxes per-vertex values towards the mean of their neighbours. The optional mask (0..1) limits how
 * far each vertex may move, so masked borders stay fixed. Works in place on any component count.
 */
export function smoothValues(values: Float32Array, components: number, adj: Adjacency, iterations: number, amount = 0.5, mask?: ArrayLike<number>): void {
  const n = values.length / components
  const next = new Float32Array(values.length)
  for (let it = 0; it < iterations; it++) {
    for (let v = 0; v < n; v++) {
      const from = adj.start[v]
      const to = adj.start[v + 1]
      const k = (mask ? mask[v] : 1) * amount
      for (let c = 0; c < components; c++) {
        const here = values[v * components + c]
        if (to === from || k === 0) {
          next[v * components + c] = here
          continue
        }
        let sum = 0
        for (let j = from; j < to; j++) sum += values[adj.list[j] * components + c]
        next[v * components + c] = here + (sum / (to - from) - here) * k
      }
    }
    values.set(next)
  }
}

/** Sparse linear map from source vertices to output vertices, stored row by row. */
export interface Stencil {
  start: Uint32Array
  index: Uint32Array
  weight: Float32Array
}

export function applyStencil(stencil: Stencil, source: ArrayLike<number>, components: number, out: Float32Array = new Float32Array((stencil.start.length - 1) * components)): Float32Array {
  const rows = stencil.start.length - 1
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < components; c++) {
      let sum = 0
      for (let k = stencil.start[r]; k < stencil.start[r + 1]; k++) sum += stencil.weight[k] * source[stencil.index[k] * components + c]
      out[r * components + c] = sum
    }
  }
  return out
}

export interface Subdivision {
  /** Maps coarse vertex values to fine vertex values. Fine order: coarse vertices, edges, faces. */
  stencil: Stencil
  /** Child quads. Child k of face f is quad f * 4 + k and starts at corner k of the parent. */
  quads: Uint32Array
}

/**
 * One level of subdivision of a quad mesh. "smooth" applies the Catmull-Clark rules (sharp borders);
 * "linear" only inserts midpoints, which is what texture coordinates need.
 */
export function subdivideQuads(quads: ArrayLike<number>, vertexCount: number, mode: 'smooth' | 'linear' = 'smooth'): Subdivision {
  const faceCount = quads.length / 4
  const edgeIds = new Map<number, number>()
  const edges: { a: number; b: number; f0: number; f1: number }[] = []
  const faceEdges = new Uint32Array(quads.length)
  for (let f = 0; f < faceCount; f++) {
    for (let k = 0; k < 4; k++) {
      const a = quads[f * 4 + k]
      const b = quads[f * 4 + ((k + 1) % 4)]
      const key = Math.min(a, b) * vertexCount + Math.max(a, b)
      let id = edgeIds.get(key)
      if (id === undefined) {
        id = edges.length
        edgeIds.set(key, id)
        edges.push({ a, b, f0: f, f1: -1 })
      } else if (edges[id].f1 < 0) {
        edges[id].f1 = f
      }
      faceEdges[f * 4 + k] = id
    }
  }
  const vertexFaces: number[][] = Array.from({ length: vertexCount }, () => [])
  const vertexEdges: number[][] = Array.from({ length: vertexCount }, () => [])
  for (let f = 0; f < faceCount; f++) for (let k = 0; k < 4; k++) vertexFaces[quads[f * 4 + k]].push(f)
  edges.forEach((e, id) => {
    vertexEdges[e.a].push(id)
    vertexEdges[e.b].push(id)
  })

  const start: number[] = [0]
  const index: number[] = []
  const weight: number[] = []
  let row = new Map<number, number>()
  const add = (v: number, w: number) => row.set(v, (row.get(v) ?? 0) + w)
  const close = () => {
    for (const [v, w] of row) {
      index.push(v)
      weight.push(w)
    }
    start.push(index.length)
    row = new Map()
  }

  for (let v = 0; v < vertexCount; v++) {
    const n = vertexFaces[v].length
    const border = vertexEdges[v].filter((e) => edges[e].f1 < 0)
    if (mode === 'linear' || n === 0) {
      add(v, 1)
    } else if (border.length > 0) {
      add(v, border.length === 2 ? 0.75 : 1)
      if (border.length === 2) for (const e of border) add(edges[e].a === v ? edges[e].b : edges[e].a, 0.125)
    } else {
      add(v, (n - 3) / n)
      for (const f of vertexFaces[v]) for (let k = 0; k < 4; k++) add(quads[f * 4 + k], 1 / (4 * n * n))
      for (const e of vertexEdges[v]) {
        add(v, 1 / (n * n))
        add(edges[e].a === v ? edges[e].b : edges[e].a, 1 / (n * n))
      }
    }
    close()
  }
  for (const e of edges) {
    if (mode === 'linear' || e.f1 < 0) {
      add(e.a, 0.5)
      add(e.b, 0.5)
    } else {
      add(e.a, 0.25)
      add(e.b, 0.25)
      for (const f of [e.f0, e.f1]) for (let k = 0; k < 4; k++) add(quads[f * 4 + k], 1 / 16)
    }
    close()
  }
  for (let f = 0; f < faceCount; f++) {
    for (let k = 0; k < 4; k++) add(quads[f * 4 + k], 0.25)
    close()
  }

  const out = new Uint32Array(faceCount * 16)
  for (let f = 0; f < faceCount; f++) {
    const centre = vertexCount + edges.length + f
    for (let k = 0; k < 4; k++) {
      const o = (f * 4 + k) * 4
      out[o] = quads[f * 4 + k]
      out[o + 1] = vertexCount + faceEdges[f * 4 + k]
      out[o + 2] = centre
      out[o + 3] = vertexCount + faceEdges[f * 4 + ((k + 3) % 4)]
    }
  }
  return {
    stencil: { start: Uint32Array.from(start), index: Uint32Array.from(index), weight: Float32Array.from(weight) },
    quads: out,
  }
}

/** Unique (position, uv) pairs: the vertices a GPU needs when a mesh has texture seams. */
export interface Wedges {
  positionOf: Uint32Array
  uvOf: Uint32Array
  faces: Uint32Array
}

export function splitWedges(positionFaces: ArrayLike<number>, uvFaces: ArrayLike<number>, uvCount: number): Wedges {
  const ids = new Map<number, number>()
  const positionOf: number[] = []
  const uvOf: number[] = []
  const faces = new Uint32Array(positionFaces.length)
  for (let i = 0; i < positionFaces.length; i++) {
    const key = positionFaces[i] * uvCount + uvFaces[i]
    let id = ids.get(key)
    if (id === undefined) {
      id = positionOf.length
      ids.set(key, id)
      positionOf.push(positionFaces[i])
      uvOf.push(uvFaces[i])
    }
    faces[i] = id
  }
  return { positionOf: Uint32Array.from(positionOf), uvOf: Uint32Array.from(uvOf), faces }
}

/**
 * Linear blend skinning. Matrices are 16 floats per joint, column-major (three.js order), already
 * multiplied by the inverse bind matrices. Four influences per vertex.
 */
export function skinPositions(positions: Float32Array, joints: ArrayLike<number>, weights: ArrayLike<number>, matrices: ArrayLike<number>, out: Float32Array = new Float32Array(positions.length)): Float32Array {
  for (let v = 0, n = positions.length / 3; v < n; v++) {
    const x = positions[v * 3]
    const y = positions[v * 3 + 1]
    const z = positions[v * 3 + 2]
    let ox = 0
    let oy = 0
    let oz = 0
    for (let k = 0; k < 4; k++) {
      const w = weights[v * 4 + k]
      if (w === 0) continue
      const m = joints[v * 4 + k] * 16
      ox += w * (matrices[m] * x + matrices[m + 4] * y + matrices[m + 8] * z + matrices[m + 12])
      oy += w * (matrices[m + 1] * x + matrices[m + 5] * y + matrices[m + 9] * z + matrices[m + 13])
      oz += w * (matrices[m + 2] * x + matrices[m + 6] * y + matrices[m + 10] * z + matrices[m + 14])
    }
    out[v * 3] = ox
    out[v * 3 + 1] = oy
    out[v * 3 + 2] = oz
  }
  return out
}

/** Barycentric weights of the point on triangle abc closest to p. Returns the squared distance. */
export function closestOnTriangle(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  bary: Float64Array | number[],
): number {
  const abx = bx - ax, aby = by - ay, abz = bz - az
  const acx = cx - ax, acy = cy - ay, acz = cz - az
  const apx = px - ax, apy = py - ay, apz = pz - az
  const d1 = abx * apx + aby * apy + abz * apz
  const d2 = acx * apx + acy * apy + acz * apz
  let u = 1
  let v = 0
  let w = 0
  if (!(d1 <= 0 && d2 <= 0)) {
    const bpx = px - bx, bpy = py - by, bpz = pz - bz
    const d3 = abx * bpx + aby * bpy + abz * bpz
    const d4 = acx * bpx + acy * bpy + acz * bpz
    const cpx = px - cx, cpy = py - cy, cpz = pz - cz
    const d5 = abx * cpx + aby * cpy + abz * cpz
    const d6 = acx * cpx + acy * cpy + acz * cpz
    const vc = d1 * d4 - d3 * d2
    const vb = d5 * d2 - d1 * d6
    const va = d3 * d6 - d5 * d4
    if (d3 >= 0 && d4 <= d3) {
      u = 0
      v = 1
    } else if (d6 >= 0 && d5 <= d6) {
      u = 0
      w = 1
    } else if (vc <= 0 && d1 >= 0 && d3 <= 0) {
      v = d1 / (d1 - d3)
      u = 1 - v
    } else if (vb <= 0 && d2 >= 0 && d6 <= 0) {
      w = d2 / (d2 - d6)
      u = 1 - w
    } else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      w = (d4 - d3) / (d4 - d3 + (d5 - d6))
      v = 1 - w
      u = 0
    } else {
      const s = 1 / (va + vb + vc)
      v = vb * s
      w = vc * s
      u = 1 - v - w
    }
  }
  bary[0] = u
  bary[1] = v
  bary[2] = w
  const dx = px - (u * ax + v * bx + w * cx)
  const dy = py - (u * ay + v * by + w * cy)
  const dz = pz - (u * az + v * bz + w * cz)
  return dx * dx + dy * dy + dz * dz
}
