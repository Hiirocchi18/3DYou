/**
 * Builds public/assets/suit.pack: texture coordinates for clothes measured in a photo. The seams come from
 * the CC0 MakeHuman clothes helper (front in one piece, seams down the back and the inside of arms and
 * legs); the pieces are then flattened to their true size as rigidly as possible (Liu et al. 2008), so that
 * every garment gets the same texture resolution everywhere. Run with `npm run assets:suit`.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { averageShape, BodyModel } from '@/body/BodyModel'
import { BONES, TWISTS } from '@/body/skeleton'
import { readPack, writePack } from '@/core/pack'
import { drape } from '@/fit/drape'
import { Patch } from '@/fit/patch'
import { MPFB, readObj } from './lib/makehuman'

const obj = readObj(`${MPFB}/3dobjs/base.obj`)
const model = new BodyModel(await readPack(new Uint8Array(readFileSync('public/assets/body.pack')).buffer))
const rest = model.shape(averageShape())

interface Piece {
  /** Texture vertex per quad corner, numbered from 0. */
  corners: Uint32Array
  uv: Float64Array
}

/** Splits the faces into pieces that hang together along edges of the layout, and never across a cut. */
function pieces(uvFaces: number[][], label: (face: number) => number): number[][] {
  const parent = uvFaces.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  const owner = new Map<string, number>()
  uvFaces.forEach((f, i) =>
    f.forEach((a, k) => {
      const b = f[(k + 1) % 4]
      const key = `${Math.min(a, b)},${Math.max(a, b)},${label(i)}`
      const other = owner.get(key)
      if (other === undefined) owner.set(key, i)
      else parent[find(i)] = find(other)
    }),
  )
  const groups = new Map<number, number[]>()
  uvFaces.forEach((_, i) => {
    const r = find(i)
    groups.set(r, [...(groups.get(r) ?? []), i])
  })
  return [...groups.values()].sort((a, b) => b.length - a.length)
}

function flatten(quads: number[][], start: Float64Array, points: (corner: number) => [number, number, number]): Float64Array {
  const n = start.length / 2
  const tri: number[][] = quads.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d], [a, b, d], [b, c, d]])
  const flat: number[][] = []
  const cot: number[][] = []
  let area3 = 0
  let area2 = 0
  for (const t of tri) {
    const [p, q, r] = t.map(points)
    const e1 = q.map((v, i) => v - p[i])
    const e2 = r.map((v, i) => v - p[i])
    const l1 = Math.hypot(...e1)
    const x = (e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2]) / l1
    const y = Math.sqrt(Math.max(1e-12, e2[0] ** 2 + e2[1] ** 2 + e2[2] ** 2 - x * x))
    const local = [0, 0, l1, 0, x, y]
    flat.push(local)
    // cotangent of the angle opposite each edge (0-1, 1-2, 2-0)
    const angle = (o: number, a: number, b: number) => {
      const ax = local[a * 2] - local[o * 2]
      const ay = local[a * 2 + 1] - local[o * 2 + 1]
      const bx = local[b * 2] - local[o * 2]
      const by = local[b * 2 + 1] - local[o * 2 + 1]
      return Math.min(5, Math.max(0.05, (ax * bx + ay * by) / Math.abs(ax * by - ay * bx)))
    }
    cot.push([angle(2, 0, 1), angle(0, 1, 2), angle(1, 2, 0)])
    area3 += (l1 * y) / 2
    area2 += Math.abs((start[t[1] * 2] - start[t[0] * 2]) * (start[t[2] * 2 + 1] - start[t[0] * 2 + 1]) - (start[t[2] * 2] - start[t[0] * 2]) * (start[t[1] * 2 + 1] - start[t[0] * 2 + 1])) / 2
  }
  const scale = Math.sqrt(area3 / area2)
  const u = start.map((v) => v * scale)
  const diagonal = new Float64Array(n)
  tri.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      diagonal[t[k]] += cot[i][k]
      diagonal[t[(k + 1) % 3]] += cot[i][k]
    }
  })
  const apply = (v: Float64Array, out: Float64Array) => {
    out.fill(0)
    tri.forEach((t, i) => {
      for (let k = 0; k < 3; k++) {
        const a = t[k]
        const b = t[(k + 1) % 3]
        for (let c = 0; c < 2; c++) {
          const d = cot[i][k] * (v[a * 2 + c] - v[b * 2 + c])
          out[a * 2 + c] += d
          out[b * 2 + c] -= d
        }
      }
    })
  }
  const rhs = new Float64Array(n * 2)
  const r = new Float64Array(n * 2)
  const p = new Float64Array(n * 2)
  const q = new Float64Array(n * 2)
  for (let round = 0; round < 140; round++) {
    rhs.fill(0)
    tri.forEach((t, i) => {
      let c = 0
      let s = 0
      for (let k = 0; k < 3; k++) {
        const a = t[k]
        const b = t[(k + 1) % 3]
        const lx = flat[i][k * 2] - flat[i][((k + 1) % 3) * 2]
        const ly = flat[i][k * 2 + 1] - flat[i][((k + 1) % 3) * 2 + 1]
        const ux = u[a * 2] - u[b * 2]
        const uy = u[a * 2 + 1] - u[b * 2 + 1]
        c += cot[i][k] * (ux * lx + uy * ly)
        s += cot[i][k] * (uy * lx - ux * ly)
      }
      const l = Math.hypot(c, s) || 1
      c /= l
      s /= l
      for (let k = 0; k < 3; k++) {
        const a = t[k]
        const b = t[(k + 1) % 3]
        const lx = flat[i][k * 2] - flat[i][((k + 1) % 3) * 2]
        const ly = flat[i][k * 2 + 1] - flat[i][((k + 1) % 3) * 2 + 1]
        const gx = cot[i][k] * (c * lx - s * ly)
        const gy = cot[i][k] * (s * lx + c * ly)
        rhs[a * 2] += gx
        rhs[a * 2 + 1] += gy
        rhs[b * 2] -= gx
        rhs[b * 2 + 1] -= gy
      }
    })
    apply(u, q)
    let rz = 0
    for (let i = 0; i < n * 2; i++) {
      r[i] = rhs[i] - q[i]
      p[i] = r[i] / diagonal[i >> 1]
      rz += r[i] * p[i]
    }
    for (let it = 0; it < 60 && rz > 1e-16; it++) {
      apply(p, q)
      let pq = 0
      for (let i = 0; i < n * 2; i++) pq += p[i] * q[i]
      const alpha = rz / pq
      let next = 0
      for (let i = 0; i < n * 2; i++) {
        u[i] += alpha * p[i]
        r[i] -= alpha * q[i]
        next += (r[i] * r[i]) / diagonal[i >> 1]
      }
      const beta = next / rz
      rz = next
      for (let i = 0; i < n * 2; i++) p[i] = r[i] / diagonal[i >> 1] + beta * p[i]
    }
  }
  return u
}

function layout(name: string, order: ArrayLike<number>, points: Float32Array, label: (face: number[]) => number = () => 0) {
  const group = obj.groups.get(name)!
  group.faces.flat().forEach((v, i) => {
    if (v !== order[i]) throw new Error('The body pack has another face order')
  })
  const out: Piece[] = pieces(group.uvs, (i) => label(group.faces[i])).map((faces) => {
    const local = new Map<number, number>()
    const where: number[] = []
    const corners = faces.flatMap((f) =>
      group.uvs[f].map((t, k) => {
        if (!local.has(t)) {
          local.set(t, local.size)
          where.push(group.faces[f][k])
        }
        return local.get(t)!
      }),
    )
    const start = Float64Array.from([...local.keys()].flatMap((t) => [obj.uvs[t * 2], obj.uvs[t * 2 + 1]]))
    const quads = Array.from({ length: corners.length / 4 }, (_, i) => corners.slice(i * 4, i * 4 + 4))
    // u runs to the right for someone who looks at the outside
    let signed = 0
    for (const [a, b, , d] of quads) signed += (start[b * 2] - start[a * 2]) * (start[d * 2 + 1] - start[a * 2 + 1]) - (start[d * 2] - start[a * 2]) * (start[b * 2 + 1] - start[a * 2 + 1])
    if (signed < 0) for (let i = 0; i < start.length; i += 2) start[i] *= -1
    const uv = flatten(quads, start, (c) => [points[where[c] * 3], points[where[c] * 3 + 1], points[where[c] * 3 + 2]])
    let flips = 0
    let worst = 1
    for (const [a, b, c, d] of quads) {
      const turn = (i: number, j: number, k: number) => (uv[j * 2] - uv[i * 2]) * (uv[k * 2 + 1] - uv[i * 2 + 1]) - (uv[k * 2] - uv[i * 2]) * (uv[j * 2 + 1] - uv[i * 2 + 1])
      if (turn(a, b, d) + turn(b, c, d) <= 0) flips++
      const l2 = Math.hypot(uv[a * 2] - uv[b * 2], uv[a * 2 + 1] - uv[b * 2 + 1])
      const [p, q] = [where[a], where[b]]
      const l3 = Math.hypot(points[p * 3] - points[q * 3], points[p * 3 + 1] - points[q * 3 + 1], points[p * 3 + 2] - points[q * 3 + 2])
      worst = Math.max(worst, l3 / l2, l2 / l3)
    }
    const span = [0, 1].map((k) => {
      const v = Array.from(uv).filter((_, i) => i % 2 === k)
      return [Math.min(...v), Math.max(...v)]
    })
    console.log(name, quads.length, 'quads', span.map(([a, b]) => (b - a).toFixed(3)).join(' x '), 'm, flipped', flips, 'worst stretch', worst.toFixed(2))
    return { corners: Uint32Array.from(corners), uv, faces }
  })
  return out as (Piece & { faces: number[] })[]
}

const patch = new Patch(model, model.tights, 0)
const plain = patch.points(rest)
const hung = drape(patch, plain, patch.edges(plain))
const everywhere = rest.slice()
Array.from(new Set(model.tights)).forEach((v, i) => everywhere.set(hung.subarray(i * 3, i * 3 + 3), v * 3))
// sleeves are cut off at the armhole, or they would lie on top of the back
const ARM = /^(upperarm|lowerarm|hand)/
const names = [...BONES, ...TWISTS.map(([name]) => name)]
const sleeve = (v: number) => [0, 1, 2, 3].reduce((sum, k) => sum + (ARM.test(names[model.skinBones[v * 4 + k]]) ? model.skinWeights[v * 4 + k] : 0), 0)
const suit = layout('helper-tights', model.tights, everywhere, (f) => (f.reduce((sum, v) => sum + sleeve(v), 0) > 2 ? 1 : 0))
const skirt = layout('helper-skirt', model.skirt, rest)
if (suit.length !== 5 || skirt.length !== 1) throw new Error(`Expected five pieces and a skirt, found ${suit.length} and ${skirt.length}`)

/** Turns a piece and moves its lower left corner to a place. */
function place(piece: Piece, turn: number, x: number, y: number): { width: number; height: number } {
  const { uv } = piece
  const [c, s] = [Math.cos(turn), Math.sin(turn)]
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < uv.length; i += 2) {
    const [a, b] = [uv[i], uv[i + 1]]
    uv[i] = c * a - s * b
    uv[i + 1] = s * a + c * b
    x0 = Math.min(x0, uv[i])
    x1 = Math.max(x1, uv[i])
    y0 = Math.min(y0, uv[i + 1])
    y1 = Math.max(y1, uv[i + 1])
  }
  for (let i = 0; i < uv.length; i += 2) {
    uv[i] += x - x0
    uv[i + 1] += y - y0
  }
  return { width: x1 - x0, height: y1 - y0 }
}

/** The angle at which a piece is narrowest. */
function upright(piece: Piece): number {
  let best = 0
  let width = Infinity
  for (let a = -90; a < 90; a += 1) {
    const copy = { ...piece, uv: piece.uv.slice() }
    const size = place(copy, (a * Math.PI) / 180, 0, 0)
    if (size.width < width) [best, width] = [(a * Math.PI) / 180, size.width]
  }
  return best
}

const GAP = 0.02
const x = (p: Piece & { faces: number[] }) => obj.groups.get('helper-tights')!.faces[p.faces[0]].reduce((sum, v) => sum + rest[v * 3], 0)
const [main, ...others] = suit
const sleeves = others.filter((p) => sleeve(model.tights[p.faces[0] * 4]) > 0.3).sort((a, b) => x(b) - x(a))
const feet = others.filter((p) => !sleeves.includes(p)).sort((a, b) => x(b) - x(a))
const body = place(main, 0, GAP, GAP)
let column = body.width + 2 * GAP
const top = body.height + GAP
for (const p of sleeves) {
  const turn = upright(p)
  const size = place(p, turn, 0, 0)
  place(p, 0, column, top - size.height)
  column += size.width + GAP
}
const shoulder = column
column = body.width + 2 * GAP
for (const p of feet) column += place(p, 0, column, GAP).width + GAP
const right = Math.max(shoulder, column)
const height = body.height + 2 * GAP
console.log('suit', right.toFixed(3), 'x', height.toFixed(3), 'm')
const drape2 = place(skirt[0], 0, GAP, GAP)

/** All pieces as one list of texture vertices and, per quad corner, which one it uses. */
function merge(list: (Piece & { faces: number[] })[], quads: number) {
  const corners = new Uint16Array(quads * 4)
  const uv: number[] = []
  const piece = new Uint8Array(quads)
  list.forEach((p, k) => {
    const first = uv.length / 2
    uv.push(...p.uv)
    p.faces.forEach((f, i) => {
      piece[f] = k
      for (let c = 0; c < 4; c++) corners[f * 4 + c] = first + p.corners[i * 4 + c]
    })
  })
  return { corners, uv: Float32Array.from(uv), piece }
}
const a = merge([main, ...sleeves, ...feet], model.tights.length / 4)
const b = merge(skirt, model.skirt.length / 4)
const data = { suit: [right, height], skirt: [drape2.width + 2 * GAP, drape2.height + 2 * GAP], pieces: ['body', 'sleeve_l', 'sleeve_r', 'foot_l', 'foot_r'] }
const pack = gzipSync(writePack(data, { suitUv: a.uv, suitCorners: a.corners, suitPiece: a.piece, skirtUv: b.uv, skirtCorners: b.corners }), { level: 9 })
writeFileSync('public/assets/suit.pack', pack)
console.log('suit.pack', (pack.length / 1024).toFixed(0), 'kB')
if (process.env.PREVIEW) writeFileSync(process.env.PREVIEW, JSON.stringify([a, b].map((p) => ({ corners: Array.from(p.corners), uv: Array.from(p.uv) }))))
