/** Heavy hair work, away from the page: grooming, catalogue styles, meshes and photos. */
import { BodyModel } from '@/body/BodyModel'
import type { Strands } from '@/avatar/types'
import type { Vec3 } from '@/core/vec'
import { transfer, type CallContext } from '@/core/rpc'
import { ClothLayer, sameFor } from './cloth'
import { BodyField } from './field'
import type { HairPiece } from './fromMesh'
import { groom, type Groomed, type HairShape, type Sun } from './groom'
import type { HairKind } from './kind'
import { loadStyle } from './library'
import { regrow } from './regrow'
import { Scalp } from './scalp'
import { firstStrands, orderStrands, POINTS, shuffled } from './strands'

export type Layer = 'hair' | 'beard' | 'brows'

export interface DressJob {
  layer: Layer
  /** Id of a catalogue style, or null to use `strands`. */
  style: string | null
  /** Strands and the body they belong to. Left out when they were sent before under the same key. */
  key: string
  strands?: Strands
  from?: Float32Array
  /** Kind of hair to grow the strands of a scan again as. Left out they stay as the photo showed them. Part of `key`. */
  kind?: HairKind
  /** Base vertices at rest. */
  body: Float32Array
  shape: HairShape
  /** Clothes that long hair lies on, see `clothPoints`. */
  cloth?: Float32Array
  /** From where the photo was taken, see `GroomJob`. */
  sight?: Vec3 | null
  sun?: Sun | null
  /** Nothing but the clothes has changed since the last whole answer. */
  again?: boolean
  /** Share of the strands to work on: fewer give a quick answer while a slider moves. */
  share: number
}

export interface ConvertJob {
  pieces: HairPiece[]
  /** Base vertices at rest. */
  body: Float32Array
}

export interface Dressed {
  /** Null when the clothes have changed where no hair lies. */
  hair: Groomed | null
  /** Grid of distances to the body, for the simulation. */
  field: BodyField | null
  cloth: ClothLayer | null
}

let model: Promise<BodyModel> | undefined
let scalp: Scalp | undefined
const sources = new Map<Layer, { key: string; strands: Strands; from: Float32Array }>()
/** The clothes below the last whole hair, and some of its points. */
let laid: { cloth: ClothLayer | null; points: Float32Array } | null = null
/** The average body and the one worn last. */
const fields: { body: Float32Array; field: BodyField }[] = []

const body = async () => {
  const m = await (model ??= BodyModel.load())
  scalp ??= new Scalp(m)
  return { model: m, scalp }
}
const fieldOf = (model: BodyModel, body: Float32Array): BodyField => {
  const known = fields.find((f) => same(f.body, body))
  if (known) return known.field
  const field = BodyField.build(model, body)
  if (fields.length > 1) fields.pop()
  fields.push({ body, field })
  return field
}
/** Every 17th point, which goes around all places along the strands. */
const somePoints = ({ points, count }: Groomed): Float32Array => {
  const n = Math.floor((count * POINTS) / 17)
  const out = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) out.set(points.subarray(i * 68, i * 68 + 4), i * 4)
  return out
}
const same = (a: Float32Array, b: Float32Array) => a.length === b.length && a.every((v, i) => v === b[i])

export const hairHandlers = {
  async dress(job: DressJob, { check }: CallContext): Promise<Dressed> {
    const { model, scalp } = await body()
    let source = sources.get(job.layer)
    if (source?.key !== job.key) {
      const made = job.style ? await loadStyle(job.style, scalp, fieldOf(model, scalp.average)) : { strands: job.strands, from: job.from ?? scalp.average }
      if (!made.strands) throw new Error('The strands of this hair are missing')
      if (job.kind) made.strands = regrow(model, made.strands, made.from as Float32Array, job.kind)
      source = { key: job.key, strands: orderStrands(made.strands, shuffled(made.strands.count)), from: made.from }
      sources.set(job.layer, source)
    }
    check()
    const field = fieldOf(model, job.body)
    check()
    const strands = job.share < 1 ? firstStrands(source.strands, job.share) : source.strands
    const cloth = job.cloth ? ClothLayer.build(job.cloth, field) : null
    const top = job.layer === 'hair'
    if (top && job.again && laid && sameFor(laid.points, laid.cloth, cloth)) return { hair: null, field: null, cloth: null }
    const hair = groom(model, { strands, from: source.from, to: job.body, shape: job.shape, field, moves: top, coat: top, photo: !job.style, cloth, sight: job.sight, sun: job.sun })
    if (top) laid = job.share < 1 ? null : { cloth, points: somePoints(hair) }
    const { points, colors, before, behind, info, links, guides } = hair
    return transfer({ hair, field: top ? field : null, cloth }, [points, colors, before, behind, info, links, guides].map((a) => a.buffer))
  },

  async convert({ pieces, body: rest }: ConvertJob, { check, progress }: CallContext): Promise<Strands> {
    const { model, scalp } = await body()
    const { strandsFromPieces } = await import('./fromMesh')
    const strands = strandsFromPieces(pieces, { scalp, rest, field: fieldOf(model, rest) }, { check, onProgress: progress })
    return transfer(strands, [strands.positions, strands.colors, strands.radii, strands.roots].map((a) => a.buffer))
  },
}
export type HairHandlers = typeof hairHandlers
