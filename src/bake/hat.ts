/**
 * Turns the shape of a hat into something to wear. The photo colours every place that it shows; the far side goes on with the
 * near one, mirrored where it turns away from the camera, ring by ring, so that ribs, weave and seams keep their direction.
 * Shade that spreads over centimetres belongs to the light of the photo and not to the cloth.
 */
import type { ScanGarment } from '@/avatar/types'
import { BONE } from '@/body/skeleton'
import { floatImage, gaussianBlur, linearToSrgb, luminance, plane, pullPush, rgba, type Plane } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import { AROUND, type HatShape, type HatSheet } from '@/fit/hat'
import { lightByte, MOST_LIGHT } from './lit'

/** Texels around the hat, and at most from the edge to the top. */
const WIDE = 1536
const TALLEST = 900
/** Empty rows between the pictures of the parts. */
const GUTTER = 6
/** Metres over which colour that changes counts as shade. */
const SHADE = 0.013
/** Width of a rib and height of a stitch of knitwear, in metres, and how far a place that nobody saw takes the shade of one that was seen. */
const [RIB, STITCH, NEIGHBOUR] = [0.0052, 0.0034, 0.012]
/** The lowest part of a hat lies in the shade of its own edge, up to this height in metres. */
const EDGE_SHADE = [0.014, 0.03]
const RIM = 0.004
/** Logarithm of the brightness against that of the hat from which on something is not a part of its brim. */
const STRANGE = 1.5
/** Least part of a sheet that has to be seen to tell what it looks like. */
const SEEN = 0.04

const LABEL = { knit: 'Beanie', cap: 'Cap', brim: 'Hat' } as const

export interface HatBake {
  shape: HatShape
  /** Base vertices at rest, and those of the head that the hat may follow. */
  rest: ArrayLike<number>
  scalp: ArrayLike<number>
  /** Takes the head from rest to the photo's camera, column-major. */
  matrix: ArrayLike<number>
  /** The photo's camera in the pixels of the picture that `color` reads. */
  camera: PhotoCamera
  color: (x: number, y: number, out: number[]) => void
  /** How surely a pixel shows the hat and nothing else. */
  inside: (x: number, y: number) => number
  /** Light of the photo on a surface that faces a direction in the space of the resting head. */
  lamp: (normal: Vec3, out: number[]) => void
}

/** Two triangles per cell, seen from outside: from above for the upper face of a brim, from below for the lower one. */
export function hatTriangles({ part, rows, there }: HatSheet, first = 0): number[] {
  const out: number[] = []
  const w = AROUND + 1
  for (let j = 0; j + 1 < rows; j++)
    for (let i = 0; i < AROUND; i++) {
      const [a, b, c, d] = [j * w + i, j * w + i + 1, (j + 1) * w + i, (j + 1) * w + i + 1]
      if (there && !(there[a] && there[b] && there[c] && there[d])) continue
      const cell = part === 'over' ? [a, c, b, b, c, d] : [a, b, c, b, d, c]
      out.push(...cell.map((v) => v + first))
    }
  return out
}

/** Normals of a grid that closes around the head, looking the way its triangles do. */
function gridNormals({ part, rows, positions: p }: HatSheet): Float32Array {
  const w = AROUND + 1
  const out = new Float32Array(p.length)
  const sign = part === 'over' ? -1 : 1
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < w; i++) {
      const [l, r] = [j * w + ((i % AROUND) + AROUND - 1) % AROUND, j * w + ((i % AROUND) + 1) % AROUND]
      const [d, u] = [Math.max(0, j - 1) * w + i, Math.min(rows - 1, j + 1) * w + i]
      const a = [0, 1, 2].map((c) => p[r * 3 + c] - p[l * 3 + c])
      const b = [0, 1, 2].map((c) => p[u * 3 + c] - p[d * 3 + c])
      const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
      const length = (Math.hypot(...n) || 1) * sign
      for (let c = 0; c < 3; c++) out[(j * w + i) * 3 + c] = n[c] / length
    }
  // all points of the top are one
  if (part === 'crown') {
    const top = (rows - 1) * w
    for (let c = 0; c < 3; c++) {
      let sum = 0
      for (let i = 0; i < AROUND; i++) sum += out[(top - w + i) * 3 + c]
      for (let i = 0; i < w; i++) out[(top + i) * 3 + c] = sum / AROUND
    }
  }
  return out
}

/** One part as a picture: rows run from the top of the picture to the edge of the hat, columns around it. */
interface Picture {
  sheet: HatSheet
  height: number
  /** Colour against a white surface in the smooth light, and how surely it was seen. */
  look: Float32Array
  sure: Float32Array
  /** The same with the places that are seen so much from the side that only their colour can be told, and not their weave. */
  faint: Float32Array
  share: number
}

export function bakeHat(input: HatBake): ScanGarment | null {
  const { shape, rest, scalp, matrix: m, camera, color, inside, lamp } = input
  const { sheets, middle, kind } = shape
  const w = AROUND + 1
  const normals = sheets.map(gridNormals)
  const place = (x: number, y: number, z: number): Vec3 => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]

  // the hat in front of the camera, to know which of its sides hide others
  const counts = sheets.map((s) => s.positions.length / 3)
  const starts = counts.map((_, i) => counts.slice(0, i).reduce((a, b) => a + b, 0))
  const total = counts.reduce((a, b) => a + b, 0)
  const posed = new Float32Array(total * 3)
  sheets.forEach(({ positions: p }, s) => {
    for (let i = 0; i < p.length; i += 3) posed.set(place(p[i], p[i + 1], p[i + 2]), starts[s] * 3 + i)
  })
  const indices = Uint32Array.from(sheets.flatMap((s, i) => hatTriangles(s, starts[i])))
  const depth = renderDepth(projectPoints(camera, posed), indices, camera.width, camera.height).inverse

  const girth = ringLength(sheets[0], sheets[0].rows - 1 >> 1)
  const texel = Math.max(girth / WIDE, 1e-5)
  const pictures: Picture[] = sheets.map((sheet, s) => {
    const { rows, positions: p, along, there } = sheet
    const height = clamp(Math.round((along[rows - 1] - along[0]) / texel), 8, TALLEST)
    const look = new Float32Array(WIDE * height * 3)
    const sure = new Float32Array(WIDE * height)
    const faint = new Float32Array(WIDE * height)
    const [rgb, lit] = [[0, 0, 0], [0, 0, 0]]
    let [sum, all] = [0, 0]
    for (let y = 0; y < height; y++) {
      const [j, t] = rowAt(sheet, y, height)
      for (let x = 0; x < WIDE; x++) {
        const u = ((x + 0.5) / WIDE) * AROUND
        const i = Math.floor(u)
        const corners = [[j * w + i, (1 - t) * (1 - u + i)], [j * w + i + 1, (1 - t) * (u - i)], [(j + 1) * w + i, t * (1 - u + i)], [(j + 1) * w + i + 1, t * (u - i)]]
        if (there && corners.some(([v]) => !there[v])) continue
        all++
        const [q, n]: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]]
        for (const [v, k] of corners)
          for (let c = 0; c < 3; c++) {
            q[c] += k * p[v * 3 + c]
            n[c] += k * normals[s][v * 3 + c]
          }
        const length = Math.hypot(...n) || 1
        for (let c = 0; c < 3; c++) n[c] /= length
        const at = place(...q)
        const far = Math.hypot(...at)
        const facing = -(at[0] * (m[0] * n[0] + m[4] * n[1] + m[8] * n[2]) + at[1] * (m[1] * n[0] + m[5] * n[1] + m[9] * n[2]) + at[2] * (m[2] * n[0] + m[6] * n[1] + m[10] * n[2])) / far
        if (facing < 0.1) continue
        const [px, py] = [camera.cx - (camera.focal * at[0]) / at[2], camera.cy + (camera.focal * at[1]) / at[2]]
        if (px < 1 || py < 1 || px >= camera.width - 1 || py >= camera.height - 1) continue
        const front = depth.data[(py | 0) * camera.width + (px | 0)]
        if (front > 0 && -at[2] - 1 / front > 0.004) continue
        // the very rim of a brim is thinner than the outline is exact
        if (sheet.part !== 'crown' && along[rows - 1] - along[j] < RIM) continue
        const weight = smoothstep(0.5, 0.95, inside(px, py)) * smoothstep(0.1, 0.3, facing)
        if (weight < 0.05) continue
        color(px, py, rgb)
        lamp(n, lit)
        const k = y * WIDE + x
        for (let c = 0; c < 3; c++) look[k * 3 + c] = Math.max(0.0005, rgb[c]) / lit[c]
        sure[k] = sheet.part !== 'crown' ? weight : weight * smoothstep(0.25, 0.5, facing)
        faint[k] = weight
        sum += weight
      }
    }
    return { sheet, height, look, sure, faint, share: all ? sum / all : 0 }
  })
  const best = pictures.reduce((a, b) => (b.share * b.height > a.share * a.height ? b : a))
  if (best.share < SEEN) return null

  const known = pictures.filter((p) => p.share >= SEEN)
  const usual = middleOf(best)
  for (const p of known) {
    if (p.sheet.part === 'crown') weave(p, usual, texel, kind)
    else {
      dropStrangers(p, usual)
      complete(p)
    }
  }
  const total2 = pictures.reduce((sum, p) => sum + p.height + GUTTER, 0)
  const tallest = Math.ceil(total2 / 4) * 4
  const maps = { color: rgba(WIDE, tallest), normal: rgba(WIDE, tallest), light: rgba(WIDE, tallest) }
  const tops: number[] = []
  let from = 0
  for (const p of pictures) {
    tops.push(from)
    // a face that nobody saw looks like the other one of the same brim, or else like the best known part
    const source = known.includes(p) ? p : (known.find((o) => o !== p && o.sheet.part !== 'crown' && p.sheet.part !== 'crown') ?? best)
    paint(p, source, usual, texel, maps, from, kind)
    from += p.height + GUTTER
  }

  const uvs = new Float32Array(total * 2)
  const [bindIds, bindWeights, offsets] = [new Uint16Array(total * 3), new Float32Array(total * 3), new Float32Array(total * 3)]
  const [bones, weights] = [new Uint16Array(total * 4), new Float32Array(total * 4)]
  const edge = new Uint16Array(w)
  sheets.forEach((sheet, s) => {
    const { rows, positions: p, along } = sheet
    const { height } = pictures[s]
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < w; i++) {
        const v = starts[s] + j * w + i
        const at = (j * w + i) * 3
        const y = ((along[j] - along[0]) / (along[rows - 1] - along[0] || 1)) * (height - 1) + 0.5
        uvs.set([i / AROUND, 1 - (tops[s] + y) / tallest], v * 2)
        const near = sheet.part === 'crown' ? nearestTo([p[at] - middle[0], p[at + 1] - middle[1], p[at + 2] - middle[2]], rest, scalp, middle) : edge[i]
        if (sheet.part === 'crown' && !j) edge[i] = near
        // three times the same point: a hat is stiff, and a single one keeps its place exactly
        bindIds.fill(near, v * 3, v * 3 + 3)
        bindWeights[v * 3] = 1
        for (let c = 0; c < 3; c++) offsets[v * 3 + c] = p[at + c] - rest[near * 3 + c]
        bones[v * 4] = BONE.head
        weights[v * 4] = 1
      }
  })
  return {
    id: 'photo:hat', label: LABEL[kind], slot: 'hat', layer: 60,
    bindIds, bindWeights, offsets, uvs, indices, bones, weights,
    maps: { color: maps.color, normal: maps.normal, extra: null, light: maps.light }, roughness: kind === 'brim' ? 0.85 : 0.92,
  }
}

/** The rows of the mesh around a row of the picture, and the way between them. */
function rowAt({ along, rows }: HatSheet, y: number, height: number): [number, number] {
  const want = along[0] + ((y + 0.0) / Math.max(1, height - 1)) * (along[rows - 1] - along[0])
  let j = 0
  while (j < rows - 2 && along[j + 1] <= want) j++
  return [j, clamp((want - along[j]) / (along[j + 1] - along[j] || 1), 0, 1)]
}

function ringLength({ positions: p }: HatSheet, row: number): number {
  let sum = 0
  for (let i = 0; i < AROUND; i++) {
    const a = (row * (AROUND + 1) + i) * 3
    sum += Math.hypot(p[a + 3] - p[a], p[a + 4] - p[a + 1], p[a + 5] - p[a + 2])
  }
  return sum
}

function nearestTo([x, y, z]: Vec3, rest: ArrayLike<number>, scalp: ArrayLike<number>, middle: Vec3): number {
  let [best, id] = [-Infinity, scalp[0]]
  for (let i = 0; i < scalp.length; i++) {
    const v = scalp[i] * 3
    const [a, b, c] = [rest[v] - middle[0], rest[v + 1] - middle[1], rest[v + 2] - middle[2]]
    const near = (a * x + b * y + c * z) / Math.hypot(a, b, c)
    if (near > best) [best, id] = [near, scalp[i]]
  }
  return id
}

/**
 * Soft hats are of one cloth. Where the photo shows it well it stays; from there on the same colour goes around the head in
 * ribs and stitches as strong as those in the photo, because a narrow strip that is mirrored again and again looks like marble.
 */
function weave({ look, sure, faint, height, sheet }: Picture, usual: Vec3, texel: number, kind: HatShape['kind']): void {
  const target = usual.map((v) => Math.log(v + EPS))
  const image = floatImage(WIDE, height, 3)
  for (let i = 0; i < look.length; i++) image.data[i] = Math.log(look[i] + EPS)
  const near = plane(WIDE, height)
  near.data.set(faint.map((v) => (v > 0.5 ? 1 : 0)))
  const beside = around(near.data, height, NEIGHBOUR / texel)
  pullPush(image, near)
  const logs = [0, 1, 2].map((c) => Float32Array.from({ length: WIDE * height }, (_, i) => image.data[i * 3 + c]))
  const tones = logs.map((l) => around(l, height, 0.004 / texel))
  const known = sure.map((v) => smoothstep(0.35, 0.85, v))
  // how strongly the weave shows in the photo
  let [sum, n] = [0, 0]
  for (let i = 0; i < known.length; i += 3) {
    if (known[i] < 0.9) continue
    sum += (logs[1][i] - tones[1][i]) ** 2
    n++
  }
  const strength = clamp(n > 200 ? Math.sqrt(sum / n) * 1.3 : 0.12, 0.07, 0.2) * { knit: 1, cap: 0.4, brim: 0 }[kind]
  const targets = Array.from({ length: height }, () => target as Vec3)
  // a ribbon goes on around a stiff hat
  if (kind === 'brim') ringTones(tones, known, height, target as Vec3, targets)
  const ribs = Math.round((WIDE * texel) / RIB)
  const girth = ringLength(sheet, sheet.rows - 1 >> 1)
  for (let y = 0; y < height; y++) {
    const [j] = rowAt(sheet, y, height)
    // ribs that run together on top become too fine to tell apart
    const wide = smoothstep(0.12, 0.4, ringLength(sheet, j) / girth)
    for (let x = 0; x < WIDE; x++) {
      const i = y * WIDE + x
      const across = ((x + 0.5) / WIDE) * ribs
      const side = Math.abs(across - Math.floor(across) - 0.5) * 2
      const row = (y * texel) / STITCH + side * 0.55
      const pattern = (0.75 * Math.cos(side * Math.PI) + 0.65 * Math.cos(row * 2 * Math.PI) * (1 - side * 0.5) - 0.1) * strength * wide
      const share = smoothstep(0.08, 0.55, beside[i])
      for (let c = 0; c < 3; c++) {
        const tone = lerp(targets[y][c], tones[c][i], share)
        look[i * 3 + c] = Math.max(0.0005, Math.exp(tone + lerp(pattern, logs[c][i] - tones[c][i], known[i])) - EPS)
      }
    }
  }
}

/** Forgets small places far darker or lighter than the rest of a brim: hair, hands or the wall behind it, seen past its edge. */
function dropStrangers({ look, sure }: Picture, usual: Vec3): void {
  const level = Math.log(luminance(...usual) + EPS)
  const list: number[] = []
  let all = 0
  for (let i = 0; i < sure.length; i++) {
    if (sure[i] <= 0) continue
    all++
    if (Math.abs(Math.log(luminance(look[i * 3], look[i * 3 + 1], look[i * 3 + 2]) + EPS) - level) > STRANGE) list.push(i)
  }
  if (list.length > all * 0.1) return
  // their soft borders go with them
  for (const i of list) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) if (i + y * WIDE + x >= 0 && i + y * WIDE + x < sure.length) sure[i + y * WIDE + x] = 0
}

/** The usual colour of every ring that is seen well; the others take that of the nearest one. */
function ringTones(tones: Float32Array[], known: Float32Array, height: number, usual: Vec3, out: Vec3[]): void {
  const seen: number[] = []
  for (let y = 0; y < height; y++) {
    const list: number[] = []
    for (let x = 0; x < WIDE; x += 2) if (known[y * WIDE + x] > 0.8) list.push(y * WIDE + x)
    if (list.length < WIDE * 0.05) continue
    seen.push(y)
    out[y] = tones.map((t) => list.map((i) => t[i]).sort((a, b) => a - b)[list.length >> 1]) as Vec3
    // a ring in the sun is no lighter felt
    const sun = Math.max(0, out[y].reduce((sum, v, c) => sum + v - usual[c], 0) / 3)
    out[y] = out[y].map((v) => v - sun) as Vec3
  }
  if (!seen.length) return
  for (let y = 0; y < height; y++) out[y] = out[seen[lowerBound(seen, y)]]
}

/** Fills in what the photo does not show. */
function complete(p: Picture): void {
  const { look, sure, height } = p
  // small holes, and the soft border of what is seen, take the colours beside them
  const image = floatImage(WIDE, height, 3)
  image.data.set(look)
  const near = plane(WIDE, height)
  near.data.set(sure.map((v) => (v > 0.6 ? 1 : 0)))
  pullPush(image, near)

  // the widest part of every ring that was seen
  const [first, last] = [new Float32Array(height).fill(NaN), new Float32Array(height).fill(NaN)]
  for (let y = 0; y < height; y++) {
    let [start, gap, bestLength, bestStart] = [-1, 0, 0, 0]
    let run = 0
    const close = (end: number) => {
      const length = end - start
      if (start >= 0 && length > bestLength) [bestLength, bestStart] = [length, start]
    }
    for (let x = 0; x < WIDE * 2; x++) {
      if (sure[y * WIDE + (x % WIDE)] > 0.6) {
        if (start < 0) start = x
        gap = 0
        run = x + 1
      } else if (start >= 0 && ++gap > WIDE * 0.02) {
        close(run)
        start = -1
      }
    }
    if (start >= 0) close(run)
    if (bestLength < WIDE * 0.06) continue
    first[y] = bestStart % WIDE
    last[y] = first[y] + Math.min(bestLength, WIDE)
  }
  const rows = Array.from(first.keys()).filter((y) => !Number.isNaN(first[y]))
  if (!rows.length) return
  // neighbours turn at almost the same place, or the pattern would shear
  const centre = first[rows[rows.length >> 1]]
  const unrolled = (v: number) => v - Math.round((v - centre) / WIDE) * WIDE
  const smooth = (value: (y: number) => number) => {
    const line = rows.map(value)
    return line.map((_, i) => {
      const part = line.slice(Math.max(0, i - 14), i + 15).sort((a, b) => a - b)
      const calm = part.slice(part.length >> 2, Math.ceil(part.length * 0.75))
      return calm.reduce((a, b) => a + b, 0) / calm.length
    })
  }
  const from = smooth((y) => unrolled(first[y]))
  const to = smooth((y) => unrolled(first[y]) + last[y] - first[y])
  const [low, high] = [rows[0], rows[rows.length - 1]]
  const read = (x: number, y: number, c: number) => {
    const u = ((x % WIDE) + WIDE) % WIDE
    const i = Math.floor(u)
    return lerp(image.data[(y * WIDE + i) * 3 + c], image.data[(y * WIDE + ((i + 1) % WIDE)) * 3 + c], u - i)
  }
  const out = look.slice()
  for (let y = 0; y < height; y++) {
    // rings that nobody saw mirror those below or above them
    let source = clamp(y, low, high)
    if (y < low) source = Math.min(high, 2 * low - y)
    else if (y > high) source = Math.max(low, 2 * high - y)
    const k = Math.min(rows.length - 1, lowerBound(rows, source))
    source = rows[k]
    const inset = Math.min(WIDE * 0.012, (to[k] - from[k]) * 0.1)
    const [a, b] = [from[k] + inset, to[k] - inset]
    const width = b - a
    for (let x = 0; x < WIDE; x++) {
      const i = y * WIDE + x
      const own = y === source ? smoothstep(0.35, 0.8, sure[i]) : 0
      if (own >= 1) continue
      const u = a + ((((x - a) % WIDE) + WIDE) % WIDE)
      for (let c = 0; c < 3; c++) {
        let value: number
        if (u <= b) value = read(u, source, c)
        else {
          const [behind, before] = [u - b, a + WIDE - u]
          const bounce = (d: number) => {
            const t = d % (2 * width)
            return t < width ? t : 2 * width - t
          }
          const share = smoothstep(0.44, 0.56, behind / (behind + before))
          value = 0
          if (share < 1) value += (1 - share) * read(b - bounce(behind), source, c)
          if (share > 0) value += share * read(a + bounce(before), source, c)
        }
        out[i * 3 + c] = lerp(value, look[i * 3 + c], own)
      }
    }
  }
  look.set(out)
}

function lowerBound(list: number[], value: number): number {
  let [lo, hi] = [0, list.length - 1]
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid] < value) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** The colour that most of a part has. */
function middleOf({ look, sure }: Picture): Vec3 {
  const list: number[] = []
  for (let i = 0; i < sure.length; i += 7) if (sure[i] > 0.6) list.push(i)
  const level = (i: number) => luminance(look[i * 3], look[i * 3 + 1], look[i * 3 + 2])
  list.sort((a, b) => level(a) - level(b))
  // the shaded half tells little about a colour, and the brightest pixels are glints
  const part = list.slice(Math.floor(list.length * 0.45), Math.ceil(list.length * 0.85))
  return [0, 1, 2].map((c) => part.reduce((sum, i) => sum + look[i * 3 + c], 0) / Math.max(1, part.length)) as Vec3
}

const EPS = 0.002

/** Blurs a picture that closes around the hat. */
function around(values: Float32Array, height: number, sigma: number): Float32Array {
  const pad = Math.min(WIDE >> 1, Math.ceil(sigma * 3))
  const wide: Plane = plane(WIDE + 2 * pad, height)
  for (let y = 0; y < height; y++) for (let x = 0; x < wide.width; x++) wide.data[y * wide.width + x] = values[y * WIDE + ((x - pad + WIDE) % WIDE)]
  const soft = gaussianBlur(wide, sigma)
  const out = new Float32Array(values.length)
  for (let y = 0; y < height; y++) out.set(soft.data.subarray(y * wide.width + pad, y * wide.width + pad + WIDE), y * WIDE)
  return out
}

/** Writes own colour, relief and light of one part into the maps of the hat. Dark places of knitwear are shade: near black, cameras lose the hue. */
function paint(p: Picture, source: Picture, usual: Vec3, texel: number, maps: Record<'color' | 'normal' | 'light', { data: Uint8ClampedArray }>, top: number, kind: HatShape['kind']): void {
  const { height, sure } = p
  const same = p === source
  const span = Math.max(1, 2 * (source.height - 1))
  const row = (y: number) => {
    if (same) return y
    const t = y % span
    return t < source.height ? t : span - t
  }
  const logs = [0, 1, 2].map((c) => {
    const out = new Float32Array(WIDE * height)
    for (let y = 0; y < height; y++) for (let x = 0; x < WIDE; x++) out[y * WIDE + x] = Math.log(source.look[(row(y) * WIDE + x) * 3 + c] + EPS)
    return out
  })
  const sigma = SHADE / texel
  const soft = logs.map((l) => around(l, height, sigma))
  const target = usual.map((v) => Math.log(v + EPS))
  const own = logs.map((l) => new Float32Array(l.length))
  // prints and bands are believed only where they are seen well
  const clear = same && p.sheet.part === 'crown' ? around(sure, height, 0.003 / texel) : null
  for (let i = 0; i < own[0].length; i++) {
    const up = p.sheet.along[0] + Math.floor(i / WIDE) * texel
    const off = target.map((t, c) => soft[c][i] - t)
    const level = (off[0] + off[1] + off[2]) / 3
    const hue = Math.max(...off.map((v) => Math.abs(v - level)))
    // a band or a print of another colour is no shade
    const doubt = clear ? 1 - smoothstep(0.4, 0.8, clear[i]) : 0
    const plain = Math.max(doubt, (1 - smoothstep(0.45, 0.9, hue)) * (1 - smoothstep(2.2, 3.2, Math.abs(level))))
    const dark = kind === 'knit' ? smoothstep(-0.25, -0.7, level) : 0
    // sun on felt is brighter against its shade than any ribbon that is common on hats
    const sun = kind === 'brim' && p.sheet.part === 'crown' ? smoothstep(0.3, 0.9, level) : 0
    const low = level < 0 && p.sheet.part === 'crown' ? Math.max(dark, 1 - smoothstep(EDGE_SHADE[0], EDGE_SHADE[1], up)) : 0
    const shade = Math.max(0.88 * plain, low, sun)
    for (let c = 0; c < 3; c++) own[c][i] = clamp(logs[c][i] - shade * off[c], Math.log(0.008), Math.log(0.86))
  }
  // threads and ribs stand up where they are lighter
  const grey = own[0].map((_, i) => (own[0][i] + own[1][i] + own[2][i]) / 3)
  const [fine, broad] = [around(grey, height, 1.2), around(grey, height, 7)]
  const relief = fine.map((v, i) => clamp(v - broad[i], -0.5, 0.5))
  const strength = 2.2
  for (let y = 0; y < height + GUTTER; y++) {
    const r = Math.min(y, height - 1)
    for (let x = 0; x < WIDE; x++) {
      const i = r * WIDE + x
      const at = ((top + y) * WIDE + x) * 4
      const gx = relief[r * WIDE + ((x + 1) % WIDE)] - relief[r * WIDE + ((x + WIDE - 1) % WIDE)]
      const gy = relief[Math.min(height - 1, r + 1) * WIDE + x] - relief[Math.max(0, r - 1) * WIDE + x]
      const [nx, ny] = [clamp(-gx * strength, -0.6, 0.6), clamp(gy * strength, -0.6, 0.6)]
      maps.normal.data[at] = Math.round(127.5 + 127.5 * nx)
      maps.normal.data[at + 1] = Math.round(127.5 + 127.5 * ny)
      maps.normal.data[at + 2] = Math.round(127.5 + 127.5 * Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)))
      const seen = same ? smoothstep(0, 0.6, sure[i]) : 0
      for (let c = 0; c < 3; c++) {
        const colour = Math.max(0.004, Math.exp(own[c][i]) - EPS)
        maps.color.data[at + c] = Math.round(255 * linearToSrgb(colour))
        // where nobody looked, the shade fades to a half of what its mirror image has
        const glow = (Math.exp(logs[c][i]) - EPS) / colour
        maps.light.data[at + c] = lightByte(clamp(Math.exp(Math.log(Math.max(1e-3, glow)) * lerp(0.6, 1, seen)), 0.001, MOST_LIGHT))
      }
      maps.color.data[at + 3] = maps.normal.data[at + 3] = maps.light.data[at + 3] = 255
    }
  }
}
