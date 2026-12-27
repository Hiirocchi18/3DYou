/**
 * The person's own glasses, traced from the photo. The photo is unrolled onto a slightly curved sheet in front of the
 * eyes, in the space of the resting head. There both halves of a frame look the same, so the half that the camera sees
 * well tells what the other one is like, and what lies further out than the hinges are the arms on their way to the ears.
 */
import { floatImage, gaussianBlur, plane, pullPush, samplePlane, distanceTo, type FloatImage, type Plane } from '@/core/image'
import { clamp, lerp, smoothstep, solveSPD } from '@/core/linalg'
import { rasterTriangles } from '@/core/raster'
import type { Vec3 } from '@/core/vec'

/** How the camera sees a point of the resting head: its pixel, and how surely that pixel can show it, 0 to 1. */
export type Sight = (point: Vec3, out: { x: number; y: number }) => number

/** How surely a pixel shows glasses, and hair that can hang over them, 0 to 1. */
export interface Shown {
  glasses: number
  hair: number
}

export interface GlassesInput {
  /** Vertices of the resting person with the triangles of the skin. */
  rest: ArrayLike<number>
  triangles: ArrayLike<number>
  /** Centres of the left and the right eyeball at rest. */
  eyes: { l: Vec3; r: Vec3 }
  /** Skin beside the arms at the left and the right ear, at rest: above the ear, behind it and further down. */
  ears: { l: Vec3[]; r: Vec3[] }
  sight: Sight
  /** Direction to the camera in the space of the resting head. */
  towards: Vec3
  shown: (x: number, y: number, out: Shown) => void
  /** Linear colour of a pixel. */
  color: (x: number, y: number, out: number[]) => void
  /** The lenses are too dark to look through. */
  dark: boolean
  /** Without rims, or with rims of fine wire: the network only half sees them. */
  fine?: boolean
}

/** A sheet in front of the eyes. `u` runs to the left side of the person, `v` upwards, in metres. */
export interface Front {
  origin: Vec3
  /** How far the middle lies before the eyes, sideways of their middle, and how much it is turned. */
  depth: number
  shift: number
  roll: number
  /** Slope: the top lies further forward than the bottom. Radius of the bend around the face. */
  tilt: number
  bend: number
}

export interface Glasses {
  front: Front
  /** From the middle to the hinges. */
  half: number
  /** Signed distance to the edge of the frame, metres, positive inside, for `u` on either side. Lenses are holes. */
  frame: (u: number, v: number) => number
  /** The same for the lens. */
  lens: (u: number, v: number) => number
  /** Lowest and highest place of the front, middle of the lens and its size. */
  low: number
  high: number
  middle: [u: number, v: number]
  size: [width: number, height: number]
  /** Width of the rim. */
  rim: number
  /** Wire instead of plastic. */
  thin: boolean
  /** Centre line and height of the arms, from the hinge past the ear to the tip. */
  arms: { l: Arm; r: Arm }
  /** How much more a linear colour is like the glasses than like what is around them, as a log. */
  like: (rgb: ArrayLike<number>) => number
}

export interface Arm {
  path: Vec3[]
  /** Height at each point of the path. */
  tall: number[]
  /** The photo shows this one. */
  seen: boolean
}

const MM = 0.001
/** Cells of the unrolled photo, and the part of the face that it covers. */
const CELL = 0.35 * MM
const REACH = 84 * MM
const [LOW, HIGH] = [-48 * MM, 42 * MM]
const COLUMNS = Math.round(REACH / CELL)
const ROWS = Math.round((HIGH - LOW) / CELL)
const uOf = (i: number) => (i + 0.5) * CELL
const vOf = (j: number) => HIGH - (j + 0.5) * CELL
/** Slopes that a front usually has, and those that it can have. Only a face that looks aside shows how much it really leans. */
const TILTS = [0.05, 0.08, 0.11, 0.14, 0.17]
const LEANS = [0, 0.32]
const LEAN = 0.13
/** Usual curvature, and the least and the most of it. That, too, shows from the side alone. */
const CURVE = 3.6
const CURVES = [0.4, 6.5]
/** Sideways slope of the line of sight from which on depth and bend can be told. */
const ASIDE = 0.18
/** Between an eyeball's centre and the front. */
const DEPTHS = [21 * MM, 35 * MM]
/** Half the thickness of the front with the space that it needs before the skin. */
const ROOM = 2.4 * MM
/** Lenses have at least this area in square millimetres, and this one at most. */
const LENS = [320, 3200]
/** From the outer edge of the lens to the hinge. */
const PIECE = [2 * MM, 9 * MM]
/** Usual width of a rim at the top, the sides and the bottom. */
const RIMS = [4 * MM, 3.4 * MM, 2.6 * MM]
/** The edge of a lens is searched on so many rays from its middle, in such steps and between these distances. */
const RAYS = 96
const ALL = Array.from({ length: RAYS }, () => 1)
const STRIDE = 0.4 * MM
const SPAN = [6 * MM, 46 * MM]
/** Both sides of a front lie on each other as closely as this. */
const ALIKE = 1.4 * MM
/** Outlines are cut from one piece, so they have no wobble finer than this. */
const EVEN = 1 * MM
/** How much corners of the outline are rounded. */
const ROUND = 1.2 * MM
/** Rims thinner than this are made of wire. */
const WIRE = 2.1 * MM
/** What the network must see at least to call it a frame, and how much a picture changes at a plain edge. */
const FAINT = 0.34
const FULL = 0.5
/** Colours are compared as logs, and noise counts for less in the dark. */
const DIM = 0.004

/** A place on the sheet. */
export function onFront({ origin, depth, shift, roll, tilt, bend }: Front, u: number, v: number, before = 0): Vec3 {
  const [c, s] = [Math.cos(roll), Math.sin(roll)]
  return [origin[0] + shift + u * c - v * s, origin[1] + u * s + v * c, origin[2] + depth + v * tilt - (u * u) / (2 * bend) + before]
}

/** Direction of the sheet away from the face. */
export function frontNormal({ tilt, bend }: Front, u: number): Vec3 {
  const n: Vec3 = [u / bend, -tilt, 1]
  const l = Math.hypot(...n)
  return [n[0] / l, n[1] / l, n[2] / l]
}

export function traceGlasses(input: GlassesInput): Glasses | null {
  const { eyes, ears } = input
  const origin = [0, 1, 2].map((c) => (eyes.l[c] + eyes.r[c]) / 2) as Vec3
  const face = reliefOf(input, origin)
  const roll = Math.atan2(eyes.l[1] - eyes.r[1], eyes.l[0] - eyes.r[0])
  let front: Front = { origin, depth: 27 * MM, shift: 0, roll, tilt: 0.12, bend: 1 / CURVE }
  const aside = Math.abs(input.towards[0] / Math.max(0.3, input.towards[2])) > ASIDE
  // where the front lies decides what the photo shows on it, and what it shows decides where the nose carries it
  let further = 0
  const near = input.towards[0] >= 0 ? 1 : -1
  let like: Likeness = () => 0
  for (let round = 0; round < 3; round++) {
    const close = resting(input, front, face, aside && round > 0)
    if (!round) like = likeness(sideOf(input, close, near, COARSE), COARSE)
    front = centred(input, { ...close, depth: close.depth + further }, round, like)
    // seen from the side, glasses that sit further down the nose look as if they were shifted. The middle of the face is where they belong
    const slant = input.towards[0] / Math.max(0.3, input.towards[2])
    if (Math.abs(slant) < ASIDE) continue
    const before = clamp((clamp(front.shift, -MM, MM) - front.shift) / slant, -further, 9 * MM - further)
    further += before
    front = { ...front, depth: front.depth + before, shift: front.shift + before * slant }
  }
  // sides that do not lie on each other well enough would take pieces from each other
  for (const alike of [true, false]) {
    const half = halfOf(input, front, alike)
    const glasses = half && (input.fine ? fineOf : shapeOf)(input, front, half, ears)
    if (glasses) return glasses
  }
  return null
}

// ---------------------------------------------------------------- the photo on the sheet

const there: Shown = { glasses: 0, hair: 0 }

/** What the photo shows at a place of the sheet, and how much that can be trusted. */
function look(input: GlassesInput, front: Front, u: number, v: number, out: { shown: number; trust: number; x: number; y: number }): void {
  const n = frontNormal(front, u)
  const facing = n[0] * input.towards[0] + n[1] * input.towards[1] + n[2] * input.towards[2]
  const seen = facing > 0.05 ? input.sight(onFront(front, u, v), out) : 0
  out.shown = out.trust = 0
  if (seen <= 0) return
  input.shown(out.x, out.y, there)
  out.shown = there.glasses
  // hair hangs over the ends of many glasses. It says nothing about what is behind it
  out.trust = seen * facing ** 4 * (1 - smoothstep(0.25, 0.6, there.hair))
}

/** How far the resting face reaches forward, on a grid of millimetres around the eyes. */
function reliefOf({ rest, triangles }: GlassesInput, origin: Vec3): (x: number, y: number) => number {
  const [w, h] = [180, 120]
  const flat = new Float32Array((rest.length / 3) * 2)
  for (let i = 0; i < flat.length / 2; i++) {
    flat[i * 2] = (rest[i * 3] - origin[0]) / MM + w / 2
    flat[i * 2 + 1] = (rest[i * 3 + 1] - origin[1]) / MM + h / 2
  }
  const top = plane(w, h, -Infinity)
  rasterTriangles(flat, 2, triangles, w, h, (i, t, b0, b1, b2) => {
    const z = b0 * rest[triangles[t * 3] * 3 + 2] + b1 * rest[triangles[t * 3 + 1] * 3 + 2] + b2 * rest[triangles[t * 3 + 2] * 3 + 2]
    if (z > top.data[i]) top.data[i] = z
  })
  return (x, y) => {
    const [i, j] = [Math.floor((x - origin[0]) / MM + w / 2), Math.floor((y - origin[1]) / MM + h / 2)]
    return i < 0 || j < 0 || i >= w || j >= h ? -Infinity : top.data[j * w + i]
  }
}

/** The front lies on the nose, or on brows and cheeks where they reach further. Unless its lean is `known`, it leans so that it gets close to the face. */
function resting(input: GlassesInput, front: Front, face: (x: number, y: number) => number, known: boolean): Front {
  const wanted: { v: number; need: number }[] = []
  const at = { shown: 0, trust: 0, x: 0, y: 0 }
  for (let v = LOW; v < HIGH; v += 1.2 * MM)
    for (let u = -58 * MM; u <= 58 * MM; u += 1.2 * MM) {
      look(input, front, u, v, at)
      if (at.shown < 0.4 || at.trust < 0.08) continue
      const [x, y, z] = onFront(front, u, v)
      const skin = face(x, y)
      if (skin > -Infinity) wanted.push({ v, need: skin + ROOM - (z - v * front.tilt - front.depth) })
    }
  if (wanted.length < 30) return front
  const fits = (known ? [front.tilt] : TILTS).map((tilt) => {
    const list = wanted.map(({ v, need }) => need - v * tilt).sort((a, b) => a - b)
    // the last few places are errors of a pixel or two at the edge of the nose
    return { tilt, depth: list[Math.floor(list.length * 0.985)] }
  })
  const best = fits.reduce((a, b) => (b.depth + 0.02 * Math.abs(b.tilt - LEAN) < a.depth + 0.02 * Math.abs(a.tilt - LEAN) ? b : a))
  return { ...front, tilt: best.tilt, depth: clamp(best.depth, DEPTHS[0], DEPTHS[1]) }
}

/** Pictures of both sides of the sheet at one place, softened. What it shows at places close by is looked up along the line of sight. */
interface Soft {
  front: Front
  towards: Vec3
  /** The left and the right side: glasses times trust, and trust. */
  sides: [FloatImage, FloatImage]
}
/** Cells of these pictures, and how much they are softened from round to round. */
const COARSE = 0.7 * MM
const SOFT = [2.2 * MM, 1.1 * MM, 0.6 * MM]

function softly(input: GlassesInput, front: Front, like: Likeness, soft: number): Soft {
  const sides = [1, -1].map((side) => {
    const seen = sideOf(input, front, side, COARSE)
    const { data } = sharpened(seen, like, input.dark)
    const parts = [{ ...seen.trust, data: data.map((v, k) => v * seen.trust.data[k]) }, seen.trust].map((part) => gaussianBlur(part, soft / COARSE).data)
    const both = floatImage(seen.trust.width, seen.trust.height, 2)
    for (let k = 0; k < data.length; k++) for (const c of [0, 1]) both.data[k * 2 + c] = parts[c][k]
    return both
  }) as [FloatImage, FloatImage]
  return { front, towards: input.towards, sides }
}

/** What the softened pictures show at a place of a front that lies a little differently. */
function through({ front, towards, sides }: Soft, tried: Front, u: number, v: number, out: [shown: number, trust: number]): void {
  const [c, s] = [Math.cos(front.roll), Math.sin(front.roll)]
  let [x, y, z] = onFront(tried, u, v)
  let [a, b] = [0, 0]
  for (let turn = 0; turn < 3; turn++) {
    const [dx, dy] = [x - front.origin[0] - front.shift, y - front.origin[1]]
    a = dx * c + dy * s
    b = dy * c - dx * s
    const off = (z - (front.origin[2] + front.depth + b * front.tilt - (a * a) / (2 * front.bend))) / Math.max(0.2, towards[2])
    x -= off * towards[0]
    y -= off * towards[1]
    z -= off * towards[2]
  }
  const image = sides[a >= 0 ? 0 : 1]
  const [px, py] = [Math.abs(a) / COARSE - 0.5, (HIGH - b) / COARSE - 0.5]
  out[0] = out[1] = 0
  if (px > image.width - 1 || py < 0 || py > image.height - 1) return
  const [i, j] = [Math.max(0, Math.floor(px)), Math.floor(py)]
  const [fx, fy] = [clamp(px - i, 0, 1), py - j]
  const [i1, j1] = [Math.min(i + 1, image.width - 1), Math.min(j + 1, image.height - 1)]
  const { data, width: w } = image
  for (let q = 0; q < 2; q++)
    out[q] = (data[(j * w + i) * 2 + q] * (1 - fx) + data[(j * w + i1) * 2 + q] * fx) * (1 - fy) + (data[(j1 * w + i) * 2 + q] * (1 - fx) + data[(j1 * w + i1) * 2 + q] * fx) * fy
  if (out[1] > 1e-3) out[0] /= out[1]
  else out[0] = out[1] = 0
}

/**
 * Moves, turns, bends and leans the sheet until its left half looks like its right one. A face that looks aside shows the lower
 * edges of a front that leans more than the sheet too far on one side, both of them.
 */
function centred(input: GlassesInput, front: Front, round: number, like: Likeness): Front {
  const soft = softly(input, front, like, SOFT[round])
  const step = [2, 1.4, 1][round] * MM
  const slant = Math.abs(input.towards[0] / Math.max(0.3, input.towards[2]))
  const aside = slant > ASIDE
  const [left, right]: [number, number][] = [[0, 0], [0, 0]]
  const score = (tried: Front) => {
    let [both, any] = [0, 0]
    for (let v = LOW; v < HIGH; v += step)
      for (let u = step / 2; u < 70 * MM; u += step) {
        through(soft, tried, u, v, left)
        if (!left[1]) continue
        through(soft, tried, -u, v, right)
        const w = Math.sqrt(left[1] * right[1])
        both += w * Math.min(left[0], right[0])
        any += w * Math.max(left[0], right[0])
      }
    const off = [tried.shift / ((4 + 12 * slant) * MM), (tried.roll - front.roll) / 0.08, (1 / tried.bend - CURVE) / 5, (tried.tilt - LEAN) / 0.3]
    return any ? both / any - 0.05 * (off[0] * off[0] + off[1] * off[1] + off[2] * off[2] + off[3] * off[3]) : 0
  }
  let best = front
  let top = score(front)
  const attempt = (tried: Front) => {
    const value = score(tried)
    if (value <= top) return false
    ;[top, best] = [value, tried]
    return true
  }
  if (!round) {
    const reach = aside ? 8 : 4
    for (let i = -reach; i <= reach; i++) for (const curve of aside ? [0.8, 2.4, CURVE, 5.4] : [CURVE]) attempt({ ...front, shift: i * 1.8 * MM, bend: 1 / curve })
  }
  // in ever smaller steps, shift and bend together, as each can hide a part of the other
  for (const fine of [[1.6, 0.8], [0.8, 0.4], [0.5, 0.25]][round])
    for (let turn = 0; turn < 8; turn++) {
      const from = best
      let better = false
      for (const i of [-1, 0, 1])
        for (const k of aside ? [-1, 0, 1] : [0]) {
          if (!i && !k) continue
          const curve = clamp(1 / from.bend + k * fine * 0.8, CURVES[0], CURVES[1])
          better = attempt({ ...from, shift: from.shift + i * fine * MM, bend: 1 / curve }) || better
        }
      for (const k of [-1, 1]) better = attempt({ ...best, roll: best.roll + k * fine * 0.016 }) || better
      if (aside) for (const k of [-1, 1]) better = attempt({ ...best, tilt: clamp(best.tilt + k * fine * 0.025, LEANS[0], LEANS[1]) }) || better
      if (!better) break
    }
  return best
}

// ---------------------------------------------------------------- one half of the front

interface Half {
  /** How much a cell belongs to the glasses, 0 to 1, from the middle to beyond the hinge. */
  shown: Plane
  /** The same for the side that the camera sees less of, with how much that can be trusted. */
  far: Plane
  farTrust: Plane
  /** Brightness as a log. */
  level: Plane
  like: Likeness
  /** How well a colour goes with those of certain cells: more than nothing if it could be one of them. */
  plastic: (cells: (k: number) => boolean) => Likeness | null
}

/** Takes the logs of a colour. */
type Likeness = (r: number, g: number, b: number) => number

interface Side {
  shown: Plane
  trust: Plane
  /** Logs of the colours. */
  color: FloatImage
}

/** The sheet as one side of the photo shows it. */
function sideOf(input: GlassesInput, front: Front, side: number, cell = CELL): Side {
  const [w, h] = [Math.round(REACH / cell), Math.round((HIGH - LOW) / cell)]
  const out: Side = { shown: plane(w, h), trust: plane(w, h), color: floatImage(w, h, 3) }
  const at = { shown: 0, trust: 0, x: 0, y: 0 }
  const rgb = [0, 0, 0]
  for (let j = 0, k = 0; j < h; j++)
    for (let i = 0; i < w; i++, k++) {
      look(input, front, (i + 0.5) * cell * side, HIGH - (j + 0.5) * cell, at)
      if (at.trust <= 0) continue
      out.shown.data[k] = at.shown
      out.trust.data[k] = at.trust
      input.color(at.x, at.y, rgb)
      for (let c = 0; c < 3; c++) out.color.data[k * 3 + c] = Math.log(Math.max(0, rgb[c]) + DIM)
    }
  return out
}

/** A cloud of colours: how likely each other colour belongs to it, as a log. */
function cloud(color: FloatImage, picked: number[]): Likeness | null {
  if (picked.length < 40) return null
  const { data } = color
  const mean = [0, 1, 2].map((c) => picked.reduce((sum, k) => sum + data[k * 3 + c], 0) / picked.length)
  const spread = [0, 0, 0, 0, 0, 0]
  for (const k of picked) {
    const [a, b, c] = [data[k * 3] - mean[0], data[k * 3 + 1] - mean[1], data[k * 3 + 2] - mean[2]]
    const each = [a * a, a * b, a * c, b * b, b * c, c * c]
    for (let i = 0; i < 6; i++) spread[i] += each[i] / picked.length
  }
  for (const i of [0, 3, 5]) spread[i] += 0.04
  const [xx, xy, xz, yy, yz, zz] = spread
  const size = xx * (yy * zz - yz * yz) - xy * (xy * zz - yz * xz) + xz * (xy * yz - yy * xz)
  const [ixx, ixy, ixz, iyy, iyz, izz] = [yy * zz - yz * yz, xz * yz - xy * zz, xy * yz - xz * yy, xx * zz - xz * xz, xy * xz - xx * yz, xx * yy - xy * xy].map((v) => v / size)
  const base = -0.5 * Math.log(size)
  return (r, g, b) => {
    const [x, y, z] = [r - mean[0], g - mean[1], b - mean[2]]
    return base - 0.5 * (ixx * x * x + iyy * y * y + izz * z * z + 2 * (ixy * x * y + ixz * x * z + iyz * y * z))
  }
}

/** Tells colours that could be those of certain cells from others. */
function familiar({ trust, color }: Side, cells: (k: number) => boolean): Likeness | null {
  const picked: number[] = []
  for (let k = 0; k < trust.data.length; k++) if (trust.data[k] > 0.05 && cells(k)) picked.push(k)
  const { data } = color
  const own = cloud(color, picked)
  if (!own) return null
  const usual = picked.map((k) => own(data[k * 3], data[k * 3 + 1], data[k * 3 + 2])).sort((a, b) => a - b)[picked.length >> 1]
  return (r, g, b) => own(r, g, b) - usual + 3.5
}

/** Colours of the glasses against those around them, from places where the network is sure. */
function likeness({ shown, trust, color }: Side, cell = CELL): Likeness {
  const certain = shown.data.filter((v, k) => trust.data[k] > 0.05 && v > 0.3).sort()
  if (certain.length < 60) return () => 0
  const sure = 0.85 * certain[Math.floor(certain.length * 0.8)]
  const near = distanceTo({ ...shown, data: shown.data.map((v) => (v > sure ? 1 : 0)) }).data
  const [own, other]: number[][] = [[], []]
  for (let k = 0; k < shown.data.length; k++) {
    if (trust.data[k] <= 0.05) continue
    if (shown.data[k] > sure) own.push(k)
    else if (shown.data[k] < 0.1 && near[k] < (9 * MM) / cell) other.push(k)
  }
  const [a, b] = [cloud(color, own), cloud(color, other)]
  return a && b ? (r, g, z) => a(r, g, z) - b(r, g, z) : () => 0
}

/** The network says where the glasses are. Where exactly they end, the colours of the photo say better, above all along thin rims. */
function sharpened({ shown, color, trust }: Side, like: Likeness, dark: boolean): Plane {
  const most = dark ? 0.8 : 1.9
  const around = gaussianBlur(shown, (0.6 * MM * shown.width) / REACH).data
  const { data } = color
  return {
    ...shown,
    data: shown.data.map((v, k) => {
      const p = clamp(Math.max(v, around[k] * 0.9), 0.02, 0.98)
      const odds = Math.log(p / (1 - p)) + (trust.data[k] > 0 ? clamp(like(data[k * 3], data[k * 3 + 1], data[k * 3 + 2]), -most, most) : 0)
      return 1 / (1 + Math.exp(-odds))
    }),
  }
}

/** Both sides of the front in one picture. Unless `alike`, it also has what only one of them shows. */
function halfOf(input: GlassesInput, front: Front, alike: boolean): Half | null {
  const near = input.towards[0] >= 0 ? 1 : -1
  const [seen, other] = [near, -near].map((side) => sideOf(input, front, side))
  const like = likeness(seen)
  const sharp = [seen, other].map((side) => sharpened(side, like, input.dark))
  const wide = sharp.map((side) => widest(side, ALIKE).data)
  // a front looks the same on both sides: what only one of them shows is the shadow of an arm on the cheek, or a brow
  const [a, b] = [0, 1].map((n) => {
    const [mine, others] = n ? [other.trust.data, seen.trust.data] : [seen.trust.data, other.trust.data]
    if (!alike) return sharp[n].data
    return sharp[n].data.map((v, k) => v * lerp(1, smoothstep(0.08, 0.3, wide[1 - n][k]), smoothstep(0.1, 0.3, others[k] / (mine[k] + 1e-6))))
  })
  const both = floatImage(COLUMNS, ROWS, 2)
  const trust = plane(COLUMNS, ROWS)
  const level = ({ color: { data } }: Side, k: number) => (data[k * 3] + 2 * data[k * 3 + 1] + data[k * 3 + 2]) / 4
  let sum = 0
  for (let k = 0; k < trust.data.length; k++) {
    const [p, q] = [seen.trust.data[k], other.trust.data[k]]
    if (p + q > 1e-4) {
      both.data[k * 2] = (a[k] * p + b[k] * q) / (p + q)
      both.data[k * 2 + 1] = (level(seen, k) * p + level(other, k) * q) / (p + q)
    }
    trust.data[k] = Math.min(1, (p + q) * 4)
    sum += trust.data[k]
  }
  if (sum < trust.data.length * 0.2) return null
  pullPush(both, trust)
  const part = (c: number): Plane => ({ width: COLUMNS, height: ROWS, data: Float32Array.from(trust.data, (_, k) => both.data[k * 2 + c]) })
  return { shown: gaussianBlur(part(0), 1.5), far: { ...trust, data: b }, farTrust: other.trust, level: part(1), like, plastic: (cells) => familiar(seen, cells) }
}

/** Cells that cannot be reached from the outside without crossing the frame. */
function enclosed(frame: Plane): Uint8Array {
  const { width: w, height: h, data } = frame
  const open = new Uint8Array(w * h)
  const queue: number[] = []
  const add = (k: number) => {
    if (open[k] || data[k] > 0.5) return
    open[k] = 1
    queue.push(k)
  }
  for (let i = 0; i < w; i++) {
    add(i)
    add((h - 1) * w + i)
  }
  for (let j = 0; j < h; j++) add(j * w + w - 1)
  while (queue.length) {
    const k = queue.pop()!
    const i = k % w
    if (i) add(k - 1)
    if (i < w - 1) add(k + 1)
    if (k >= w) add(k - w)
    if (k < w * (h - 1)) add(k + w)
  }
  return open.map((v, k) => (v || data[k] > 0.5 ? 0 : 1))
}

interface Piece {
  cells: Uint8Array
  /** Square millimetres. */
  area: number
  left: number
  right: number
  top: number
  low: number
}

/** The largest connected part of a set of cells. */
function largest(cells: Uint8Array): Piece | null {
  const seen = new Uint8Array(cells.length)
  let best: number[] = []
  for (let start = 0; start < cells.length; start++) {
    if (!cells[start] || seen[start]) continue
    const list = [start]
    seen[start] = 1
    for (let n = 0; n < list.length; n++) {
      const k = list[n]
      const i = k % COLUMNS
      for (const next of [i ? k - 1 : -1, i < COLUMNS - 1 ? k + 1 : -1, k - COLUMNS, k + COLUMNS]) {
        if (next < 0 || next >= cells.length || !cells[next] || seen[next]) continue
        seen[next] = 1
        list.push(next)
      }
    }
    if (list.length > best.length) best = list
  }
  if (!best.length) return null
  const out: Piece = { cells: new Uint8Array(cells.length), area: (best.length * CELL * CELL) / (MM * MM), left: COLUMNS, right: 0, top: ROWS, low: 0 }
  for (const k of best) {
    const [i, j] = [k % COLUMNS, (k / COLUMNS) | 0]
    out.cells[k] = 1
    out.left = Math.min(out.left, i)
    out.right = Math.max(out.right, i)
    out.top = Math.min(out.top, j)
    out.low = Math.max(out.low, j)
  }
  return out
}

/** Closes gaps of so many millimetres in a thin frame. */
function closed(from: Plane, gap: number): Plane {
  const r = Math.ceil((gap * MM) / CELL / 2)
  const spread = (p: Plane, sign: number) => {
    const out = plane(p.width, p.height)
    for (let j = 0; j < p.height; j++)
      for (let i = 0; i < p.width; i++) {
        let best = -Infinity
        for (let b = -r; b <= r; b++)
          for (let a = -r; a <= r; a++) {
            if (a * a + b * b > r * r + 1) continue
            const [x, y] = [Math.abs(i + a), clamp(j + b, 0, p.height - 1)]
            best = Math.max(best, sign * p.data[y * p.width + Math.min(p.width - 1, x)])
          }
        out.data[j * p.width + i] = sign * best
      }
    return out
  }
  return spread(spread(from, 1), -1)
}

/** Without specks that hang nowhere. */
function onlyMain(from: Plane): Plane {
  const main = largest(Uint8Array.from(from.data, (v) => (v > 0.35 ? 1 : 0)))
  return main ? { ...from, data: from.data.map((v, k) => (main.cells[k] ? v : 0)) } : from
}

/** Without whatever is narrower than twice so many millimetres. */
function opened(from: Plane, radius: number): Plane {
  const r = (radius * MM) / CELL
  const inside = distanceTo({ ...from, data: from.data.map((v) => (v > 0.5 ? 0 : 1)) })
  const near = distanceTo({ ...from, data: inside.data.map((d) => (d > r ? 1 : 0)) })
  return { ...from, data: from.data.map((v, k) => (v > 0.5 && near.data[k] > r + 0.5 ? 0 : v)) }
}

// ---------------------------------------------------------------- frame, lenses and arms

/** Short straight pieces of the line where a plane crosses one half, as x and y of both ends. */
export function outlineOf({ width: w, height: h, data }: Plane): Float64Array {
  const out: number[] = []
  const around = [[0, 0], [1, 0], [1, 1], [0, 1]]
  for (let j = 0; j < h - 1; j++)
    for (let i = 0; i < w - 1; i++) {
      const values = around.map(([a, b]) => data[(j + b) * w + i + a] - 0.5)
      if (values.every((v) => v > 0) || values.every((v) => v <= 0)) continue
      const crossings: number[] = []
      for (let k = 0; k < 4; k++) {
        const [a, b] = [values[k], values[(k + 1) % 4]]
        if (a > 0 === b > 0) continue
        const t = a / (a - b)
        const [p, q] = [around[k], around[(k + 1) % 4]]
        crossings.push(i + p[0] + (q[0] - p[0]) * t + 0.5, j + p[1] + (q[1] - p[1]) * t + 0.5)
      }
      out.push(...crossings)
    }
  return Float64Array.from(out)
}

/** Distance from a place to an outline. */
export function toOutline(outline: Float64Array, x: number, y: number): number {
  let best = Infinity
  for (let k = 0; k < outline.length; k += 4) {
    const ax = outline[k]
    const ay = outline[k + 1]
    const dx = outline[k + 2] - ax
    const dy = outline[k + 3] - ay
    const long = dx * dx + dy * dy
    let t = long ? ((x - ax) * dx + (y - ay) * dy) / long : 0
    t = t < 0 ? 0 : t > 1 ? 1 : t
    const ox = ax + dx * t - x
    const oy = ay + dy * t - y
    const d = ox * ox + oy * oy
    if (d < best) best = d
  }
  return Math.sqrt(best)
}

type Signed = (u: number, v: number) => number

/** Signed distance, positive inside, to the edge of what a plane of one half shows. The other half is its mirror image. */
function signed(cells: Plane): Signed {
  // the middle of the bridge is no edge, so the picture goes on beyond it for a while
  const extra = Math.round((12 * MM) / CELL)
  const wide = plane(COLUMNS + extra, ROWS)
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < wide.width; i++) wide.data[j * wide.width + i] = cells.data[j * COLUMNS + (i < extra ? extra - 1 - i : i - extra)]
  const outline = outlineOf(wide)
  const field = plane(COLUMNS, ROWS)
  if (outline.length)
    for (let j = 0, k = 0; j < ROWS; j++) for (let i = 0; i < COLUMNS; i++, k++) field.data[k] = toOutline(outline, i + extra + 0.5, j + 0.5) * CELL * (cells.data[k] > 0.5 ? 1 : -1)
  else field.data.fill(-1)
  return (u, v) => samplePlane(field, Math.abs(u) / CELL, (HIGH - v) / CELL)
}

/** The largest value within so many metres of each cell, first along the rows and then along the columns. */
function widest({ data }: Plane, radius: number): Plane {
  const r = Math.round(radius / CELL)
  const [rows, out] = [plane(COLUMNS, ROWS), plane(COLUMNS, ROWS)]
  for (let j = 0; j < ROWS; j++)
    for (let i = 0; i < COLUMNS; i++) {
      let best = 0
      for (let a = -r; a <= r; a++) best = Math.max(best, data[j * COLUMNS + Math.min(COLUMNS - 1, Math.abs(i + a))])
      rows.data[j * COLUMNS + i] = best
    }
  for (let j = 0; j < ROWS; j++)
    for (let i = 0; i < COLUMNS; i++) {
      let best = 0
      for (let b = -r; b <= r; b++) best = Math.max(best, rows.data[clamp(j + b, 0, ROWS - 1) * COLUMNS + i])
      out.data[j * COLUMNS + i] = best
    }
  return out
}

/** Glasses count as much where the network sees them only faintly, which happens along thin rims. */
function evened(shown: Plane): Plane {
  const around = gaussianBlur(widest(shown, 2.4 * MM), Math.round((2.4 * MM) / CELL) / 2)
  return { ...shown, data: shown.data.map((v, k) => Math.min(1, v / clamp(around.data[k], FAINT, 1))) }
}

/** Dark lenses count as glasses, except where they mirror something bright. The gap between two bridges stays open. */
function tinted(shown: Plane): Plane {
  const inside = enclosed(shown)
  return { ...shown, data: shown.data.map((v, k) => (inside[k] && uOf(k % COLUMNS) > 12 * MM ? 1 : v)) }
}

/** The outline with the lens filled in: whatever the frame encloses, or if it is open somewhere, what lies between its parts. */
function filled(shown: Plane): Plane | null {
  for (const gap of [0, 1.2, 2.4, 4]) {
    const solid = gap ? closed(shown, gap) : shown
    const lens = largest(enclosed(solid))
    if (lens && lens.area > LENS[0] && lens.area < LENS[1]) return { ...shown, data: shown.data.map((v, k) => (lens.cells[k] ? 1 : Math.max(v, solid.data[k]))) }
  }
  const [rows, columns] = [Array.from({ length: ROWS }, () => [COLUMNS, -1]), Array.from({ length: COLUMNS }, () => [ROWS, -1])]
  shown.data.forEach((v, k) => {
    if (v <= 0.5) return
    const [i, j] = [k % COLUMNS, (k / COLUMNS) | 0]
    rows[j] = [Math.min(rows[j][0], i), Math.max(rows[j][1], i)]
    columns[i] = [Math.min(columns[i][0], j), Math.max(columns[i][1], j)]
  })
  const between = shown.data.map((v, k) => {
    const [i, j] = [k % COLUMNS, (k / COLUMNS) | 0]
    return i > rows[j][0] && i < rows[j][1] && j > columns[i][0] && j < columns[i][1] ? 1 : v
  })
  const piece = largest(Uint8Array.from(between, (v) => (v > 0.5 ? 1 : 0)))
  return piece && piece.area > LENS[0] ? { ...shown, data: between } : null
}

/**
 * The edge of the lens as distances from its middle on rays all around: the smooth closed line inside of the frame along
 * which the picture changes most. Where nothing changes, as between black rims and black lenses, it keeps the usual
 * distance from the edge of `body`, the outline without the bridge and the pieces that hold the hinges.
 */
function lensLine(outer: Signed, body: Signed, picture: Plane, [cu, cv]: [number, number], usual: number[]): Float64Array {
  const count = Math.round((SPAN[1] - SPAN[0]) / STRIDE)
  const [rim, inside] = [4, 6]
  const cost = new Float32Array(RAYS * count)
  const line = new Float64Array(count + rim + inside + 2)
  for (let n = 0; n < RAYS; n++) {
    const angle = (n / RAYS) * 2 * Math.PI
    const [du, dv] = [Math.cos(angle), Math.sin(angle)]
    // sums along the ray, so that means over its pieces are cheap
    for (let k = 1; k < line.length; k++) {
      const r = SPAN[0] + (k - 1 - inside) * STRIDE
      line[k] = line[k - 1] + samplePlane(picture, Math.abs(cu + du * r) / CELL, (HIGH - cv - dv * r) / CELL)
    }
    const width = dv > 0 ? lerp(usual[1], usual[0], smoothstep(0.3, 0.9, dv)) : lerp(usual[1], usual[2], smoothstep(0.3, 0.9, -dv))
    // the outermost part of the rim mixes with what is around it
    let last = 0
    while (last < count && outer(cu + du * (SPAN[0] + last * STRIDE), cv + dv * (SPAN[0] + last * STRIDE)) > 0.7 * MM) last++
    for (let k = 0; k < count; k++) {
      const r = SPAN[0] + k * STRIDE
      const [u, v] = [cu + du * r, cv + dv * r]
      if (u < 4.5 * MM || outer(u, v) < 0.9 * MM) {
        cost[n * count + k] = 5 + k * 0.1
        continue
      }
      const at = k + inside
      const wide = Math.min(rim, last - k)
      const change = wide < 2 ? 0 : Math.abs((line[at + wide + 1] - line[at + 1]) / wide - (line[at] - line[at - inside]) / inside)
      const off = (body(u, v) - width) / (3 * MM)
      cost[n * count + k] = 0.35 * Math.min(6, off * off) - Math.min(1, change / FULL)
    }
  }
  return closedPath(cost, count).line
}

/**
 * The edge of a dark lens in a dark rim. Between them there is little to see but reflections, which pull the line that was `found` up
 * and down. The outline is clear, so the edge keeps an even distance from it: the usual one of the found line.
 */
export function insideOf(body: Signed, [cu, cv]: [number, number], found: ArrayLike<number>): Float64Array {
  const outline = Array.from({ length: RAYS }, (_, n) => {
    const [du, dv] = [Math.cos((n / RAYS) * 2 * Math.PI), Math.sin((n / RAYS) * 2 * Math.PI)]
    const at = (r: number) => body(cu + du * r, cv + dv * r)
    let r = SPAN[0]
    while (r < SPAN[1] + RIMS[0] && at(r + STRIDE) > 0) r += STRIDE
    const [a, b] = [at(r), at(r + STRIDE)]
    return a > 0 && b <= 0 ? r + (STRIDE * a) / (a - b) : r
  })
  const even = waves(outline, ALL, 9)
  const rim = waves(outline.map((r, n) => clamp(r - found[n], 1.2 * MM, 1.6 * RIMS[0])), ALL, 2)
  return bulging(even.map((r, n) => r - rim[n]))
}

/** Lenses bulge outwards everywhere: the closest line around the given one that does. All lines are distances on rays. */
export function bulging(rays: Float64Array): Float64Array {
  const step = (2 * Math.PI) / rays.length
  return rays.map((own, n) => {
    let most = own
    for (let i = 1; i * step < Math.PI; i++)
      for (let j = 1; (i + j) * step < Math.PI - 1e-6; j++) {
        // where the chord between the rays on either side crosses this one
        const [a, b] = [rays[(n - i + rays.length) % rays.length], rays[(n + j) % rays.length]]
        most = Math.max(most, (a * b * Math.sin((i + j) * step)) / (a * Math.sin(i * step) + b * Math.sin(j * step)))
      }
    return most
  })
}

/** The cheapest smooth closed line through costs on rays, as distances from their middle, and what it costs in the mean. */
function closedPath(cost: Float32Array, count: number): { line: Float64Array; mean: number } {
  // the best path twice around, of which the middle is taken, so that its ends meet
  const most = 6
  const moves = most * 2 + 1
  const long = RAYS * 2
  let sums = new Float32Array(count * moves)
  const from = new Int8Array(long * count * moves)
  for (let k = 0; k < count; k++) for (let m = 0; m < moves; m++) sums[k * moves + m] = cost[k]
  for (let n = 1; n < long; n++) {
    const next = new Float32Array(count * moves).fill(1e9)
    for (let k = 0; k < count; k++) {
      const own = cost[(n % RAYS) * count + k]
      for (let m = 0; m < moves; m++) {
        const before = k - (m - most)
        if (before < 0 || before >= count) continue
        let [best, move] = [1e9, 0]
        for (let q = 0; q < moves; q++) {
          const value = sums[before * moves + q] + 0.1 * (m - q) * (m - q)
          if (value < best) [best, move] = [value, q]
        }
        next[k * moves + m] = best + own
        from[(n * count + k) * moves + m] = move
      }
    }
    sums = next
  }
  let state = 0
  for (let k = 1; k < sums.length; k++) if (sums[k] < sums[state]) state = k
  let [k, m] = [Math.floor(state / moves), state % moves]
  const found = new Float64Array(RAYS)
  let mean = 0
  for (let n = long - 1; n > 0; n--) {
    if (n >= RAYS / 2 && n < RAYS * 1.5) {
      found[n % RAYS] = SPAN[0] + k * STRIDE
      mean += cost[(n % RAYS) * count + k] / RAYS
    }
    const move = from[(n * count + k) * moves + m]
    k -= m - most
    m = move
  }
  const soft = [0.06, 0.24, 0.4, 0.24, 0.06]
  return { line: found.map((_, n) => soft.reduce((sum, w, i) => sum + w * found[(n + i - 2 + RAYS) % RAYS], 0)), mean }
}

/** Half the usual width and height of a lens, and how far one may be from that. */
const USUAL = [26 * MM, 14.5 * MM]
const OTHER = 8 * MM
/** Where the middle of a lens is looked for: aside of the nose, and above and below the middle of the eyes. */
const MIDDLES: [number, number][] = [-1, -7, -13].map((v) => [33 * MM, v * MM])
/** Share of the edge that has to show as a line in the photo. */
const DRAWN = 0.45
/** Width of the edge of a glass, and height of the bars that hold it. */
const [EDGE, BAR] = [1 * MM, 1.5 * MM]
/** So far bars go on over the glass at the nose and at the hinge, and from the glass to the hinge. */
const [HOLDS, OUTER] = [[4.5 * MM, 5.5 * MM], 5 * MM]

/**
 * Glasses without rims, or with rims of fine wire. The network does not see enough of them, but in the photo the edge of the glass
 * is a fine closed line around either eye, lighter or darker than both its sides. A bar over the nose and pieces at the hinges hold it.
 */
function fineOf(input: GlassesInput, front: Front, half: Half, ears: GlassesInput['ears']): Glasses | null {
  const [fine, wide] = [0.25, 1.1].map((mm) => gaussianBlur(half.level, (mm * MM) / CELL).data)
  const lines: Plane = { ...half.level, data: fine.map((v, k) => v - wide[k]) }
  const strong = Array.from(lines.data).filter((_, k) => uOf(k % COLUMNS) > 8 * MM && uOf(k % COLUMNS) < 70 * MM && Math.abs(vOf((k / COLUMNS) | 0) + 8 * MM) < 24 * MM).map(Math.abs).sort((a, b) => a - b)
  const unit = strong[Math.floor(strong.length * 0.93)] || 1
  const count = Math.round((SPAN[1] - SPAN[0]) / STRIDE)
  const place = (u: number, v: number): [number, number] => [Math.abs(u) / CELL, (HIGH - v) / CELL]
  const ways = Array.from({ length: RAYS }, (_, n) => [Math.cos((n / RAYS) * 2 * Math.PI), Math.sin((n / RAYS) * 2 * Math.PI)])
  let best: { line: Float64Array; mean: number; middle: [number, number]; sign: number } | null = null
  for (const middle of MIDDLES)
    for (const sign of [1, -1]) {
      const cost = new Float32Array(RAYS * count)
      ways.forEach(([du, dv], n) => {
        // a rectangle with round corners
        const usual = ((Math.abs(du) / USUAL[0]) ** 4 + (Math.abs(dv) / USUAL[1]) ** 4) ** -0.25
        for (let k = 0; k < count; k++) {
          const r = SPAN[0] + k * STRIDE
          const [u, v] = [middle[0] + du * r, middle[1] + dv * r]
          if (u < 4.5 * MM || u > REACH - 2 * MM || v < LOW + 2 * MM || v > HIGH - 2 * MM) cost[n * count + k] = 5 + k * 0.1
          else cost[n * count + k] = 0.2 * Math.min(6, ((r - usual) / OTHER) ** 2) - clamp((sign * samplePlane(lines, ...place(u, v))) / unit, -0.5, 1) - 0.4 * samplePlane(half.shown, ...place(u, v))
        }
      })
      const found = closedPath(cost, count)
      if (!best || found.mean < best.mean) best = { ...found, middle, sign }
    }
  const { line, middle, sign } = best!
  const drawnAt = ways.map(([du, dv], n) => (sign * samplePlane(lines, ...place(middle[0] + du * line[n], middle[1] + dv * line[n]))) / unit > 0.35)
  if (drawnAt.filter(Boolean).length < DRAWN * RAYS) return null
  const edge = waves(line, drawnAt.map((v) => (v ? 1 : 0.15)), 9)
  const glass = signed(drawn((u, v) => at(edge, u - middle[0], v - middle[1]) - Math.hypot(u - middle[0], v - middle[1])))
  const across = ways.map(([du], n) => middle[0] + du * edge[n])
  const [nasal, outmost] = [Math.min(...across), Math.max(...across)]
  const [top, bottom] = extent(drawn(glass))
  if (nasal < 3 * MM || outmost < 38 * MM || top - bottom < 16 * MM) return null
  const hinge = Math.min(outmost + OUTER, REACH - 2 * MM)

  /** How high something runs between two places aside of the nose: where the network sees it, the line in the photo tells the rest. */
  const heightOf = (from: number, to: number, otherwise: number): number => {
    let [sum, weight] = [0, 0]
    for (let i = Math.max(0, Math.round(from / CELL)); i < Math.min(COLUMNS, to / CELL); i++)
      for (let j = 0; j < ROWS; j++) {
        if (vOf(j) > top + 4 * MM || vOf(j) < bottom) continue
        const w = half.shown.data[j * COLUMNS + i] ** 2 * (0.1 + clamp(Math.abs(lines.data[j * COLUMNS + i]) / unit, 0, 2))
        sum += w * vOf(j)
        weight += w
      }
    return weight > 0.5 ? sum / weight : otherwise
  }
  const usual = top - 0.3 * (top - bottom)
  const [bridge, held, last] = [heightOf(0, 3 * MM, usual), heightOf(nasal, nasal + HOLDS[0], usual), heightOf(outmost - 2 * MM, hinge, usual)]
  /** A bar with round ends between two places. */
  const bar = (a: [number, number], b: [number, number]): Signed => {
    const [du, dv] = [b[0] - a[0], b[1] - a[1]]
    return (u, v) => {
      const t = clamp(((Math.abs(u) - a[0]) * du + (v - a[1]) * dv) / (du * du + dv * dv), 0, 1)
      return BAR / 2 - Math.hypot(Math.abs(u) - a[0] - t * du, v - a[1] - t * dv)
    }
  }
  const bars = [bar([0, bridge], [nasal + HOLDS[0], held]), bar([outmost - HOLDS[1], last], [hinge, last])]
  const hold: Signed = (u, v) => Math.max(...bars.map((b) => b(u, v)))
  const frame: Signed = (u, v) => Math.max(EDGE / 2 - Math.abs(glass(u, v)), hold(u, v))
  const shape = drawn((u, v) => Math.max(glass(u, v) + EDGE / 2, hold(u, v)))
  const [high, low] = extent(shape)
  const logs = (of: Likeness) => (rgb: ArrayLike<number>) => of(Math.log(Math.max(0, rgb[0]) + DIM), Math.log(Math.max(0, rgb[1]) + DIM), Math.log(Math.max(0, rgb[2]) + DIM))
  const material = logs(half.plastic((k) => hold(uOf(k % COLUMNS), vOf((k / COLUMNS) | 0)) > 0.2 * MM) ?? half.like)
  return {
    front,
    half: hinge,
    frame,
    lens: (u, v) => Math.min(glass(u, v) - EDGE / 2, -hold(u, v)),
    low,
    high,
    middle: [(nasal + outmost) / 2, (top + bottom) / 2],
    size: [outmost - nasal, top - bottom],
    rim: EDGE,
    thin: true,
    arms: { l: armOf(input, front, shape, hinge, ears.l, 1, true, material), r: armOf(input, front, shape, hinge, ears.r, -1, true, material) },
    like: logs(half.like),
  }
}

function shapeOf(input: GlassesInput, front: Front, half: Half, ears: GlassesInput['ears']): Glasses | null {
  const { like } = half
  const shown = input.dark ? half.shown : evened(half.shown)
  const whole = input.dark ? tinted(shown) : filled(shown)
  if (!whole) return null
  // beyond the lens the front ends in the piece that holds the hinge, and what follows in the picture is the arm
  const tall = Array.from({ length: COLUMNS }, (_, i) => {
    let n = 0
    for (let j = 0; j < ROWS; j++) if (whole.data[j * COLUMNS + i] > 0.5) n++
    return n * CELL
  })
  const most = Math.max(...tall.slice(Math.round((14 * MM) / CELL), Math.round((58 * MM) / CELL)))
  if (most < 18 * MM || most > 75 * MM) return null
  let edge = Math.round((30 * MM) / CELL)
  while (edge < COLUMNS - 1 && tall[edge] > 0.5 * most) edge++
  const lensEnd = uOf(edge)
  if (lensEnd < 38 * MM) return null
  let end = edge
  while (end < COLUMNS - 1 && tall[end] > 1.2 * MM) end++
  const hinge = clamp(farEnd(half, edge) ?? (uOf(end) < lensEnd + PIECE[1] ? uOf(end) : lensEnd + 4 * MM), lensEnd + PIECE[0], lensEnd + PIECE[1])
  const main = onlyMain({ ...whole, data: whole.data.map((v, k) => v * (1 - smoothstep(-0.6, 0.6, (uOf(k % COLUMNS) - hinge) / MM))) })
  // brows and lashes close to the rim hang on to it as thin strips
  const plain = opened(main, 2.2)
  const cut = gaussianBlur({ ...main, data: main.data.map((v, k) => (uOf(k % COLUMNS) > 12 * MM && uOf(k % COLUMNS) < lensEnd - 2 * MM ? plain.data[k] : v)) }, EVEN / CELL)
  const outer = signed(cut)
  const body = signed(gaussianBlur(opened(cut, 6.5), EVEN / CELL))

  const middle = middleOf(cut, lensEnd)
  const wire = input.dark ? wireOf(outer, half.level, lensEnd) : null
  const drawnLine = lensLine(outer, body, input.dark ? gaussianBlur(half.level, 1.2) : shown, middle, wire ? [wire, wire, wire] : RIMS)
  const line = input.dark && !wire ? insideOf(body, middle, drawnLine) : waves(drawnLine, ALL, 9)
  const lens = drawn((u, v) => at(line, u - middle[0], v - middle[1]) - Math.hypot(u - middle[0], v - middle[1]))
  const hole = signed(lens)
  const ways = Array.from({ length: RAYS }, (_, n) => [Math.cos((n / RAYS) * 2 * Math.PI), Math.sin((n / RAYS) * 2 * Math.PI)])
  const widths = ways.map(([du, dv], n) => outer(middle[0] + du * line[n], middle[1] + dv * line[n]))
  // the bridge and the piece at the hinge are no rim
  const plainly = widths.filter((_, n) => Math.abs(ways[n][0]) < 0.8).sort((a, b) => a - b)
  const rim = wire ?? plainly[plainly.length >> 1]
  const across = ways.map(([du], n) => middle[0] + du * line[n])
  const [nasal, outmost] = [Math.min(...across), Math.max(...across)]
  // a rim is cut evenly, however the photo frays it
  const width = waves(widths, ways.map(([du], n) => (Math.abs(du) < 0.8 || widths[n] < 1.4 * rim ? 1 : 0)), 3)
  const [top, bottom] = extent(lens)
  const [bridge, high0, low0] = [bridgeOf(cut, nasal, rim), top - 0.55 * (top - bottom), middle[0] + 0.3 * (outmost - nasal)]
  const parts = drawn((u, v) => {
    const around = hole(u, v) + at(width, u - middle[0], v - middle[1])
    // wings and the pieces that hold the hinges stand out at the upper corners, more and more towards them
    const corner = outer(u, v) - 2.5 * MM * Math.max(1 - smoothstep(0, 12 * MM, u - low0), 1 - smoothstep(0, 7 * MM, v - high0))
    return joint(joint(around, bridge(u, v)), corner)
  })
  // the parts of a real frame run into each other. Thin ones would vanish if their corners were rounded as much
  const shape = gaussianBlur(parts, Math.min(ROUND, 0.35 * rim) / CELL)
  const edgeOf = signed(shape)
  const [high, low] = extent(shape)
  const thin = input.dark ? wire !== null : rim < WIRE
  const logs = (of: Likeness) => (rgb: ArrayLike<number>) => of(Math.log(Math.max(0, rgb[0]) + DIM), Math.log(Math.max(0, rgb[1]) + DIM), Math.log(Math.max(0, rgb[2]) + DIM))
  const alike = logs(like)
  // arms are of the same material as the rims
  const material = logs(half.plastic((k) => Math.min(edgeOf(uOf(k % COLUMNS), vOf((k / COLUMNS) | 0)), -hole(uOf(k % COLUMNS), vOf((k / COLUMNS) | 0))) > 0.8 * MM) ?? like)
  return {
    front,
    half: hinge,
    frame: (u, v) => Math.min(edgeOf(u, v), -hole(u, v)),
    lens: hole,
    low,
    high,
    middle: [(nasal + outmost) / 2, (top + bottom) / 2],
    size: [outmost - nasal, top - bottom],
    rim,
    thin,
    arms: { l: armOf(input, front, shape, hinge, ears.l, 1, thin, material), r: armOf(input, front, shape, hinge, ears.r, -1, thin, material) },
    like: alike,
  }
}

/** Values of rays in the direction of a place. */
function at(rays: ArrayLike<number>, u: number, v: number): number {
  const n = ((Math.atan2(v, u) / (2 * Math.PI) + 1) % 1) * RAYS
  const i = Math.floor(n)
  return lerp(rays[i % RAYS], rays[(i + 1) % RAYS], n - i)
}

/** A picture of whatever is more than nothing. */
function drawn(field: Signed): Plane {
  const out = plane(COLUMNS, ROWS)
  for (let j = 0, k = 0; j < ROWS; j++) for (let i = 0; i < COLUMNS; i++, k++) out.data[k] = clamp(0.5 + field(uOf(i), vOf(j)) / (3 * CELL), 0, 1)
  return out
}

/** Joins two shapes with a fillet. */
function joint(a: number, b: number): number {
  const size = 1.6 * MM
  const h = Math.max(0, size - Math.abs(a - b)) / size
  return Math.max(a, b) + (h * h * size) / 4
}

/**
 * The smooth closed curve through values on rays, of as few waves as explain them, at most `most`. More would follow the noise
 * of the photo, and the edge would look like a polygon.
 */
function waves(values: ArrayLike<number>, weights: ArrayLike<number>, most: number): Float64Array {
  const curves = Array.from({ length: most - 1 }, (_, k) => closedCurve(values, weights, k + 2))
  const best = curves[curves.length - 1]
  // corners are a few rays only, but without them round lenses come out as triangles
  return curves.find((c) => c.off <= Math.max(EXACT, 1.12 * best.off) && c.worst <= Math.max(2 * EXACT, 1.15 * best.worst))!.curve
}

/** The closed curve of so many waves, and how far it is from the values, usually and at worst. It does not follow places that are out of line. */
function closedCurve(values: ArrayLike<number>, weights: ArrayLike<number>, count: number): { curve: Float64Array; off: number; worst: number } {
  const size = 2 * count + 1
  const basis = Array.from({ length: RAYS }, (_, n) => Array.from({ length: size }, (_, k) => (k <= count ? Math.cos((k * n * 2 * Math.PI) / RAYS) : Math.sin(((k - count) * n * 2 * Math.PI) / RAYS))))
  const out = new Float64Array(RAYS)
  const trust = Float64Array.from(weights)
  let [typical, worst] = [0, 0]
  for (let round = 0; round < 6; round++) {
    const a = new Float64Array(size * size)
    const b = new Float64Array(size)
    for (let n = 0; n < RAYS; n++)
      for (let p = 0; p < size; p++) {
        b[p] += (trust[n] * basis[n][p] * values[n]) / MM
        for (let q = 0; q < size; q++) a[p * size + q] += trust[n] * basis[n][p] * basis[n][q]
      }
    for (let p = 0; p < size; p++) a[p * size + p] += 1e-3 + 2e-4 * (p <= count ? p : p - count) ** 4
    const x = solveSPD(a, b)
    if (!x) return { curve: Float64Array.from(values), off: Infinity, worst: Infinity }
    const off = out.map((_, n) => {
      out[n] = basis[n].reduce((sum, v, p) => sum + v * x[p], 0) * MM
      return Math.abs(values[n] - out[n])
    })
    const usual = off.filter((_, n) => weights[n] > 0).sort()
    typical = usual[Math.floor(usual.length * 0.7)]
    worst = usual[Math.floor(usual.length * 0.92)]
    const scale = 2.5 * usual[usual.length >> 1] + 0.1 * MM
    for (let n = 0; n < RAYS; n++) trust[n] = weights[n] / (1 + (off[n] / scale) ** 2)
  }
  return { curve: out, off: typical, worst }
}

/** The bridge: a band between two shallow arcs, or two bars as they are. `nasal` is where the lenses begin. */
function bridgeOf(cut: Plane, nasal: number, rim: number): Signed {
  const count = Math.max(6, Math.round((nasal - rim - 0.5 * MM) / CELL))
  const edges: { u: number; top: number; low: number }[] = []
  let bars = 0
  for (let i = 0; i < count; i++) {
    const runs: { top: number; low: number }[] = []
    for (let j = 1; j < ROWS; j++) {
      const [a, b] = [cut.data[(j - 1) * COLUMNS + i] - 0.5, cut.data[j * COLUMNS + i] - 0.5]
      if (a > 0 === b > 0) continue
      const v = vOf(j - 1) - (a / (a - b)) * CELL
      if (b > 0) runs.push({ top: v, low: LOW })
      else if (runs.length) runs[runs.length - 1].low = v
    }
    if (runs.length > 1) bars++
    if (runs.length) edges.push({ u: uOf(i), ...runs.reduce((a, b) => (b.top - b.low > a.top - a.low ? b : a)) })
  }
  const field = signed(cut)
  if (bars > count * 0.4 || edges.length < count * 0.5) return (u, v) => Math.min(field(u, v), nasal - Math.abs(u))
  /** An arc through one of both edges, as its height in the middle and its bend. */
  const arc = (of: (e: (typeof edges)[number]) => number): [number, number] => {
    const trust = edges.map(() => 1)
    let found: [number, number] = [0, 0]
    for (let round = 0; round < 6; round++) {
      let [w, x, xx, y, xy] = [0, 0, 0, 0, 0]
      edges.forEach((e, i) => {
        const [q, t] = [(e.u / nasal) ** 2, trust[i]]
        ;[w, x, xx, y, xy] = [w + t, x + t * q, xx + t * q * q, y + t * of(e), xy + t * q * of(e)]
      })
      const bend = (w * xy - x * y) / (w * xx - x * x + 0.02 * w * w)
      found = [(y - bend * x) / w, bend]
      const off = edges.map((e) => Math.abs(of(e) - found[0] - bend * (e.u / nasal) ** 2))
      const scale = 2.5 * [...off].sort((a, b) => a - b)[off.length >> 1] + 0.1 * MM
      off.forEach((d, i) => (trust[i] = 1 / (1 + (d / scale) ** 2)))
    }
    return found
  }
  const [above, below] = [arc((e) => e.top), arc((e) => e.low)]
  // behind the edge of the lenses it goes on straight, until it has disappeared in the rims
  const side = ([height, bend]: [number, number], u: number, v: number) => {
    const t = Math.min(1, Math.abs(u) / nasal)
    return (height + bend * t * t - v) / Math.hypot(1, (2 * bend * t) / nasal)
  }
  return (u, v) => Math.min(side(above, u, v), -side(below, u, v), 2 * nasal + rim - Math.abs(u))
}

/**
 * Width of a rim of wire around dark lenses. Such a rim is about as bright as skin, so the picture gets dark only behind it.
 * The rims of other sunglasses are as dark as their lenses from the outline on.
 */
function wireOf(outer: Signed, level: Plane, lensEnd: number): number | null {
  const BIN = 0.25 * MM
  const [first, count] = [-14, 40]
  const bins = Array.from({ length: count }, () => [] as number[])
  for (let j = 0; j < ROWS; j++)
    for (let i = Math.round((16 * MM) / CELL); uOf(i) < lensEnd - 5 * MM; i++) {
      const k = Math.floor(outer(uOf(i), vOf(j)) / BIN) - first
      if (k >= 0 && k < count) bins[k].push(level.data[j * COLUMNS + i])
    }
  const middle = bins.map((list) => (list.length > 20 ? list.sort((a, b) => a - b)[list.length >> 1] : NaN))
  const mean = (from: number, to: number) => middle.slice(from - first, to - first).reduce((sum, v) => sum + v, 0) / (to - from)
  const [skin, lens] = [mean(-12, -7), mean(14, 24)]
  if (!(skin - lens > 0.5)) return null
  let k = -4
  while (k < 12 && middle[k - first] - lens > 0.5 * (skin - lens)) k++
  return k * BIN > 0.9 * MM ? clamp(k * BIN + 0.2 * MM, 1.2 * MM, WIRE) : null
}

/** The middle of the lens, as far as the outline tells. */
function middleOf(whole: Plane, lensEnd: number): [number, number] {
  let [n, su, sv] = [0, 0, 0]
  for (let j = 0, k = 0; j < ROWS; j++)
    for (let i = 0; i < COLUMNS; i++, k++) {
      if (whole.data[k] <= 0.5 || uOf(i) < 10 * MM || uOf(i) > lensEnd) continue
      n++
      su += uOf(i)
      sv += vOf(j)
    }
  return [su / n, sv / n]
}

function extent(cells: Plane): [high: number, low: number] {
  let [top, low] = [ROWS, 0]
  for (let k = 0; k < cells.data.length; k++)
    if (cells.data[k] > 0.5) {
      const j = (k / COLUMNS) | 0
      top = Math.min(top, j)
      low = Math.max(low, j)
    }
  return [vOf(top), vOf(low)]
}

/** On the side that a turned head hides, the arm lies behind the front, so its picture ends where the front does. */
function farEnd({ far, farTrust }: Half, edge: number): number | null {
  const past = Math.min(COLUMNS - 1, edge + Math.round((14 * MM) / CELL))
  let hinge = 0
  for (let i = edge; i < past; i++) {
    let [tall, trust] = [0, 0]
    for (let j = 0; j < ROWS; j++) {
      const k = j * COLUMNS + i
      trust += farTrust.data[k] / ROWS
      if (farTrust.data[k] > 0.05 && far.data[k] > 0.5) tall++
    }
    if (trust < 0.02) return null
    if (tall * CELL <= 1.2 * MM) return i > edge + 2 ? uOf(hinge) : null
    hinge = i
  }
  return null
}

/** Points along an arm: straight from the hinge to the ear, then down behind it. */
const STEPS = 28
/** A curve that is so close to the edge in the photo is close enough. */
const EXACT = 0.16 * MM
/** Distance between the places where the height of an arm is looked at. */
const STEP = 0.4 * MM
export const TIP = 10
/** From the skin to the middle of an arm. */
const BESIDE = 2 * MM

function armOf(input: GlassesInput, front: Front, cut: Plane, hinge: number, ears: Vec3[], side: 1 | -1, thin: boolean, like: Glasses['like']): Arm {
  // the piece that holds the hinge
  const [high, low] = [-Infinity, Infinity]
  const piece = { high, low }
  for (let j = 0, i = Math.round((hinge - 2.6 * MM) / CELL); j < ROWS; j++)
    if (cut.data[j * COLUMNS + i] > 0.5) {
      piece.high = Math.max(piece.high, vOf(j))
      piece.low = Math.min(piece.low, vOf(j))
    }
  if (!(piece.high > piece.low)) [piece.low, piece.high] = [5 * MM, 9 * MM]
  const usual = clamp((piece.high - piece.low) * 0.8, thin ? 1.6 * MM : 4 * MM, thin ? 3 * MM : 9 * MM)
  const start = onFront(front, side * (hinge - 1.8 * MM), Math.max((piece.low + piece.high) / 2, piece.high - usual * 0.75), -1.6 * MM)
  const [ear, behind, below] = ears.map(([x, y, z]): Vec3 => [x + side * BESIDE, y, z])
  const out = { x: 0, y: 0 }
  const rgb = [0, 0, 0]
  // the photo shows how high the arm is and where it runs, if the camera sees that side
  const rows: { t: number; low: number; high: number; colours: Vec3[] }[] = []
  if (side * input.towards[0] > 0.33)
    for (let n = 1; n < STEPS; n++) {
      const t = n / STEPS
      const p = [0, 1, 2].map((c) => lerp(start[c], ear[c], t)) as Vec3
      // the longest piece without a gap. Often a shadow runs along below the arm, and only its colour tells it apart
      let [from, to, trust] = [0, 0, 0]
      let [first, gap] = [NaN, 0]
      const colours: Vec3[] = []
      for (let k = 0; k <= 60; k++) {
        const q = (k - 30) * STEP
        colours.push([NaN, NaN, NaN])
        if (input.sight([p[0], p[1] + q, p[2]], out) <= 0) continue
        input.shown(out.x, out.y, there)
        if (there.hair > 0.4) continue
        trust++
        input.color(out.x, out.y, rgb)
        colours[k] = rgb.map((v) => Math.log(Math.max(0, v) + DIM)) as Vec3
        const sure = clamp(there.glasses, 0.1, 0.9)
        if (Math.log(sure / (1 - sure)) + clamp(like(rgb), -3, 1.5) > 0) {
          if (Number.isNaN(first)) first = q
          gap = 0
          if (q - first > to - from) [from, to] = [first, q]
        } else if ((gap += STEP) > 0.9 * MM) first = NaN
      }
      if (trust > 40 && to - from > 0.8 * MM && to - from < 22 * MM) rows.push({ t, low: from - STEP / 2, high: to + STEP / 2, colours })
    }
  const lit = shadeBelow(rows)
  for (const row of rows) row.low = Math.max(row.low, row.high - lit)
  const seen = rows.length >= 6
  const height = (t: number) => {
    if (!seen) return lerp(usual, usual * 0.6, smoothstep(0, 1, t))
    const near = rows.filter((r) => Math.abs(r.t - t) < 0.16)
    const list = (near.length > 2 ? near : t < rows[0].t ? rows.slice(0, 4) : rows.slice(-4)).map((r) => r.high - r.low).sort((a, b) => a - b)
    return clamp(list[list.length >> 1], thin ? 1.2 * MM : 2.5 * MM, 18 * MM)
  }
  // a straight line through the middles of what was seen, which still has to end above the ear
  let [rise, slope] = [0, 0]
  if (seen) {
    const [mt, mm] = [rows.reduce((s, r) => s + r.t, 0) / rows.length, rows.reduce((s, r) => s + (r.low + r.high) / 2, 0) / rows.length]
    const spread = rows.reduce((s, r) => s + (r.t - mt) ** 2, 0)
    slope = clamp(rows.reduce((s, r) => s + (r.t - mt) * ((r.low + r.high) / 2 - mm), 0) / (spread + 0.05), -8 * MM, 8 * MM)
    rise = clamp(mm - slope * mt, -4 * MM, 4 * MM)
  }
  const path: Vec3[] = []
  const tall: number[] = []
  for (let n = 0; n <= STEPS; n++) {
    const t = n / STEPS
    const p = [0, 1, 2].map((c) => lerp(start[c], ear[c], t)) as Vec3
    p[1] += (rise + slope * t) * smoothstep(0, 0.2, t) * (1 - smoothstep(0.85, 1, t) * 0.5)
    path.push(p)
    tall.push(height(t))
  }
  // behind the ear it bends down softly
  const [last, before] = [path[STEPS], path[STEPS - 4]]
  const from = [0, 1, 2].map((c) => last[c] - (last[c] - before[c]) * 4) as Vec3
  const ends = [from, last, behind, below, [0, 1, 2].map((c) => 2 * below[c] - behind[c]) as Vec3]
  for (let n = 1; n <= TIP; n++) {
    const at = (n / TIP) * 2
    const piece = Math.min(1, Math.floor(at))
    const [a, b, c, d] = ends.slice(piece, piece + 4)
    const t = at - piece
    path.push([0, 1, 2].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t)) as Vec3)
    tall.push(lerp(tall[STEPS], clamp(tall[STEPS] * 0.85, thin ? 3 * MM : 4 * MM, 7 * MM), n / TIP))
  }
  return { path: outsideOf(input, path, side, tall, ear[2]), tall, seen }
}

/**
 * How far below its upper edge an arm ends and only its shadow on the skin goes on, which can be as dark. Skin in the shade is
 * much redder than the arm, and all along it together this shows better than in any of its colours.
 */
function shadeBelow(rows: { high: number; low: number; colours: Vec3[] }[]): number {
  const hues: [number, number][] = []
  for (let d = 0; ; d++) {
    const there = rows.filter((r) => r.high - (d + 0.5) * STEP > r.low).map((r) => r.colours[Math.round((r.high - (d + 0.5) * STEP) / STEP) + 30]).filter((c) => c && !Number.isNaN(c[0]))
    if (there.length < 6 || there.length < rows.length / 2) break
    const [r, g, b] = [0, 1, 2].map((c) => there.map((v) => v[c]).sort((x, y) => x - y)[there.length >> 1])
    hues.push([r - g, r - b])
  }
  let [best, at] = [0, Infinity]
  const mean = (list: [number, number][], c: 0 | 1) => list.reduce((sum, h) => sum + h[c], 0) / list.length
  // arms of plastic are at least 4 mm tall. In less than that, the sky on their upper edge makes them look like two things
  for (let n = Math.round((4 * MM) / STEP); n <= hues.length - Math.round((1.6 * MM) / STEP); n++) {
    const [above, below] = [hues.slice(0, n), hues.slice(n)]
    const [green, blue] = [mean(below, 0), mean(below, 1)]
    const [a, b] = [green - mean(above, 0), blue - mean(above, 1)]
    if (a < 0.3 || b < 0.3 || green < 0.4 || blue < 0.4) continue
    const much = ((a * a + b * b) * n * (hues.length - n)) / hues.length
    if (much > best) [best, at] = [much, n * STEP]
  }
  return at
}

/** Arms run beside the head, never through it. */
function outsideOf({ rest, triangles }: GlassesInput, path: Vec3[], side: 1 | -1, tall: number[], ear: number): Vec3[] {
  const [zs, ys] = [path.map((p) => p[2]), path.map((p) => p[1])]
  const [z0, y0] = [Math.min(...zs) - 0.02, Math.min(...ys) - 0.02]
  const [w, h] = [Math.ceil((Math.max(...zs) + 0.02 - z0) / MM), Math.ceil((Math.max(...ys) + 0.02 - y0) / MM)]
  const flat = new Float32Array((rest.length / 3) * 2)
  for (let i = 0; i < flat.length / 2; i++) {
    flat[i * 2] = (rest[i * 3 + 2] - z0) / MM
    flat[i * 2 + 1] = (rest[i * 3 + 1] - y0) / MM
  }
  const wide = plane(w, h, -Infinity)
  rasterTriangles(flat, 2, triangles, w, h, (i, t, b0, b1, b2) => {
    const x = side * (b0 * rest[triangles[t * 3] * 3] + b1 * rest[triangles[t * 3 + 1] * 3] + b2 * rest[triangles[t * 3 + 2] * 3])
    if (x > wide.data[i]) wide.data[i] = x
  })
  // the ear stands out much further than the head beside it, and there the arm lies between both
  const free = (n: number) => n < STEPS && path[n][2] > ear + 15 * MM
  const need = path.map(([x, y, z], n) => {
    if (!free(n)) return side * x
    let most = -Infinity
    for (let q = -tall[n] / 2; q <= tall[n] / 2; q += MM) {
      const [i, j] = [Math.floor((z - z0) / MM), Math.floor((y + q - y0) / MM)]
      if (i >= 0 && j >= 0 && i < w && j < h) most = Math.max(most, wide.data[j * w + i])
    }
    return Math.max(side * x, most + BESIDE)
  })
  // bent softly, not kinked
  for (let round = 0; round < 6; round++) for (let n = 1; n < STEPS; n++) need[n] = Math.max(need[n], (need[n - 1] + need[n + 1]) / 2)
  return path.map(([, y, z], n) => [side * need[n], y, z])
}
