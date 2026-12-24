/** The wardrobe: a catalogue of clothes, and the fitting of them to any body in any order of layers. */
import type { OutfitItem } from '@/avatar/spec'
import type { FittedGarment, ScanGarment } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { connect, type Client } from '@/core/rpc'
import { style } from './build'
import { isCloth } from './cloth-mesh'
import { fittedMaps } from './fitted'
import { Form, formPlan } from './form'
import { RECIPE } from './recipes'
import { fitScan, styleEyewear } from './eyewear'
import { shapeOfScan, styleScan } from './scan'
import type { WardrobeHandlers } from './wardrobe.worker'
import { Workshop, type GarmentJob, type Made, type OutfitJob } from './workshop'

export { ClothSim } from './cloth'
export { WARDROBE, type AdjustInfo, type ColourInfo, type GarmentInfo } from './catalogue'
export { FABRICS } from './fabrics'
export { PRINTS } from './prints'
export { garmentMaterial } from './material'

export interface Wearer {
  model: BodyModel
  /** Base mesh positions at rest, in metres. */
  positions: Float32Array
}

export interface FitOptions {
  /** Clothes of the photo by garment id ("photo:top", …). */
  scans?: Record<string, ScanGarment>
  signal?: AbortSignal
}

/** The place where cutting happens: a worker in the browser, this thread elsewhere. */
interface Bench {
  outfit: (job: OutfitJob, signal?: AbortSignal) => Promise<Made[]>
  garment: (job: GarmentJob) => Promise<FittedGarment>
}

const benches = new WeakMap<BodyModel, Promise<Bench>>()

function bench(model: BodyModel): Promise<Bench> {
  let ready = benches.get(model)
  if (!ready) {
    benches.set(model, (ready = open(model)))
    ready.catch(() => benches.delete(model))
  }
  return ready
}

async function open(model: BodyModel): Promise<Bench> {
  const plan = formPlan(model)
  if (typeof Worker === 'undefined') {
    const shop = new Workshop(plan)
    return { outfit: (job, signal) => shop.outfit(job, () => signal?.throwIfAborted()), garment: (job) => shop.garment(job) }
  }
  const worker = new Worker(new URL('./wardrobe.worker.ts', import.meta.url), { type: 'module' })
  const call: Client<WardrobeHandlers> = connect<WardrobeHandlers>(worker)
  await new Promise<void>((resolve, reject) => {
    worker.addEventListener('error', () => reject(new Error('The wardrobe could not start')), { once: true })
    call('plan', plan).then(() => resolve(), reject)
  })
  return { outfit: (job, signal) => call('outfit', job, { signal }), garment: (job) => call('garment', job) }
}

/** A short print of the body, to notice when it changed. */
function bodyKey(positions: Float32Array): string {
  const bits = new Uint32Array(positions.buffer, positions.byteOffset, positions.length)
  let h = 2166136261
  for (let i = 0; i < bits.length; i++) h = Math.imul(h ^ bits[i], 16777619)
  return (h >>> 0).toString(36)
}

/** The body each garment was fitted to, for followBody. */
const fittedTo = new WeakMap<FittedGarment, Float32Array>()

async function finish(garment: FittedGarment, item: OutfitItem, positions: Float32Array, scan: ScanGarment | undefined): Promise<FittedGarment> {
  const source = RECIPE.get(item.garment)?.source
  const out = scan ? (scan.glass ? styleEyewear : styleScan)(garment, item, scan.maps) : style(garment, item, source?.kind === 'fitted' ? await fittedMaps(source.piece) : null)
  fittedTo.set(out, positions)
  return out
}

const shapes = new Map<string, FittedGarment>()
const looks = new Map<string, FittedGarment>()
const remember = <T>(map: Map<string, T>, key: string, value: T, most: number) => {
  map.delete(key)
  map.set(key, value)
  for (const old of map.keys()) {
    if (map.size <= most) break
    map.delete(old)
  }
}

/**
 * Fits a whole outfit: orders the layers, cuts each piece over those below, and leaves out inner cloth nobody
 * can see. Garments that did not change come back as the same object, so a renderer can keep their meshes.
 * The result has the order of `items`. Ids that are neither in the wardrobe nor in `scans` are skipped.
 */
export async function fitOutfit(items: OutfitItem[], body: Wearer, options: FitOptions = {}): Promise<FittedGarment[]> {
  const scans = options.scans ?? {}
  const known = items.filter((item) => scans[item.garment] || RECIPE.has(item.garment))
  if (!known.length) return []
  const key = bodyKey(body.positions)
  const positions = body.positions.slice()
  const { outfit } = await bench(body.model)
  options.signal?.throwIfAborted()
  const shapesOfScans = Object.fromEntries(known.flatMap((item) => (scans[item.garment] ? [[item.garment, shapeOfScan(scans[item.garment])]] : [])))
  const made = await outfit({ body: key, positions, items: known, scans: shapesOfScans, have: [...shapes.keys()] }, options.signal)
  const out = new Array<FittedGarment>(known.length)
  for (const { item: index, key: shape, garment } of made) {
    const item = known[index]
    const cut = garment ?? shapes.get(shape)
    if (!cut) throw new Error(`The fitting of "${item.garment}" got lost. Try again.`)
    remember(shapes, shape, cut, 32)
    const look = `${shape}|${item.fabric ?? ''}|${JSON.stringify(item.colors)}`
    out[index] = looks.get(look) ?? (await finish(cut, item, positions, scans[item.garment]))
    for (const { mesh } of cut.parts) {
      const start = origins.get(mesh)
      if (start) mesh.positions.set(start)
    }
    remember(looks, look, out[index], 32)
  }
  return out
}

/** Fits one garment over the given inner ones. Prefer fitOutfit, which also orders and trims the layers. */
export async function fitGarment(item: OutfitItem, body: Wearer, inner: FittedGarment[] = []): Promise<FittedGarment> {
  if (!RECIPE.has(item.garment)) throw new Error(`There is no garment called "${item.garment}"`)
  const positions = body.positions.slice()
  const { garment } = await bench(body.model)
  // pictures are of no use to the cutter and costly to send
  const below = inner.map((g) => ({ ...g, parts: g.parts.map((p) => ({ ...p, maps: undefined })) }))
  return finish(await garment({ body: bodyKey(positions), positions, item, scan: null, inner: below }), item, positions, undefined)
}

/** Puts clothes measured in the photo on a body. */
export function fitScanGarment(item: OutfitItem, source: ScanGarment, body: Wearer): FittedGarment {
  const out = (source.glass ? styleEyewear : styleScan)(fitScan(shapeOfScan(source), new Form(formPlan(body.model), body.positions), item.ease), item, source.maps)
  fittedTo.set(out, body.positions.slice())
  return out
}

/** Positions as cut, for meshes that followed a slider. */
const origins = new WeakMap<object, Float32Array>()

/**
 * Carries fitted clothes along while a body slider moves, in a few milliseconds: every vertex moves with the
 * skin it is bound to. Changes the positions in place. Call fitOutfit when the slider rests.
 */
export function followBody(garments: readonly FittedGarment[], positions: Float32Array): void {
  for (const garment of garments) {
    const before = fittedTo.get(garment)
    if (!before) continue
    for (const { mesh } of garment.parts) {
      if (!isCloth(mesh)) continue
      const { bindIds, bindWeights, positions: p } = mesh
      const start = origins.get(mesh)
      if (start) p.set(start)
      else origins.set(mesh, p.slice())
      for (let i = 0; i < p.length; i += 3)
        for (let k = 0; k < 3; k++) {
          const w = bindWeights[i + k]
          const b = bindIds[i + k] * 3
          p[i] += w * (positions[b] - before[b])
          p[i + 1] += w * (positions[b + 1] - before[b + 1])
          p[i + 2] += w * (positions[b + 2] - before[b + 2])
        }
    }
  }
}

/** How far soles reach below the ground at rest, in metres. Lift the avatar by this much. */
export function soleDepth(garments: readonly FittedGarment[]): number {
  let low = 0
  for (const garment of garments) if (garment.slot === 'shoes') for (const { mesh } of garment.parts) for (let i = 1; i < mesh.positions.length; i += 3) low = Math.min(low, mesh.positions[i])
  return -low
}
