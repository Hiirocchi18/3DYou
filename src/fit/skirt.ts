/**
 * Skirts, dresses and long tops hang across both legs, so they get a shape of their own: a tube that takes over from
 * the second skin just above the crotch. It starts as cloth hanging from the hips, is brought to the outline and the
 * folds of the photo, never cuts into the legs, and ends exactly at the hem.
 */
import type { BodyModel } from '@/body/BodyModel'
import { samplePlane, type Plane } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { triangulate, vertexNormals } from '@/core/mesh'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'
import { contactTree, type ContactTree } from '@/wardrobe/tree'
import { settleOn, type ClothFit } from './cloth'
import { edgesOf } from './edges'
import { linkOutline, signedDistance, targetOf } from './evidence'
import { skinPoints } from './human'
import { unpose } from './patch'
import { spreadValues } from './register'
import { joinSkirt, LEG_L, LEG_R, TRUNK, type Shell } from './shell'
import { TORSO, type Worn } from './worn'

/** Height above the crotch where the tube begins, in metres. */
const ABOVE = 0.055
/** What is worn below it reaches this far up from the crotch, as a share of the crotch's height. */
const WAIST = 0.27
/** Rough size of the faces, in metres. */
const CELL = 0.008
/** Smallest distance between the legs and the cloth. */
const ROOM = 0.004
const TURNS = 72
/** Length below the seam over which the tube takes the width of the photo, in metres. */
const BLEND = 0.1
/** Share of the way around within which cloth that spans both legs takes part in the movement of either. */
const GAP = 0.14

export interface SkirtInput {
  model: BodyModel
  shell: Shell
  cloth: ClothFit
  /** The smooth body and the cloth around it at rest, one point per point of the shell. */
  body: Float32Array
  outer: Float32Array
  /** Base vertices at rest. */
  rest: Float32Array
  matrices: Float32Array
  worn: Worn
  /** Camera for the pixels of the view. */
  camera: PhotoCamera
  /** Share of each pixel that shows the garment, and its lowest point at rest in metres. */
  share: Plane
  hem: number
  /** A coat is cut level: where its front hides behind something it still reaches as far down as elsewhere. */
  level?: boolean
  /** The skirt or dress over which it hangs. */
  under?: SkirtFit | null
}

export interface SkirtFit {
  shell: Shell
  body: Float32Array
  outer: Float32Array
  /** Camera-space points. */
  points: Float32Array
  /** Height at rest where the tube begins. */
  from: number
}

export function fitSkirt(input: SkirtInput): SkirtFit | null {
  const { model, shell, cloth, body, outer, rest, matrices, worn, camera, share, under } = input
  const level = shell.crotch + ABOVE
  const heightOf = (t: number) => {
    const q = (t >> 1) * 4
    return (body[shell.quads[q] * 3 + 1] + body[shell.quads[q + 1] * 3 + 1] + body[shell.quads[q + 2] * 3 + 1] + body[shell.quads[q + 3] * 3 + 1]) / 4
  }
  const kept = Uint8Array.from(shell.partOf, (p, t) => (p === TRUNK && heightOf(t) > level ? 1 : 0))
  const loop = edgeLoop(shell, kept)
  if (loop.length < 40) return null

  // the way around: an angle about a fixed axis, 0 at the back
  const [cx, cz] = middleOf(loop, body)
  const turnOf = (x: number, z: number) => Math.atan2(cx - x, cz - z)
  const angles = unwrapped(loop.map((v) => turnOf(outer[v * 3], outer[v * 3 + 2])))
  const way = Math.sign(angles[loop.length] - angles[0])
  if (Math.abs(Math.abs(angles[loop.length] - angles[0]) - 2 * Math.PI) > 0.5) return null

  const low = Math.max(0.02, input.hem - 0.07)
  const bare = hull(body, shell, low, level + 0.02, cx, cz)
  const skirt = under && hull(under.outer, under.shell, low, level + 0.02, cx, cz)
  const legs = skirt ? (angle: number, y: number) => Math.max(bare(angle, y), skirt(angle, y)) : bare
  const girth = loop.reduce((s, v, i) => s + Math.hypot(outer[v * 3] - outer[loop[(i + 1) % loop.length] * 3], outer[v * 3 + 2] - outer[loop[(i + 1) % loop.length] * 3 + 2]), 0)
  const columns = clamp(Math.round(girth / CELL), 90, 200)
  const rows = Math.max(4, Math.round((level - low) / CELL))
  const radius = loop.map((v) => Math.hypot(outer[v * 3] - cx, outer[v * 3 + 2] - cz))
  const top = (angle: number) => alongLoop(angles, angle, way, (i) => [radius[i], outer[loop[i] * 3 + 1]])

  // cloth hanging straight down from the widest point above
  const count = loop.length + columns * (rows + 1)
  const points = new Float32Array(count * 3)
  loop.forEach((v, i) => points.set(outer.subarray(v * 3, v * 3 + 3), i * 3))
  const at = (row: number, column: number) => loop.length + row * columns + (((column % columns) + columns) % columns)
  for (let k = 0; k < columns; k++) {
    const angle = angles[0] + way * ((k + 0.5) / columns) * 2 * Math.PI
    const [r0, y0] = top(angle)
    let r = r0
    for (let j = 0; j <= rows; j++) {
      const y = lerp(y0 - 0.6 * CELL, low, j / rows)
      r = Math.max(r, legs(angle, y) + ROOM)
      points.set([cx - Math.sin(angle) * r, y, cz - Math.cos(angle) * r], at(j, k) * 3)
    }
  }
  const faces = weave(angles, loop.length, columns, rows, way, at)
  const quads = Uint32Array.from(faces.flatMap((f) => [f[0], f[1], f[2], f[3] ?? f[2]]))
  const triangles = trianglesOf(faces)
  const skin = skinOf(model, rest, points, shell, loop, level, columns, (i) => Math.hypot(points[i * 3] - cx, points[i * 3 + 2] - cz) - legs(turnOf(points[i * 3], points[i * 3 + 2]), points[i * 3 + 1]))

  // to the outline of the garment, and then to its folds
  const garment = (x: number, y: number) => samplePlane(share, x, y)
  // a sleeve of the same dress beside the hip says nothing about its width
  const outline = cloth.outline.filter((p) => p.material >> 3 === TORSO && garment(p.x - p.nx * 5, p.y - p.ny * 5) > 0.5)
  const start = skinPoints(points, skin.bones, skin.weights, matrices, new Float32Array(count * 3))
  const net = edgesOf(quads, start, count)
  const normals = vertexNormals(start, triangles)
  const sum = new Float32Array(count)
  const weight = new Float32Array(count)
  for (const l of linkOutline(outline, camera, start, normals, triangles, 0.25, (_, v) => v >= loop.length)) {
    const turn = l.nx * normals[l.vertex * 3] + l.ny * normals[l.vertex * 3 + 1] + l.nz * normals[l.vertex * 3 + 2]
    sum[l.vertex] += clamp(l.gap / Math.max(0.5, turn), -0.2, 0.25)
    weight[l.vertex]++
  }
  const known = sum.map((h, i) => (i < loop.length ? 0 : weight[i] ? h / weight[i] : 0))
  const ease = spreadValues(net, known, weight.map((w, i) => (i < loop.length ? 40 : 6 * w) * net.area[i]), 0.06, 0, 0.004)
  // the waist above stays where it is, so the width has to come gently below it, or the cloth folds over the seam
  const near = ease.map((e, i) => (i < loop.length ? 0 : e * smoothstep(0, BLEND, (Math.floor((i - loop.length) / columns) + 0.6) * CELL)))
  const eased = start.map((v, i) => v + normals[i] * near[(i / 3) | 0])
  const minimum = (at: Float32Array) => clear(at, points, skin, matrices, loop.length, legs, turnOf, cx, cz)
  const trust: Plane = { ...share, data: share.data.map((s, i) => (worn.carried[i] ? 0 : s * worn.mask.data[i])) }
  const free = net.area.map((a, i) => (i < loop.length ? a * 60 : a * 0.02))
  // the edge of a bag in front of it is not the edge of the skirt: pulled back to it, the cloth would have a notch there
  const within = signedDistance(behindThings(worn.mask, worn.carried))
  const settled = settleOn({ camera, outline, signed: within, within: cloth.within, triangles, net, bones: skin.bones, weights: skin.weights, hold: free, inside: points.filter((_, i) => i % 3 === 1).map((y) => (y > input.hem ? 1 : 0)) }, minimum(eased), targetOf(cloth.surface, trust, 0.008), [[0.03, 0.12, 0.1], [0.012, 0.09, 0.05], [0.006, 0.06, 0.03]])
  const clean = over(minimum(taut(settled, shell, cloth.body, loop.length, columns)), shell, cloth.body, loop.length, columns)
  const shaped = under ? over(clean, under.shell, under.points, loop.length, columns) : clean
  shaped.set(start.subarray(0, loop.length * 3))

  // the part above the hem
  const hem = hemOf(shaped, triangles, columns, rows, camera, share, worn, at, input.level)
  const flat = unpose(shaped, skin.bones, skin.weights, matrices)
  const own = columns * (rows + 1)
  const final = { rest: new Float32Array(own * 3), posed: new Float32Array(own * 3), bones: new Uint16Array(own * 4), weights: new Float32Array(own * 4), ids: new Uint16Array(own * 3), shares: new Float32Array(own * 3) }
  for (let j = 0; j <= rows; j++)
    for (let k = 0; k < columns; k++) {
      const i = j * columns + k
      // rows spread evenly down to the hem
      const place = (j / rows) * Math.max(1, hem[k])
      const row = Math.min(rows - 1, Math.floor(place))
      const t = place - row
      const [a, b] = [at(row, k), at(row + 1, k)]
      for (let c = 0; c < 3; c++) {
        final.rest[i * 3 + c] = lerp(flat[a * 3 + c], flat[b * 3 + c], t)
        final.posed[i * 3 + c] = lerp(shaped[a * 3 + c], shaped[b * 3 + c], t)
        final.ids[i * 3 + c] = skin.ids[(t < 0.5 ? a : b) * 3 + c]
        final.shares[i * 3 + c] = skin.shares[(t < 0.5 ? a : b) * 3 + c]
      }
      for (let c = 0; c < 4; c++) {
        final.bones[i * 4 + c] = skin.bones[(t < 0.5 ? a : b) * 4 + c]
        final.weights[i * 4 + c] = skin.weights[(t < 0.5 ? a : b) * 4 + c]
      }
    }
  const { uv, uvFaces } = layoutOf(angles, loop, columns, rows, girth, final.rest, outer, faces)
  const place = (i: number) => (i < loop.length ? loop[i] : shell.count + i - loop.length)
  const waist = shell.crotch * (1 + WAIST)
  const joined = joinSkirt(shell, (t) => kept[t] > 0, (t) => heightOf(t) < waist, { points: own, faces: faces.map((f) => f.map(place)), bones: final.bones, weights: final.weights, binding: { ids: final.ids, weights: final.shares }, uv, uvFaces })

  // legs and seat below the skirt lie on the body
  const n = joined.shell.count
  const out = { body: new Float32Array(n * 3), outer: new Float32Array(n * 3), points: new Float32Array(n * 3) }
  const heights = new Float32Array(columns)
  for (let k = 0; k < columns; k++) heights[k] = final.rest[(rows * columns + k) * 3 + 1]
  const hemAt = (x: number, z: number) => {
    const t = (((turnOf(x, z) - angles[0]) * way) / (2 * Math.PI) + 2) % 1
    return heights[Math.min(columns - 1, Math.floor(t * columns))]
  }
  joined.from.forEach((v, i) => {
    if (v < 0) {
      const o = (i - shell.count) * 3
      for (let c = 0; c < 3; c++) {
        out.body[i * 3 + c] = out.outer[i * 3 + c] = final.rest[o + c]
        out.points[i * 3 + c] = final.posed[o + c]
      }
      return
    }
    const covered = joined.inner[i] ? smoothstep(-0.02, 0.01, body[v * 3 + 1] - hemAt(body[v * 3], body[v * 3 + 2])) : 0
    for (let c = 0; c < 3; c++) {
      out.body[i * 3 + c] = body[v * 3 + c]
      out.outer[i * 3 + c] = lerp(outer[v * 3 + c], body[v * 3 + c], covered)
      out.points[i * 3 + c] = lerp(cloth.points[v * 3 + c], cloth.body[v * 3 + c], covered)
    }
  })
  return { shell: joined.shell, ...out, from: level }
}

/** The person as they would be without the bags in front of them: behind each thing goes on what lies closest beside it, body or street. */
export function behindThings(mask: Plane, carried: Uint8Array): Plane {
  const { width: size } = mask
  const data = mask.data.slice()
  const open = carried.slice()
  let front: number[] = []
  for (let i = 0; i < data.length; i++) if (!open[i]) front.push(i)
  while (front.length) {
    const next: number[] = []
    for (const i of front)
      for (const j of [i - 1, i + 1, i - size, i + size]) {
        if (!open[j]) continue
        open[j] = 0
        data[j] = data[i]
        next.push(j)
      }
    front = next
  }
  return { ...mask, data }
}

/** The closed line of edges below the kept part of the trunk, in the direction of its faces. */
function edgeLoop({ quads, partOf }: Shell, kept: Uint8Array): number[] {
  const size = 0x100000
  const owner = new Map<number, number>()
  for (let q = 0; q < quads.length / 4; q++) for (let k = 0; k < 4; k++) owner.set(quads[q * 4 + k] * size + quads[q * 4 + ((k + 1) % 4)], q)
  const next = new Map<number, number>()
  for (let q = 0; q < quads.length / 4; q++) {
    if (!kept[q * 2]) continue
    for (let k = 0; k < 4; k++) {
      const [a, b] = [quads[q * 4 + k], quads[q * 4 + ((k + 1) % 4)]]
      const other = owner.get(b * size + a)
      if (other !== undefined && !kept[other * 2] && (partOf[other * 2] === TRUNK || partOf[other * 2] === LEG_L || partOf[other * 2] === LEG_R)) next.set(a, b)
    }
  }
  let best: number[] = []
  const seen = new Set<number>()
  for (const start of next.keys()) {
    const run: number[] = []
    let v: number | undefined = start
    while (v !== undefined && !seen.has(v)) {
      seen.add(v)
      run.push(v)
      v = next.get(v)
    }
    if (v === start && run.length > best.length) best = run
  }
  return best
}

function middleOf(loop: number[], points: Float32Array): [number, number] {
  let [z0, z1] = [Infinity, -Infinity]
  for (const v of loop) {
    z0 = Math.min(z0, points[v * 3 + 2])
    z1 = Math.max(z1, points[v * 3 + 2])
  }
  return [0, (z0 + z1) / 2]
}

/** Angles without jumps, with the first one again at the end. */
function unwrapped(angles: number[]): number[] {
  const out = [angles[0]]
  for (let i = 1; i <= angles.length; i++) {
    let d = angles[i % angles.length] - angles[i - 1]
    if (d > Math.PI) d -= 2 * Math.PI
    if (d < -Math.PI) d += 2 * Math.PI
    out.push(out[i - 1] + d)
  }
  return out
}

/** Values between the points of the loop. */
function alongLoop(angles: number[], angle: number, way: number, value: (i: number) => number[]): number[] {
  const n = angles.length - 1
  for (let i = 0; i < n; i++) {
    const [a, b] = [(angles[i] - angle) * way, (angles[i + 1] - angle) * way]
    if (a <= 0 && b > 0) {
      const t = -a / (b - a)
      const [p, q] = [value(i), value((i + 1) % n)]
      return p.map((v, c) => lerp(v, q[c], t))
    }
  }
  return value(0)
}

/** Outermost distance of trunk and legs from an axis per height and direction, bridged where the body is hollow. */
export function hull(points: Float32Array, { partOf, triangles }: Pick<Shell, 'partOf' | 'triangles'>, low: number, high: number, cx: number, cz: number): (angle: number, y: number) => number {
  const step = 0.01
  const rows = Math.max(2, Math.ceil((high - low) / step) + 1)
  const cos = Array.from({ length: TURNS }, (_, k) => -Math.cos((k / TURNS) * 2 * Math.PI))
  const sin = Array.from({ length: TURNS }, (_, k) => -Math.sin((k / TURNS) * 2 * Math.PI))
  const support = new Float32Array(rows * TURNS).fill(-1)
  const seen = new Set<number>()
  for (let t = 0; t < partOf.length; t++) {
    if (partOf[t] !== TRUNK && partOf[t] !== LEG_L && partOf[t] !== LEG_R) continue
    for (let c = 0; c < 3; c++) seen.add(triangles[t * 3 + c])
  }
  for (const v of seen) {
    const row = (points[v * 3 + 1] - low) / step
    const [x, z] = [points[v * 3] - cx, points[v * 3 + 2] - cz]
    for (let r = Math.max(0, Math.floor(row)); r <= Math.min(rows - 1, Math.floor(row) + 1); r++) for (let k = 0; k < TURNS; k++) support[r * TURNS + k] = Math.max(support[r * TURNS + k], x * sin[k] + z * cos[k])
  }
  const reach = new Float32Array(rows * TURNS)
  for (let r = 0; r < rows; r++)
    for (let k = 0; k < TURNS; k++) {
      let least = Infinity
      for (let d = -17; d <= 17; d++) {
        const s = support[r * TURNS + ((k + d + TURNS) % TURNS)]
        if (s > 0) least = Math.min(least, s / -cos[(d + TURNS) % TURNS])
      }
      reach[r * TURNS + k] = least === Infinity ? 0 : least
    }
  return (angle, y) => {
    const row = clamp((y - low) / step, 0, rows - 1.001)
    const r = Math.floor(row)
    const turn = (((angle / (2 * Math.PI)) % 1) + 1) * TURNS
    const k = Math.floor(turn)
    const one = (q: number) => lerp(reach[q * TURNS + (k % TURNS)], reach[q * TURNS + ((k + 1) % TURNS)], turn - k)
    return lerp(one(r), one(r + 1), row - r)
  }
}

/** Faces between the loop and the first row, and of the regular rows below. */
function weave(angles: number[], loop: number, columns: number, rows: number, way: number, at: (row: number, column: number) => number): number[][] {
  const faces: number[][] = []
  const ring = (j: number) => angles[0] + way * ((j + 0.5) / columns) * 2 * Math.PI
  let i = 0
  let j = 0
  while (i < loop || j < columns) {
    // the side that lags behind takes the next step
    const loopNext = i < loop ? (angles[i + 1] - angles[0]) * way : Infinity
    const ringNext = j < columns ? (ring(j + 1) - angles[0]) * way : Infinity
    if (loopNext <= ringNext) faces.push([(i + 1) % loop, i++ % loop, at(0, j)])
    else faces.push([i % loop, at(0, j), at(0, ++j)])
  }
  for (let r = 0; r < rows; r++) for (let k = 0; k < columns; k++) faces.push([at(r, k + 1), at(r, k), at(r + 1, k), at(r + 1, k + 1)])
  return faces
}

export const trianglesOf = (faces: number[][]) => Uint32Array.from(faces.flatMap((f) => (f.length === 4 ? [f[0], f[1], f[2], f[0], f[2], f[3]] : f)))

interface Skin {
  bones: Uint16Array
  weights: Float32Array
  ids: Uint16Array
  shares: Float32Array
}

/**
 * Bones and base vertices for the tube. Close to the body it moves with the thigh it lies on, evened out between the
 * two; where it stands off it follows the skirt helper. `slack` is the distance from the legs.
 */
function skinOf(model: BodyModel, rest: Float32Array, points: Float32Array, shell: Shell, loop: number[], level: number, columns: number, slack: (i: number) => number): Skin {
  const n = points.length / 3
  const first = loop.length
  const out: Skin = { bones: new Uint16Array(n * 4), weights: new Float32Array(n * 4), ids: new Uint16Array(n * 3), shares: new Float32Array(n * 3) }
  loop.forEach((v, i) => {
    out.bones.set(shell.bones.subarray(v * 4, v * 4 + 4), i * 4)
    out.weights.set(shell.weights.subarray(v * 4, v * 4 + 4), i * 4)
    out.ids.set(shell.binding.ids.subarray(v * 3, v * 3 + 3), i * 3)
    out.shares.set(shell.binding.weights.subarray(v * 3, v * 3 + 3), i * 3)
  })
  const trees = [model.tights, model.skirt].map((quads): [ContactTree, Uint32Array] => {
    const list = triangulate(quads)
    return [contactTree(rest, list), list]
  })
  const B = model.skinBones.reduce((m, b) => Math.max(m, b), 0) + 1
  let dense = new Float32Array((n - first) * B)
  for (let i = first; i < n; i++) {
    const y = points[i * 3 + 1]
    // below the crotch the second skin splits, so its share as a carrier has ended by then
    const carried = y < level - 0.75 * ABOVE ? 1 : 0
    const loose = smoothstep(0.02, 0.08, slack(i)) * smoothstep(level, level - 1.5 * ABOVE, y)
    trees.forEach(([tree, list], k) => {
      const share = k ? loose : 1 - loose
      if ((share <= 0 && k !== carried) || !tree.closest(points[i * 3], y, points[i * 3 + 2], 0.6)) return
      const w = [1 - tree.u - tree.v, tree.u, tree.v]
      w.forEach((s, c) => {
        const v = list[tree.face + c]
        for (let b = 0; b < 4; b++) dense[(i - first) * B + model.skinBones[v * 4 + b]] += share * s * model.skinWeights[v * 4 + b]
        if (k !== carried) return
        out.ids[i * 3 + c] = v
        out.shares[i * 3 + c] = s
      })
    })
  }
  // even it out between the two legs, more so further down, and most where it spans the gap between them
  const rows = (n - first) / columns
  const sides = Float32Array.from({ length: columns }, (_, k) => points[(first + k) * 3])
  const [left, right] = [Math.min(...sides), Math.max(...sides)]
  const deep = Float32Array.from({ length: columns }, (_, k) => points[(first + k) * 3 + 2])
  const middle = (Math.min(...deep) + Math.max(...deep)) / 2
  // in front it has to rise with a knee, at the back it hangs from the seat
  const between = sides.map((x, k) => {
    const aside = Math.abs((2 * (x - left)) / Math.max(1e-6, right - left) - 1)
    return deep[k] < middle ? smoothstep(0.95, 0.4, aside) : smoothstep(0.6, 0.2, aside)
  })
  for (let round = 0; round < 12; round++) {
    const next = dense.slice()
    for (let r = 1; r < rows; r++) {
      const strength = 0.7 * smoothstep(0, 6, r)
      for (let k = 0; k < columns; k++) {
        const around = [r * columns + ((k + 1) % columns), r * columns + ((k + columns - 1) % columns), (r - 1) * columns + k, Math.min(rows - 1, r + 1) * columns + k]
        const o = (r * columns + k) * B
        for (let b = 0; b < B; b++) next[o + b] = lerp(dense[o + b], (dense[around[0] * B + b] + dense[around[1] * B + b] + dense[around[2] * B + b] + dense[around[3] * B + b]) / 4, strength)
      }
    }
    dense = next
  }
  // three wide averages along each row are as good as hundreds of small steps
  let wide = dense
  const radius = Math.round(columns * GAP)
  for (let round = 0; round < 3; round++) {
    const next = new Float32Array(dense.length)
    for (let r = 1; r < rows; r++)
      for (let b = 0; b < B; b++) {
        const value = (k: number) => wide[(r * columns + ((k + columns) % columns)) * B + b]
        let sum = 0
        for (let k = -radius; k <= radius; k++) sum += value(k)
        for (let k = 0; k < columns; k++) {
          next[(r * columns + k) * B + b] = sum / (2 * radius + 1)
          sum += value(k + radius + 1) - value(k - radius)
        }
      }
    wide = next
  }
  for (let r = 1; r < rows; r++)
    for (let k = 0; k < columns; k++) {
      const pull = between[k] * smoothstep(0, 8, r)
      for (let o = (r * columns + k) * B, b = 0; b < B; b++, o++) dense[o] = lerp(dense[o], wide[o], pull)
    }
  for (let i = first; i < n; i++) {
    const own = dense.subarray((i - first) * B, (i - first + 1) * B)
    const four = [...own.keys()].filter((b) => own[b] > 0).sort((a, b) => own[b] - own[a]).slice(0, 4)
    const total = four.reduce((sum, b) => sum + own[b], 0)
    four.forEach((b, k) => {
      out.bones[i * 4 + k] = b
      out.weights[i * 4 + k] = own[b] / total
    })
  }
  return out
}

/** Keeps the cloth off the legs: at rest, where they stand side by side, it has to lie outside their hull. */
function clear(posed: Float32Array, start: Float32Array, skin: Skin, matrices: Float32Array, loop: number, legs: (angle: number, y: number) => number, turnOf: (x: number, z: number) => number, cx: number, cz: number): Float32Array {
  const flat = unpose(posed, skin.bones, skin.weights, matrices)
  for (let i = 0; i < flat.length / 3; i++) {
    if (i < loop) {
      for (let c = 0; c < 3; c++) flat[i * 3 + c] = start[i * 3 + c]
      continue
    }
    const [x, y, z] = [flat[i * 3] - cx, flat[i * 3 + 1], flat[i * 3 + 2] - cz]
    const r = Math.hypot(x, z)
    const least = legs(turnOf(flat[i * 3], flat[i * 3 + 2]), y) + ROOM
    if (r >= least || r < 1e-5) continue
    flat[i * 3] = cx + (x / r) * least
    flat[i * 3 + 2] = cz + (z / r) * least
  }
  return skinPoints(flat, skin.bones, skin.weights, matrices, new Float32Array(flat.length))
}

/**
 * In a step the legs stand one before the other, where the cloth, which follows both of them, would pass through the middle of each. There
 * it is stretched around the two like the skirt it is, and stays as it is everywhere else. Goes on gently from the row where it hangs from the hips.
 */
export function taut(posed: Float32Array, shell: Pick<Shell, 'triangles' | 'partOf'>, body: Float32Array, loop: number, columns: number): Float32Array {
  let [low, high] = [Infinity, -Infinity]
  for (let i = loop * 3 + 1; i < posed.length; i += 3) [low, high] = [Math.min(low, posed[i]), Math.max(high, posed[i])]
  // the middle of both legs per height, which goes with them as they lean
  const step = 0.02
  const count = Math.max(2, Math.ceil((high - low) / step) + 1)
  const box = Array.from({ length: count }, () => [Infinity, -Infinity, Infinity, -Infinity])
  const own = new Set<number>()
  shell.partOf.forEach((p, t) => {
    if (p === TRUNK || p === LEG_L || p === LEG_R) for (let c = 0; c < 3; c++) own.add(shell.triangles[t * 3 + c])
  })
  for (const v of own) {
    const b = box[Math.round((body[v * 3 + 1] - low) / step)]
    if (!b) continue
    const [x, z] = [body[v * 3], body[v * 3 + 2]]
    ;[b[0], b[1], b[2], b[3]] = [Math.min(b[0], x), Math.max(b[1], x), Math.min(b[2], z), Math.max(b[3], z)]
  }
  if (box.some((b) => b[1] < b[0])) return posed
  const middle = (y: number): [number, number] => {
    const row = clamp((y - low) / step, 0, count - 1.001)
    const [a, b] = [box[Math.floor(row)], box[Math.floor(row) + 1]]
    const t = row - Math.floor(row)
    return [lerp(a[0] + a[1], b[0] + b[1], t) / 2, lerp(a[2] + a[3], b[2] + b[3], t) / 2]
  }
  const shifted = (points: Float32Array) => {
    const next = points.slice()
    for (let i = 0; i < next.length; i += 3) {
      const [x, z] = middle(next[i + 1])
      next[i] -= x
      next[i + 2] -= z
    }
    return next
  }
  const around = hull(shifted(body), shell, low, high, 0, 0)
  const out = posed.slice()
  const from = shifted(posed)
  const even = (2 * Math.PI) / columns
  const tree = contactTree(body, shell.triangles.filter((_, i) => [LEG_L, LEG_R, TRUNK].includes(shell.partOf[(i / 3) | 0])))
  const deep = (i: number) => (tree.closest(posed[i * 3], posed[i * 3 + 1], posed[i * 3 + 2], 0.15) ? smoothstep(0.01, 0.03, -(tree.dx * tree.nx + tree.dy * tree.ny + tree.dz * tree.nz)) : 0)
  const near = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI))
  let way = 0
  for (let o = loop; o + columns <= posed.length / 3; o += columns) {
    const turn = Array.from({ length: columns }, (_, k) => Math.atan2(-from[(o + k) * 3], -from[(o + k) * 3 + 2]))
    way ||= Math.sign(turn.reduce((sum, v, k) => sum + near(turn[(k + 1) % columns] - v), 0))
    // inside a leg the columns got out of order: there they are spread again like those around them
    let off = turn.map((v, k) => near(v - way * even * k - turn[0]))
    for (let k = 1; k < columns; k++) off[k] = off[k - 1] + near(off[k] - off[k - 1])
    const sorted = off.slice()
    for (let round = 0; round < 3; round++) off = off.map((_, k) => mean(beside(off, k)))
    const drop = smoothstep(0, BLEND, ((o - loop) / columns + 0.6) * CELL)
    // what is inside a leg comes out, and the cloth beside it comes along
    const sunk = turn.map((_, k) => deep(o + k))
    if (!sunk.some((v) => v > 0)) continue
    const wide = sunk.map((_, k) => Math.max(...beside(sunk, k)))
    const parts = wide.map((_, k) => drop * mean(beside(wide, k)))
    for (let k = 0; k < columns; k++) {
      const i = o + k
      const [x, y, z] = [from[i * 3], from[i * 3 + 1], from[i * 3 + 2]]
      const r = Math.hypot(x, z)
      const part = parts[k]
      const inside = part * smoothstep(-0.01, 0.01, around(turn[k], y) + ROOM - r)
      if (!inside) continue
      const angle = turn[k] + (off[k] - sorted[k]) * inside
      const least = Math.max(r, lerp(r, around(angle, y) + ROOM, part))
      out[i * 3] -= Math.sin(angle) * least + x
      out[i * 3 + 2] -= Math.cos(angle) * least + z
    }
  }
  return out
}
/** Columns on either side over which their order inside a leg is evened out. */
const ORDER = 9
const beside = (row: number[], k: number) => Array.from({ length: 2 * ORDER + 1 }, (_, d) => row[(k + d - ORDER + row.length) % row.length])
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

/** Distance in metres up to which cloth that got into a leg is brought out of it again. */
const INTO = 0.06

/**
 * The legs of the photo may be further apart or further up than those at rest, where the cloth was kept clear of them. In
 * the pose of the photo it lies on them too: whatever is inside a leg comes out, and the cloth around it follows.
 */
export function over(posed: Float32Array, { triangles, partOf }: Pick<Shell, 'triangles' | 'partOf'>, body: Float32Array, loop: number, columns: number): Float32Array {
  const list = triangles.filter((_, i) => [LEG_L, LEG_R, TRUNK].includes(partOf[(i / 3) | 0]))
  const tree = contactTree(body, list)
  const n = posed.length / 3
  const out = posed.slice()
  const rows = (n - loop) / columns
  for (let round = 0; round < 3; round++) {
    let push = new Float32Array((n - loop) * 3)
    let any = false
    for (let i = loop; i < n; i++) {
      if (!tree.closest(out[i * 3], out[i * 3 + 1], out[i * 3 + 2], INTO)) continue
      const deep = 1.5 * ROOM - (tree.dx * tree.nx + tree.dy * tree.ny + tree.dz * tree.nz)
      if (deep <= 0) continue
      any = true
      push.set([tree.nx * deep, tree.ny * deep, tree.nz * deep], (i - loop) * 3)
    }
    if (!any) break
    // a dent would show where only single points move
    for (let smooth = 0; smooth < 4; smooth++) {
      const next = push.slice()
      for (let r = 1; r < rows; r++)
        for (let k = 0; k < columns; k++) {
          const around = [r * columns + ((k + 1) % columns), r * columns + ((k + columns - 1) % columns), (r - 1) * columns + k, Math.min(rows - 1, r + 1) * columns + k]
          const o = r * columns + k
          for (let c = 0; c < 3; c++) {
            const mean = around.reduce((sum, j) => sum + push[j * 3 + c], 0) / 4
            if (Math.abs(mean) > Math.abs(push[o * 3 + c])) next[o * 3 + c] = mean
          }
        }
      push = next
    }
    for (let i = loop; i < n; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] += push[(i - loop) * 3 + c]
  }
  return out
}

/** Row of the hem per column, as a fraction: measured where the photo shows it, and closed evenly around the back. */
function hemOf(points: Float32Array, triangles: Uint32Array, columns: number, rows: number, camera: PhotoCamera, share: Plane, worn: Worn, at: (row: number, column: number) => number, level = false): Float32Array {
  const view = projectPoints(camera, points)
  const { inverse } = renderDepth(view, triangles, camera.width, camera.height)
  const normals = vertexNormals(points, triangles)
  const found = new Float32Array(columns).fill(-1)
  const doubt = new Uint8Array(columns)
  for (let k = 0; k < columns; k++) {
    let last = -1
    // the first row in which something else lies in front
    let covered = -1
    for (let j = 0; j <= rows; j++) {
      const v = at(j, k) * 3
      const [x, y, inv] = [view[v], view[v + 1], view[v + 2]]
      const facing = -(normals[v] * points[v] + normals[v + 1] * points[v + 1] + normals[v + 2] * points[v + 2]) / Math.hypot(points[v], points[v + 1], points[v + 2])
      if (facing < 0.3 || !(x > 1 && y > 1 && x < camera.width - 1 && y < camera.height - 1)) continue
      if (1 / inv > 1 / inverse.data[Math.floor(y) * camera.width + Math.floor(x)] + 0.02 || worn.carried[Math.floor(y) * camera.width + Math.floor(x)]) {
        if (covered < last) covered = j
        continue
      }
      if (samplePlane(share, x, y) <= 0.5) continue
      last = j
      if (j === rows) break
      // the exact place between this row and the next one
      const w = at(j + 1, k) * 3
      const [a, b] = [samplePlane(share, x, y), samplePlane(share, view[w], view[w + 1])]
      if (b < 0.5) last = j + (a - 0.5) / (a - b)
    }
    // below a bag the hem is somewhere further down
    found[k] = covered > last && covered - last < 3 ? -1 : last
    if (last < 0) continue
    const v = at(Math.min(rows, Math.round(last)), k) * 3
    const [row, x, reach] = [Math.floor(view[v + 1]) * camera.width, Math.floor(view[v]), camera.focal * view[v + 2] * ASIDE]
    for (let d = -reach; d <= reach && !doubt[k]; d += 2) if (x + d >= 0 && x + d < camera.width && worn.carried[row + Math.floor(x + d)]) doubt[k] = 1
  }
  return closeHem(unfolded(levelled(found, level ? null : doubt)))
}

/** Rows that the hem of a coat may lie higher at one place than at most others. */
const UNEVEN = 5
/** How far beside a bag, in metres, cloth may end at its side instead of at its hem. */
const ASIDE = 0.1

/**
 * Takes the places that end too high out of the hem of a coat, or hides them as unknown (-1). A skirt may be cut at a slant, so with it
 * only the places of `doubt` go.
 */
export function levelled(found: Float32Array, doubt: Uint8Array | null = null): Float32Array {
  const deep = [...found].filter((h, k) => h > 0 && !doubt?.[k]).sort((a, b) => a - b)
  if (!deep.length) return found
  const usual = deep[Math.floor(deep.length * (doubt ? 0.5 : 0.8))]
  return found.map((h, k) => (h < usual - (doubt ? UNEVEN / 2 : UNEVEN) && (!doubt || doubt[k]) ? -1 : h))
}

/** Columns on either side within which cloth has to hang lower than a fold. */
const FOLD = 10

/** Hides narrow places that end far above the cloth on both sides of them: between two legs a skirt folds inwards and shows no hem. */
export function unfolded(found: Float32Array): Float32Array {
  const n = found.length
  const beside = (k: number, way: number) => Math.max(...Array.from({ length: FOLD }, (_, d) => found[(k + way * (d + 1) + n * FOLD) % n]))
  return found.map((h, k) => (h >= 0 && Math.min(beside(k, 1), beside(k, -1)) > h + UNEVEN ? -1 : h))
}

const middleOfFew = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]

/** Fills unknown places of a closed line evenly and takes jumps and steps out of it. */
export function closeHem(found: Float32Array): Float32Array {
  const n = found.length
  const known: number[] = []
  found.forEach((h, k) => {
    if (h < 0) return
    // a hand or a lock of hair in front of the hem hides it
    const near = Array.from({ length: 11 }, (_, d) => found[(k + d - 5 + n) % n]).filter((v) => v >= 0).sort((a, b) => a - b)
    const middle = near[near.length >> 1]
    if (near.length > 3 && Math.abs(h - middle) < 2.5) known.push(k)
  })
  if (!known.length) return new Float32Array(n).fill(Math.max(1, ...found))
  let out = new Float32Array(n)
  // where the photo ends the cloth turns away, and a single column says little
  const calm = (i: number, way: number) => middleOfFew(Array.from({ length: Math.min(9, known.length) }, (_, d) => found[known[(i + way * d + known.length * 9) % known.length]]))
  known.forEach((k, i) => {
    const next = known[(i + 1) % known.length]
    const way = ((next - k + n - 1) % n) + 1
    const [a, b] = way > 8 ? [calm(i, -1), calm(i + 1, 1)] : [found[k], found[next]]
    for (let d = 0; d < way; d++) out[(k + d) % n] = lerp(a, b, smoothstep(0, 1, d / way))
  })
  for (let round = 0; round < 10; round++) out = out.map((h, k) => 0.5 * h + 0.25 * (out[(k + 1) % n] + out[(k + n - 1) % n]))
  return out
}

/** A flat rectangle: around the hips from left to right, the height from bottom to top. */
function layoutOf(angles: number[], loop: number[], columns: number, rows: number, girth: number, rest: Float32Array, outer: Float32Array, faces: number[][]): { uv: Float32Array; uvFaces: number[][] } {
  const n = loop.length
  const uv: number[] = []
  const way = Math.sign(angles[n] - angles[0])
  const across = (share: number) => (way > 0 ? share : 1 - share) * girth
  for (let i = 0; i <= n; i++) uv.push(across(((angles[i] - angles[0]) * way) / (2 * Math.PI)), outer[loop[i % n] * 3 + 1])
  for (let j = 0; j <= rows; j++) for (let k = 0; k <= columns; k++) uv.push(across((k + 0.5) / columns), rest[(j * columns + (k % columns)) * 3 + 1])
  const of = (i: number, last: boolean) => (i < n ? (last && i === 0 ? n : i) : n + 1 + Math.floor((i - n) / columns) * (columns + 1) + (last && (i - n) % columns === 0 ? columns : (i - n) % columns))
  // corners of the last column belong to the far side of the rectangle
  const late = (i: number) => (i < n ? i / n : (((i - n) % columns) + 0.5) / columns)
  const uvFaces = faces.map((face) => {
    const most = Math.max(...face.map(late))
    return face.map((i) => of(i, most > 0.6))
  })
  return { uv: Float32Array.from(uv), uvFaces }
}
