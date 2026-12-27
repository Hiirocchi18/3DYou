/**
 * Moving cloth for files. On the stage skirts and coats swing by themselves and give way to the legs. Other programs only
 * know the bones, and those would lift the front of a skirt with the thigh. So every movement is played with the cloth of
 * the stage, and what the cloth does beyond its bones becomes a few shapes that the movement mixes, as with a face.
 */
import type { FittedGarment, GarmentPart } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { ClothSim } from '@/wardrobe'
import { breathe } from './face'
import type { Morph } from './model'

/** Shapes are added until every picture is this close to the stage, in metres on average, and there are never more than MOST. */
const CLOSE = 0.004
const MOST = 24
/** Vertices that a shape moves by less than this are left out of it. */
const STILL = 0.0003

/** How much of every shape there is in every frame, and the shapes. */
export interface Mixture {
  shapes: Float32Array[]
  /** One row per frame. Between 0 and 1, because some programs cut off everything else. */
  weights: Float32Array[]
}

const dot = (a: Float32Array, b: Float32Array): number => {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i]
  return sum
}

/** Weights that are never negative and bring the shapes closest to a frame, given the products of all of them. */
function mix(products: Float64Array[], wanted: Float64Array, w: Float32Array): void {
  for (let round = 0; round < 40; round++) {
    let moved = 0
    for (let k = 0; k < w.length; k++) {
      let left = wanted[k]
      for (let j = 0; j < w.length; j++) left -= products[k][j] * w[j]
      const next = Math.max(0, w[k] + left / (products[k][k] || 1))
      moved = Math.max(moved, Math.abs(next - w[k]))
      w[k] = next
    }
    if (moved < 1e-4) break
  }
}

/** The shapes that fit the frames best with these weights. Null when two of them always come together. */
function shapesFor(frames: Float32Array[], weights: Float32Array[], count: number): Float32Array[] | null {
  const a = Array.from({ length: count }, (_, k) => Float64Array.from({ length: count }, (_, j) => weights.reduce((s, w) => s + w[k] * w[j], k === j ? 1e-4 : 0)))
  const size = frames[0].length
  const b = Array.from({ length: count }, (_, k) => {
    const sum = new Float32Array(size)
    weights.forEach((w, f) => {
      if (w[k]) for (let i = 0; i < size; i++) sum[i] += w[k] * frames[f][i]
    })
    return sum
  })
  for (let k = 0; k < count; k++) {
    if (a[k][k] < 1e-6) return null
    for (let j = k + 1; j < count; j++) {
      const share = a[j][k] / a[k][k]
      if (!share) continue
      for (let c = k; c < count; c++) a[j][c] -= share * a[k][c]
      for (let i = 0; i < size; i++) b[j][i] -= share * b[k][i]
    }
  }
  for (let k = count - 1; k >= 0; k--) {
    for (let j = k + 1; j < count; j++) for (let i = 0; i < size; i++) b[k][i] -= a[k][j] * b[j][i]
    for (let i = 0; i < size; i++) b[k][i] /= a[k][k]
  }
  return b
}

/** Few shapes whose mixtures come close to all frames. In long recordings every other frame is enough to find them, and still poses have two. */
export async function mixture(frames: Float32Array[], close = CLOSE, most = MOST, rest: () => Promise<void> = breathe): Promise<Mixture> {
  const shapes = await search(frames.length > 200 ? frames.filter((_, f) => f % 2 === 0) : frames, close, most, rest)
  const products = shapes.map((a) => Float64Array.from(shapes, (b) => dot(a, b)))
  const weights = frames.map((frame) => {
    const w = new Float32Array(shapes.length)
    mix(products, Float64Array.from(shapes, (shape) => dot(shape, frame)), w)
    return w
  })
  // the largest weight of every shape is 1
  shapes.forEach((shape, k) => {
    const top = weights.reduce((m, w) => Math.max(m, w[k]), 0) || 1
    for (let i = 0; i < shape.length; i++) shape[i] *= top
    for (const w of weights) w[k] /= top
  })
  return { shapes, weights }
}

/** The frame that is furthest off becomes a shape, then all shapes give way to each other, until no frame is far off. */
async function search(frames: Float32Array[], close: number, most: number, rest: () => Promise<void>): Promise<Float32Array[]> {
  const points = Math.max(1, frames[0]?.reduce((n, _, i) => n + (i % 3 === 0 && frames.some((f) => f[i] || f[i + 1] || f[i + 2]) ? 1 : 0), 0) ?? 0)
  const sizes = frames.map((f) => dot(f, f))
  let shapes: Float32Array[] = []
  let weights = frames.map(() => new Float32Array(0))
  const fit = (): number => {
    const products = shapes.map((a) => Float64Array.from(shapes, (b) => dot(a, b)))
    let worst = -1
    let far = close * close * points
    weights = weights.map((old, f) => {
      const w = new Float32Array(shapes.length)
      w.set(old.subarray(0, w.length))
      const wanted = Float64Array.from(shapes, (s) => dot(s, frames[f]))
      mix(products, wanted, w)
      let left = sizes[f]
      for (let k = 0; k < w.length; k++) {
        left -= 2 * w[k] * wanted[k]
        for (let j = 0; j < w.length; j++) left += w[k] * w[j] * products[k][j]
      }
      if (left > far) [worst, far] = [f, left]
      return w
    })
    return worst
  }
  for (let worst = fit(); worst >= 0 && shapes.length < most; ) {
    shapes.push(frames[worst].slice())
    fit()
    for (let round = 0; round < 3; round++) {
      shapes = shapesFor(frames, weights, shapes.length) ?? shapes
      worst = fit()
    }
    await rest()
  }
  return shapes
}

interface Hanging {
  cloth: ClothSim
  /** How far each particle is from where the bones put it, in rest space, for every frame. */
  frames: Float32Array[]
}

export interface Fold {
  part: GarmentPart
  shapes: Morph[]
  /** Weights of the pose on the stage, and of all frames of every take. */
  now: number[]
  takes: Float32Array<ArrayBuffer>[]
}

/** The loose clothes of an avatar. Frames are kept in takes, one per movement. */
export class Drape {
  private readonly hanging: Hanging[] = []
  private readonly starts: number[] = []

  /** `now` are the skin matrices of the stage. Without `swings` cloth hangs still in every pose. */
  constructor(garments: readonly FittedGarment[], body: { model: BodyModel; positions: Float32Array }, now: Float32Array, private readonly swings = true) {
    for (const garment of garments) {
      const cloth = new ClothSim(garment, body)
      if (cloth.active && cloth.parts.length) this.hanging.push({ cloth, frames: [] })
    }
    this.begin()
    this.step(0, now)
    this.keep()
  }

  /** Movements begun so far. */
  get takes(): number {
    return this.starts.length - 1
  }

  /** The next movement starts, and cloth has come to rest in its first picture. */
  begin(): void {
    this.starts.push(this.length)
    for (const { cloth } of this.hanging) cloth.reset()
  }

  private get length(): number {
    return this.hanging[0]?.frames.length ?? 0
  }

  step(dt: number, matrices: Float32Array): void {
    for (const { cloth } of this.hanging) {
      if (this.swings) cloth.step(dt, matrices)
      else cloth.settle(matrices)
    }
  }

  keep(): void {
    for (const { cloth, frames } of this.hanging) frames.push(cloth['shift'].slice())
  }

  /** Leads the last frames of a loop back to its first one. */
  close(span: number): void {
    const start = this.starts[this.starts.length - 1]
    for (const { frames } of this.hanging) {
      const [first, last] = [frames[start], frames[frames.length - 1]]
      if (!first) continue
      const slip = first.map((x, i) => x - last[i])
      for (let k = 0; k <= span; k++) {
        const t = span ? k / span : 1
        const share = t * t * (3 - 2 * t)
        const frame = frames[frames.length - 1 - span + k]
        for (let i = 0; i < frame.length; i++) frame[i] += slip[i] * share
      }
    }
  }

  /** What was kept, as shapes with their weights. */
  async folds(): Promise<Fold[]> {
    const out: Fold[] = []
    for (const { cloth, frames } of this.hanging) {
      const { shapes, weights } = await mixture(frames)
      if (!shapes.length) continue
      const takes = this.starts.slice(1).map((from, i) => {
        const rows = weights.slice(from, this.starts[i + 2] ?? frames.length)
        const flat = new Float32Array(rows.length * shapes.length)
        rows.forEach((row, f) => flat.set(row, f * shapes.length))
        return flat
      })
      cloth.parts.forEach(({ part }, p) => out.push({ part, shapes: shapes.map((shape, k) => this.shapeOf(cloth, p, shape, `Cloth ${k + 1}`)), now: [...weights[0]], takes }))
    }
    return out
  }

  /** The detailed mesh follows the particles as on the stage. */
  private shapeOf(cloth: ClothSim, p: number, shape: Float32Array, unit: string): Morph {
    const { moving, ids, weights } = cloth['links'][p]
    const per = cloth['per']
    const index: number[] = []
    const positions: number[] = []
    for (let i = 0; i < moving.length; i++) {
      const to = [0, 0, 0]
      for (let k = i * per; k < i * per + per; k++) for (let c = 0; c < 3; c++) to[c] += weights[k] * shape[ids[k] * 3 + c]
      if (Math.hypot(to[0], to[1], to[2]) < STILL) continue
      index.push(moving[i])
      positions.push(...to)
    }
    return { unit, index: Uint32Array.from(index), positions: Float32Array.from(positions), normals: null }
  }
}
