/** Cuts whole outfits and remembers what it made. Runs in a worker, or directly in tests. */
import type { FittedGarment } from '@/avatar/types'
import type { OutfitItem } from '@/avatar/spec'
import { triangulate } from '@/core/mesh'
import { buildGarment, layerOf } from './build'
import { Form, type FormPlan } from './form'
import { press, reliefOf, trimCovered } from './layers'
import { RECIPE } from './recipes'
import { fitScan } from './eyewear'
import type { ScanShape } from './scan'

export interface OutfitJob {
  /** Changes whenever the body does. */
  body: string
  positions: Float32Array
  items: OutfitItem[]
  scans: Record<string, ScanShape>
  /** Results the caller still has. They are not sent again. */
  have: string[]
}

export interface Made {
  /** Position of the item in the job. */
  item: number
  key: string
  garment: FittedGarment | null
}

export interface GarmentJob {
  body: string
  positions: Float32Array
  item: OutfitItem
  scan: ScanShape | null
  /** Clothes below. Only their meshes matter. */
  inner: FittedGarment[]
}

interface Cut {
  garment: FittedGarment
  relief: Float32Array
}

const KEPT = 24

/** Keeps the entries used last. */
function remember<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key)
  map.set(key, value)
  for (const old of map.keys()) {
    if (map.size <= KEPT) break
    map.delete(old)
  }
}

const shapeKey = (item: OutfitItem, scan?: ScanShape | null) => `${item.garment}${scan ? `#${scan.stamp}` : ''}/${item.ease}/${Object.entries(item.adjust).filter(([, v]) => v !== 0).sort().map(([k, v]) => `${k}=${v}`).join(',')}`

export class Workshop {
  private readonly cuts = new Map<string, Cut>()
  /** Pieces as worn in one outfit: `pressed` complete, `seen` without the cloth nobody can see. */
  private readonly worn = new Map<string, { pressed: FittedGarment; seen: FittedGarment }>()
  private form: { key: string; bare: Form } | null = null
  private skin: Uint32Array | null = null

  constructor(private readonly plan: FormPlan) {}

  private bare(key: string, positions: Float32Array): Form {
    if (this.form?.key !== key) {
      this.form = { key, bare: new Form(this.plan, positions) }
      this.cuts.clear()
      this.worn.clear()
    }
    return this.form!.bare
  }

  private async cut(key: string, item: OutfitItem, scan: ScanShape | null, bare: Form, below: Float32Array | null): Promise<Cut> {
    const known = this.cuts.get(key)
    if (known) {
      remember(this.cuts, key, known)
      return known
    }
    const garment = scan ? fitScan(scan, bare, item.ease) : await buildGarment(item, below ? new Form(this.plan, bare.base, below) : bare)
    const made = { garment, relief: reliefOf(bare, garment) }
    remember(this.cuts, key, made)
    return made
  }

  /** Fits all items from the inside out, and removes what lies hidden between the layers. */
  async outfit(job: OutfitJob, check: () => void = () => {}): Promise<Made[]> {
    const bare = this.bare(job.body, job.positions)
    const tucks = job.items.some((item) => RECIPE.get(item.garment)?.tucks)
    const queue = job.items
      .map((item, index) => {
        const scan = job.scans[item.garment] ?? null
        const recipe = RECIPE.get(item.garment)
        const worn = tucks && recipe?.tuck !== undefined && !item.adjust.tuck ? { ...item, adjust: { ...item.adjust, tuck: 1 } } : item
        // a skirt that takes tops into its waistband takes that of the photo, too
        const layer = !scan ? layerOf(worn) : tucks && scan.slot === 'top' ? Math.min(12, scan.layer) : scan.layer
        return { item: worn, index, scan, layer }
      })
      .sort((a, b) => a.layer - b.layer)
    let below: Float32Array | null = null
    let path = job.body
    const made: { index: number; key: string; cut: Cut }[] = []
    for (const { item, index, scan } of queue) {
      check()
      const key: string = `${path}>${shapeKey(item, scan)}`
      const cut = await this.cut(key, item, scan, bare, below)
      // hats and shoes do not lie under or over the rest of the outfit
      if (cut.garment.slot !== 'hat' && cut.garment.slot !== 'glasses') {
        const next: Float32Array = below ? below.slice() : new Float32Array(cut.relief.length)
        for (let i = 0; i < next.length; i++) next[i] = Math.max(next[i], cut.relief[i])
        below = next
        path = key
      }
      made.push({ index, key, cut })
    }
    const have = new Set(job.have)
    const out = made.map(({ index, key, cut }, i) => ({ index, key: `${key}<${made.slice(i + 1).map((m) => shapeKey(job.items[m.index], job.scans[job.items[m.index].garment])).join('<')}`, garment: cut.garment }))
    // from the outside in: every layer gives way to those above it, then loses what nobody can see
    const over: FittedGarment[] = []
    for (let i = out.length - 1; i >= 0; i--) {
      check()
      const { garment, key } = out[i]
      const alone = garment.slot === 'hat' || garment.slot === 'glasses'
      const known = this.worn.get(key)
      const worn = known ?? (alone ? { pressed: garment, seen: garment } : this.layer(garment, over, bare.base))
      if (!known) remember(this.worn, key, worn)
      if (!alone) over.push(worn.pressed)
      out[i].garment = worn.seen
    }
    return out.map(({ index, key, garment }) => ({ item: index, key, garment: have.has(key) ? null : garment }))
  }

  private layer(garment: FittedGarment, over: readonly FittedGarment[], base: Float32Array): { pressed: FittedGarment; seen: FittedGarment } {
    // a suit that brings its own shirt leaves no room for another one
    if (garment.slot === 'top' && over.some((g) => RECIPE.get(g.id)?.whole)) return { pressed: garment, seen: { ...garment, parts: [] } }
    const pressed = press(garment, over, base, (this.skin ??= triangulate(this.plan.quads)))
    return { pressed, seen: trimCovered(pressed, over) }
  }

  async garment(job: GarmentJob): Promise<FittedGarment> {
    const bare = this.bare(job.body, job.positions)
    let below: Float32Array | null = null
    for (const inner of job.inner) {
      const relief = reliefOf(bare, inner)
      if (below) for (let i = 0; i < relief.length; i++) below[i] = Math.max(below[i], relief[i])
      else below = relief
    }
    return job.scan ? fitScan(job.scan, bare, job.item.ease) : buildGarment(job.item, below ? new Form(this.plan, bare.base, below) : bare)
  }
}
