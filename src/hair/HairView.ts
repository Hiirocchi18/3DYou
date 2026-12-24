/** Hair, beard and brows of one avatar on the stage. */
import { Group, type Object3D } from 'three/webgpu'
import type { HairSpec } from '@/avatar/spec'
import type { FittedGarment, Scan, Strands } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { skinMatrices, solvePose, type Rig } from '@/body/skeleton'
import { connect, type Client } from '@/core/rpc'
import type { Vec3 } from '@/core/vec'
import type { Stage } from '@/render'
import type { Quality } from '@/render/quality'
import { ClothLayer, clothPoints, wornPoints } from './cloth'
import { BodyField } from './field'
import { ownFactor, PLAIN, type Groomed, type HairShape } from './groom'
import type { HairHandlers, Layer } from './handlers'
import { HairSim } from './sim'
import { StrandMesh } from './StrandMesh'
import { sightOf } from './skin'
import { POINTS } from './strands'
import type { HairKind } from './kind'
import { styleInfo } from './styles'
import { tintOf, tintStrands, type Tint } from './tint'

const KEEP: Record<Quality, number> = { low: 0.3, medium: 0.6, high: 1 }
/** Share of the strands in a first answer. */
const DRAFT = 0.25

/** Tells strands apart that were not made from the catalogue. */
const numbers = new WeakMap<Strands, number>()
let numbered = 0
const numberOf = (strands: Strands): number => {
  let n = numbers.get(strands)
  if (!n) numbers.set(strands, (n = ++numbered))
  return n
}

let shared: Client<HairHandlers> | undefined
const client = () => {
  shared ??= connect<HairHandlers>(new Worker(new URL('./hair.worker.ts', import.meta.url), { type: 'module' }))
  return shared
}

/** What a layer should show, and what the worker is doing about it. */
interface LayerState {
  mesh: StrandMesh
  wanted: { style: string | null; key: string; strands: Strands | null; shape: HairShape; kind?: HairKind } | null
  sent: string
  shown: string
  /** The last job that was shown with fewer strands. */
  draft: string
  /** What the hair on screen was made for, without the clothes below it. */
  made: string
  busy: Promise<void> | null
  hair: Groomed | null
}

const LAYERS: Layer[] = ['hair', 'beard', 'brows']

export class HairView {
  readonly object: Object3D = new Group()
  /** Called when the shade that hair leaves on the scalp has changed, see `scalp`. */
  onScalp: ((color: Vec3, amount: number, own: boolean) => void) | null = null
  private readonly layers: Record<Layer, LayerState>
  private readonly call = client()
  private spec: HairSpec | null = null
  private scan: Scan | null = null
  private scanBody: Float32Array | null = null
  private body: Float32Array | null = null
  private rig: Rig | null = null
  private bodyVersion = 0
  /** What is worn now. Null as long as nobody has told, then hair lies on the clothes of the scan. */
  private worn: FittedGarment[] | null = null
  private wornVersion = 0
  private sim: HairSim | null = null
  private field: BodyField | null = null
  private disposed = false

  constructor(
    private readonly stage: Stage,
    private readonly model: BodyModel,
  ) {
    this.object.name = 'Hair'
    this.object.matrixAutoUpdate = false
    const make = (layer: Layer): LayerState => ({ mesh: new StrandMesh(stage.light, layer), wanted: null, sent: '', shown: '', draft: '', made: '', busy: null, hair: null })
    this.layers = { hair: make('hair'), beard: make('beard'), brows: make('brows') }
    for (const layer of LAYERS) this.object.add(this.layers[layer].mesh.mesh)
  }

  /** Colour and density of short hair and shade on the scalp, for AvatarView.setScalp. */
  get scalp(): { color: Vec3; amount: number; own: boolean } {
    const { hair } = this.layers.hair
    if (!hair?.count || !this.spec) return { color: [0.05, 0.035, 0.025], amount: 0, own: false }
    const tint = tintOf(this.spec)
    const tone = tint.color ?? hair.tone
    // the skin of clipped hair has its colour from the photo already, long hair hides the scalp in its shade.
    // The skin takes back up to two thirds of the amount by its grain, so values above 1 mean fully covered.
    return { color: tone.map((v) => v * 0.6) as Vec3, amount: hair.every ? 3 : this.spec.style !== 'photo' ? 1.9 : meanLength(hair) < 0.013 ? 0.7 : 1.9, own: this.spec.style === 'photo' && !tint.color }
  }

  /**
   * Shows a hair spec. Colours change with the next picture; the promise settles when the shape is on screen too.
   * It rejects when a style could not be loaded, and the hair before stays.
   */
  setSpec(spec: HairSpec, scan: Scan | null): Promise<void> {
    this.spec = structuredClone(spec)
    if (scan !== this.scan) {
      this.scan = scan
      this.scanBody = scan && this.model.shape(scan.shape, scan.residual.length ? scan.residual : null)
    }
    const tint = tintOf(spec)
    const own: Tint = { ...tint, tips: null, highlights: 0 }
    this.layers.hair.mesh.setTint(tint, spec.thickness, spec.shine)
    this.layers.beard.mesh.setTint(own, spec.thickness * 0.5, spec.shine - 0.7)
    this.layers.brows.mesh.setTint(own, 0, -0.4)
    const { length, volume, curl, frizz, style, beard, brows } = spec
    this.want('hair', style, scan?.hair ?? null, { length, volume, curl, frizz }, spec.kind)
    this.want('beard', beard, scan?.beard ?? null, PLAIN)
    this.want('brows', brows, null, PLAIN)
    return this.refresh()
  }

  /** The body has changed: base vertices at rest and their rig. The hair follows as soon as the worker has fitted it. */
  setBody(basePositions: Float32Array, rig: Rig): void {
    this.rig = rig
    this.body = basePositions.slice()
    this.bodyVersion++
    // the dialog that changes the body does not wait for the hair, and shows no error of its own for it
    this.refresh().catch((error: unknown) => console.warn('Hair could not be fitted', error))
  }

  /**
   * Other clothes are worn, or the same ones were fitted again: long hair is laid anew where they differ.
   * Positions are read when the work begins, so garments that follow a changing body in place need no further call.
   */
  setGarments(garments: FittedGarment[]): Promise<void> {
    this.worn = garments
    this.wornVersion++
    return this.refresh()
  }

  private want(layer: Layer, id: string, strands: Strands | null, shape: HairShape, choice: HairSpec['kind'] = 'photo'): void {
    const state = this.layers[layer]
    if (id === 'none' || (id === 'photo' && !strands)) state.wanted = null
    else if (id === 'photo') state.wanted = { style: null, key: `own ${numberOf(strands!)} ${choice}`, strands, shape, ...(choice === 'photo' ? {} : { kind: choice }) }
    else state.wanted = styleInfo(id) ? { style: id, key: id, strands: null, shape } : null
  }

  private refresh(): Promise<void> {
    return Promise.all(LAYERS.map((layer) => this.settle(layer))).then(() => undefined)
  }

  /** One request at a time per layer: while a slider moves, only the newest value is worth the work. */
  private settle(layer: Layer): Promise<void> {
    const state = this.layers[layer]
    // a request that arrives while the worker is busy, or has just finished, is looked at afterwards
    if (state.busy) return state.busy.then(() => this.settle(layer), () => this.settle(layer))
    state.busy = this.work(layer).finally(() => {
      state.busy = null
    })
    return state.busy
  }

  private async work(layer: Layer): Promise<void> {
    const state = this.layers[layer]
    // whoever changes the body lets the clothes follow it in the same breath
    await Promise.resolve()
    for (;;) {
      const { wanted } = state
      if (this.disposed) return
      if (!wanted) {
        state.shown = state.draft = state.made = ''
        state.hair = null
        state.mesh.clear()
        if (layer === 'hair') this.sim = null
        this.tellScalp(layer)
        return
      }
      if (!this.body) return
      const { shape, key, style, strands, kind } = wanted
      const top = layer === 'hair'
      const make = `${key} ${this.bodyVersion} ${shape.length} ${shape.volume} ${shape.curl} ${shape.frizz}`
      const job = top ? `${make} ${this.wornVersion}` : make
      if (job === state.shown) return
      const known = state.sent === key
      // only the clothes are others: the hair stays when they are the same to it
      const again = known && state.made === make
      // a slider or a new body: show a thinner answer first, it is ready several times sooner
      const share = known && !again && state.draft !== make && top && !!state.hair ? DRAFT : 1
      // hair of the photo knows the pose of the photo, any other hair does not
      const scanSkin = !style && this.rig && this.scan ? skinMatrices(this.rig, solvePose(this.rig, this.scan.pose)) : null
      const photoSkin = top && !kind ? scanSkin : null
      let result
      try {
        result = await this.call('dress', { layer, style, key, kind, body: this.body, shape, share, again, sun: scanSkin && { light: this.scan!.light, skin: scanSkin }, ...(top ? { cloth: this.clothes(this.body), sight: photoSkin && sightOf(photoSkin, this.scan!.camera.position) } : {}), ...(style || known ? {} : { strands: strands ?? undefined, from: this.scanBody ?? undefined }) })
      } catch (error) {
        state.sent = ''
        throw error
      }
      if (this.disposed) return
      state.sent = key
      if (share < 1) state.draft = make
      else state.shown = job
      if (!result.hair) continue
      state.made = share < 1 ? '' : make
      if (state.wanted !== wanted && !state.wanted) continue
      state.hair = result.hair
      state.mesh.set(result.hair, share)
      if (layer === 'hair') {
        if (result.field) this.field = BodyField.from(result.field)
        this.sim = this.field && new HairSim(result.hair.guides, result.hair.levels, this.field, result.cloth && ClothLayer.from(result.cloth))
        if (photoSkin) this.sim?.know(photoSkin)
      }
      this.tellScalp(layer)
    }
  }

  /** Points on the clothes that long hair can lie on. */
  private clothes(body: Float32Array): Float32Array | undefined {
    const neck = this.model.joints(body).neck_01[1]
    if (this.worn) return wornPoints(this.worn, neck)
    return this.scan?.garments.length ? clothPoints(this.scan.garments, body, neck) : undefined
  }

  private tellScalp(layer: Layer): void {
    if (layer !== 'hair') return
    const { color, amount, own } = this.scalp
    this.onScalp?.(color, amount, own)
  }

  /** Once per picture, after the skeleton has moved. `skin` holds the 56 skin matrices of the avatar. */
  update(dt: number, skin: Float32Array): void {
    const { quality } = this.stage
    const { sim } = this
    if (sim && this.spec?.physics) {
      if (sim.update(dt, skin)) this.move(sim.offsets)
    } else if (sim?.hold(skin)) this.move(sim.offsets)
    for (const layer of LAYERS) {
      const { mesh } = this.layers[layer]
      mesh.setKeep(KEEP[quality])
      mesh.update(skin)
    }
  }

  private move(offsets: Float32Array): void {
    this.layers.hair.mesh.setOffsets(offsets)
    this.stage.touch()
  }

  /** The hair as it looks now, at rest on the current body, for exporters. */
  strands(layer: Layer = 'hair'): Strands | null {
    const { hair } = this.layers[layer]
    if (!hair?.count || !this.spec) return null
    const { points, colors, behind, info, every } = hair
    const list: number[] = []
    for (let s = 0; s < hair.count; s++) if (!every || s % every < every - 1) list.push(s)
    const count = list.length
    const out: Strands = { count, points: POINTS, positions: new Float32Array(count * POINTS * 3), colors: new Uint8Array(count * POINTS * 3), radii: new Float32Array(count), roots: new Uint16Array(count * 3) }
    list.forEach((s, at) => {
      out.radii[at] = info[s * 4] * 1.9 ** this.spec!.thickness
      for (let c = 0; c < 3; c++) out.roots[at * 3 + c] = hair.roots[s * 3 + c]
      for (let i = 0; i < POINTS; i++)
        for (let c = 0; c < 3; c++) {
          out.positions[(at * POINTS + i) * 3 + c] = points[(s * POINTS + i) * 4 + c]
          out.colors[(at * POINTS + i) * 3 + c] = Math.min(255, Math.round((colors[(s * POINTS + i) * 8 + c] / 255) ** 2 * ownFactor(behind[(s * POINTS + i) * 4 + 3]) * hair.cast[c] * 255))
        }
    })
    const tint = tintOf(this.spec)
    out.colors = tintStrands(out, layer === 'hair' ? tint : { ...tint, tips: null, highlights: 0 })
    return out
  }

  dispose(): void {
    this.disposed = true
    this.object.removeFromParent()
    for (const layer of LAYERS) this.layers[layer].mesh.dispose()
  }
}

function meanLength({ info, count }: Groomed): number {
  let sum = 0
  for (let s = 0; s < count; s++) sum += info[s * 4 + 1]
  return sum / count
}
