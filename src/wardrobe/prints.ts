/** Patterns in one or two extra colours. Drawn once as masks, so the colours can change at no cost. */
import type { Fabric } from '@/avatar/types'
import type { Hex } from '@/avatar/spec'
import { rgba, type Rgba } from '@/core/image'
import { fabric } from './fabrics'

export interface PrintInfo {
  id: string
  label: string
  /** Width of one repeat on the cloth in metres. */
  size: number
  /** Default colours of the pattern. */
  colors: [Hex, Hex]
}

/** Cloth with a pattern on it. Stands in for Fabric wherever a garment part is drawn. */
export interface PrintedFabric extends Fabric {
  print: PrintInfo
}

export const PRINTS: readonly PrintInfo[] = [
  { id: 'breton', label: 'Breton stripes', size: 0.032, colors: ['#22314a', '#22314a'] },
  { id: 'bold-stripes', label: 'Wide stripes', size: 0.12, colors: ['#b3322b', '#f2efe9'] },
  { id: 'pinstripe', label: 'Pinstripe', size: 0.022, colors: ['#c8ccd4', '#c8ccd4'] },
  { id: 'gingham', label: 'Gingham', size: 0.018, colors: ['#f2efe9', '#f2efe9'] },
  { id: 'tartan', label: 'Tartan', size: 0.13, colors: ['#1d2a22', '#d9a441'] },
  { id: 'windowpane', label: 'Windowpane check', size: 0.07, colors: ['#e9e4d8', '#e9e4d8'] },
  { id: 'houndstooth', label: 'Houndstooth', size: 0.024, colors: ['#1d1e21', '#1d1e21'] },
  { id: 'herringbone', label: 'Herringbone', size: 0.02, colors: ['#1d1e21', '#1d1e21'] },
  { id: 'dots', label: 'Dots', size: 0.028, colors: ['#f2efe9', '#f2efe9'] },
  { id: 'botanical', label: 'Leaves', size: 0.16, colors: ['#e9e4d8', '#c98a93'] },
  { id: 'brush', label: 'Brush strokes', size: 0.19, colors: ['#22314a', '#c98a93'] },
]
const byId = new Map(PRINTS.map((p) => [p.id, p]))

const light = (hex: Hex) => {
  const n = parseInt(hex.slice(1), 16)
  return (0.3 * ((n >> 16) & 255) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255
}
/** Swaps a pattern colour that would vanish on its ground for a light or dark one. */
const legible = (color: Hex, ground: Hex): Hex => (Math.abs(light(color) - light(ground)) > 0.2 ? color : light(ground) > 0.5 ? '#23262e' : '#ece7da')

/** A cloth by id. "twill+tartan" is twill with a tartan pattern. */
export function clothOf(id: string, colors: Partial<Record<string, Hex>> = {}, ground?: Hex): Fabric {
  const [base, pattern] = id.split('+')
  const cloth = fabric(base)
  const print = pattern ? byId.get(pattern) : undefined
  if (!print) return cloth
  const [first, second] = print.colors.map((c) => (ground ? legible(c, ground) : c))
  const printed: PrintedFabric = { ...cloth, id, print: { ...print, colors: [colors.print ?? first, colors.print2 ?? second] } }
  return printed
}

export const isPrinted = (f: Fabric): f is PrintedFabric => 'print' in f

const SIZE = 512
const masks = new Map<string, Rgba>()
const inside = (d: number, soft = 1.5 / SIZE) => Math.min(1, Math.max(0, 0.5 - d / soft))
const fract = (x: number) => x - Math.floor(x)
const band = (x: number, from: number, to: number) => inside(Math.abs(x - (from + to) / 2) - (to - from) / 2)

/** Coverage of the first and second colour at a point of the tile, 0 to 1. */
const DRAW: Record<string, (x: number, y: number) => [number, number]> = {
  breton: (_x, y) => [band(y, 0.3, 0.62), 0],
  'bold-stripes': (_x, y) => [band(y, 0.02, 0.42), band(y, 0.5, 0.56)],
  pinstripe: (x) => [band(x, 0.48, 0.54) * 0.75, 0],
  gingham: (x, y) => [(band(x, 0, 0.5) + band(y, 0, 0.5)) / 2, 0],
  tartan: (x, y) => {
    const sett = (t: number) => [Math.max(band(t, 0.04, 0.3), band(t, 0.36, 0.4), band(t, 0.86, 0.9)), Math.max(band(t, 0.63, 0.645), band(t, 0.16, 0.175))]
    const [a, b] = [sett(x), sett(y)]
    return [(a[0] + b[0]) / 2, Math.max(a[1], b[1]) * 0.7]
  },
  windowpane: (x, y) => [Math.max(band(x, 0.48, 0.505), band(y, 0.48, 0.505)) * 0.8, 0],
  houndstooth: (x, y) => {
    // four dark and four light threads each way over a two-two twill
    const [i, j] = [Math.floor(x * 16), Math.floor(y * 16)]
    const over = (((i - j) % 4) + 4) % 4 < 2
    return [((over ? i : j) % 8) < 4 ? 1 : 0, 0]
  },
  herringbone: (x, y) => {
    const side = x < 0.5 ? x : 1 - x
    return [inside(Math.abs(fract((y + side) * 4) - 0.5) - 0.25, 0.04) * 0.8, 0]
  },
  dots: (x, y) => {
    const d = (cx: number, cy: number) => Math.hypot(Math.min(Math.abs(x - cx), 1 - Math.abs(x - cx)), Math.min(Math.abs(y - cy), 1 - Math.abs(y - cy)))
    return [inside(Math.min(d(0.25, 0.25), d(0.75, 0.75)) - 0.105), 0]
  },
}

/** Shapes scattered over the tile, wrapped at its edges. */
function scatter(count: number, seed: number, shape: (dx: number, dy: number, turn: number, k: number) => [number, number]): (x: number, y: number) => [number, number] {
  let s = seed
  const random = () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 374761393) >>> 0) / 4294967296
  const items: { x: number; y: number; turn: number }[] = []
  for (let tries = 0; items.length < count && tries < 4000; tries++) {
    const [x, y] = [random(), random()]
    const near = (a: number, b: number) => Math.min(Math.abs(a - b), 1 - Math.abs(a - b))
    if (items.every((o) => Math.hypot(near(o.x, x), near(o.y, y)) > 0.72 / Math.sqrt(count))) items.push({ x, y, turn: random() * Math.PI * 2 })
  }
  return (x, y) => {
    let [a, b] = [0, 0]
    items.forEach((o, k) => {
      let [dx, dy] = [x - o.x, y - o.y]
      dx -= Math.round(dx)
      dy -= Math.round(dy)
      const [c, n] = [Math.cos(o.turn), Math.sin(o.turn)]
      const [p, q] = shape(dx * c + dy * n, dy * c - dx * n, o.turn, k)
      a = Math.max(a, p)
      b = Math.max(b, q)
    })
    return [a, b]
  }
}

/** A stem with pairs of leaves and a few round buds in the second colour. */
DRAW.botanical = scatter(13, 77, (x, y, _t, k) => {
  if (Math.hypot(x, y) > 0.17) return [0, 0]
  const stem = inside(Math.max(Math.abs(y - 0.25 * x * x) - 0.0035, Math.abs(x) - 0.13))
  let leaf = 0
  for (let i = -2; i <= 2; i++)
    for (const side of [-1, 1]) {
      const [px, py] = [x - i * 0.045, (y - 0.25 * x * x) * side]
      const [u, v] = [px * 0.6 + py * 0.8, py * 0.6 - px * 0.8]
      const l = 0.062 - Math.abs(i) * 0.008
      if (u > 0 && u < l) leaf = Math.max(leaf, inside(Math.abs(v) - 0.24 * l * Math.sin((Math.PI * u) / l) ** 0.8) * (Math.abs(v) < 0.0014 ? 0.35 : 1))
    }
  const bud = k % 2 ? inside(Math.hypot(x - 0.142, y - 0.006) - 0.02) : 0
  return [Math.max(stem, leaf), bud]
})
DRAW.brush = scatter(11, 5, (x, y, turn, k) => {
  const l = 0.085 + 0.03 * Math.sin(turn * 7)
  const edge = 0.004 * Math.sin(x * 190 + turn * 9) + 0.003 * Math.sin(x * 420 + k)
  const dry = 0.5 + 0.5 * Math.sin(y * 900 + Math.sin(x * 60) * 2)
  const body = inside(Math.max(Math.abs(y - 0.6 * x * x) - 0.021 - edge, Math.abs(x) - l - edge * 2)) * (x > l * 0.35 ? 0.45 + 0.55 * dry : 1)
  return k % 3 === 0 ? [0, body] : [body, 0]
})

/** Red and green: how much of the two pattern colours lies here. */
export function printMask(id: string): Rgba | null {
  const known = masks.get(id)
  if (known) return known
  const draw = DRAW[id]
  if (!draw) return null
  const image = rgba(SIZE, SIZE)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const [a, b] = draw((x + 0.5) / SIZE, (y + 0.5) / SIZE)
      image.data.set([Math.round(a * 255), Math.round(b * 255), 0, 255], (y * SIZE + x) * 4)
    }
  masks.set(id, image)
  return image
}
