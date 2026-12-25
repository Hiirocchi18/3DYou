/**
 * Torn cloth: a hole with skin in it that the same garment closes above and below, as in ripped jeans. Threads that hang
 * across it are finer than the cells of the rolled out clothes, so inside such a hole every pixel of the photo tells by
 * its colour whether it is cloth or skin, and the frayed rim keeps its own picture instead of clean cloth from beside it.
 */
import { smoothstep } from '@/core/linalg'
import { isArm, isLeg } from '@/fit/shell'
import { blur, type Look } from './look'

export interface Fray {
  /** 1 for the cells of holes and their rims. */
  zone: Uint8Array
  /** Usual colours in Lab of the skin in the holes and of the cloth around them, and the range of lightness of the skin. */
  skin: [number, number, number]
  cloth: [number, number, number]
  dim: number
  bright: number
}

/** Smallest hole, and the width of the rim around it, in cells. */
const HOLE = 40
const RIM = 11

/** Finds the holes of one garment on an arm or a leg. `label` says which garment lies where all around the limb. */
export function frayOf({ roll, known, label: seen, lab }: Pick<Look, 'roll' | 'known' | 'label' | 'lab'>, label: Int8Array, garment: number): Fray | null {
  if (!isLeg(roll.part) && !isArm(roll.part)) return null
  const { columns: W, rows: H } = roll
  const done = new Uint8Array(known.length)
  const zone = new Uint8Array(known.length)
  let holes: number[] = []
  for (let start = 0; start < known.length; start++) {
    if (!known[start] || seen[start] >= 0 || done[start]) continue
    const cells = [start]
    done[start] = 1
    for (let q = 0; q < cells.length; q++) {
      const i = cells[q]
      const c = i % W
      for (const j of [i - c + ((c + 1) % W), i - c + ((c + W - 1) % W), i - W, i + W]) {
        if (j < 0 || j >= W * H || done[j] || !known[j] || seen[j] >= 0) continue
        done[j] = 1
        cells.push(j)
      }
    }
    if (cells.length >= HOLE && closedIn(cells, label, garment, W, H)) holes = holes.concat(cells)
  }
  if (!holes.length) return null
  for (const i of holes)
    for (let dr = -RIM; dr <= RIM; dr++)
      for (let dc = -RIM; dc <= RIM; dc++) {
        if (dr * dr + dc * dc > RIM * RIM) continue
        const j = i + dr * W - (i % W) + (((i % W) + dc + W) % W)
        if (j >= 0 && j < W * H && known[j] && (seen[j] === garment || seen[j] < 0)) zone[j] = 1
      }
  const cloth: number[] = []
  for (let i = 0; i < known.length; i++) if (known[i] && seen[i] === garment && !zone[i]) cloth.push(i)
  const sorted = (cells: number[], k: number) => Float64Array.from(cells, (i) => lab[i * 3 + k]).sort()
  const middle = (cells: number[]) => [0, 1, 2].map((k) => sorted(cells, k)[cells.length >> 1] ?? 0) as [number, number, number]
  const light = sorted(holes, 0)
  return { zone, skin: middle(holes), cloth: cloth.length ? middle(cloth) : [60, 0, 0], dim: light[Math.floor(light.length * 0.05)], bright: light[Math.floor(light.length * 0.8)] }
}

/** Whether cloth of the garment follows above and below most of an area. */
function closedIn(cells: number[], label: Int8Array, garment: number, W: number, H: number): boolean {
  const ends = new Map<number, [number, number]>()
  for (const i of cells) {
    const r = (i / W) | 0
    const e = ends.get(i % W)
    if (e) ends.set(i % W, [Math.min(e[0], r), Math.max(e[1], r)])
    else ends.set(i % W, [r, r])
  }
  const next = (c: number, r: number, step: number) => {
    for (let q = r; q >= 0 && q < H; q += step) if (label[q * W + c] !== -1) return label[q * W + c]
    return -2
  }
  let yes = 0
  for (const [c, [top, end]] of ends) if (next(c, top, -1) === garment && next(c, end, 1) === garment) yes++
  return yes > 0.7 * ends.size
}

/** How much a colour (Lab) at a hole is cloth, 0 to 1. Torn threads are paler than the cloth that they come from, up to white. */
export function threadAt({ skin, cloth, dim, bright }: Fray, l: number, a: number, b: number): number {
  const off = Math.hypot(0.8 * Math.max(0, dim - l, l - bright), a - skin[1], b - skin[2])
  // the nearest colour on the way from the cloth to white
  const way = [92 - cloth[0], -cloth[1], -cloth[2]]
  const t = Math.min(1, Math.max(0, ((l - cloth[0]) * way[0] + (a - cloth[1]) * way[1] + (b - cloth[2]) * way[2]) / (way[0] ** 2 + way[1] ** 2 + way[2] ** 2)))
  const far = Math.hypot(0.8 * (l - cloth[0] - t * way[0]), a - cloth[1] - t * way[1], b - cloth[2] - t * way[2])
  return smoothstep(0.38, 0.62, off / Math.max(1e-3, off + far))
}

/** How much lighter (Lab) torn threads are than the cloth right around them and than the usual cloth, and the largest share of a leg that they cover. */
const LIGHTER = 7
const PALER = 14
const THREADS = 0.12

/**
 * Pale threads at the rim of a hole say nothing about the cloth beside them: left in, they spread as a white glow over the
 * hidden side of the leg. Returns 1 for each of them, or null where the cloth has none or is patterned.
 */
export function threadsOf({ roll, known, label, lab }: Pick<Look, 'roll' | 'known' | 'label' | 'lab'>, garment: number): Uint8Array | null {
  if (!isLeg(roll.part)) return null
  const { columns: W, rows: H } = roll
  const mine = Float32Array.from(known, (k, i) => (k && label[i] === garment ? 1 : 0))
  const cells = Array.from(mine.keys()).filter((i) => mine[i])
  // only cloth with a hole in it is torn
  if (cells.length < 200 || !known.some((k, i) => k && label[i] === -1)) return null
  const usual = Float64Array.from(cells, (i) => lab[i * 3]).sort()[cells.length >> 1]
  const amount = blur(mine, W, H, 8, 8)
  const light = blur(mine.map((m, i) => m * lab[i * 3]), W, H, 8, 8)
  const out = new Uint8Array(known.length)
  let count = 0
  for (const i of cells) {
    if (lab[i * 3] < usual + PALER || lab[i * 3] < light[i] / Math.max(1e-4, amount[i]) + LIGHTER) continue
    out[i] = 1
    count++
  }
  return count && count < THREADS * cells.length ? out : null
}
