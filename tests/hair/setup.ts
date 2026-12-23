/** The body, the scalp and a few shapes that the hair tests share. */
import { readFileSync } from 'node:fs'
import { averageShape, BodyModel } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { readPack } from '@/core/pack'
import type { Strands } from '@/avatar/types'
import { BodyField } from '@/hair/field'
import type { Bed } from '@/hair/grow'
import { Scalp } from '@/hair/scalp'
import { HAIR_STYLES, styleInfo } from '@/hair/styles'
import { growRecipe } from '@/hair/library'
import { growTufts, readTufts, type TuftInfo } from '@/hair/tufts'
import type { Vec3 } from '@/core/vec'

export const model = new BodyModel(await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))))
export const scalp = new Scalp(model)
export const bed: Bed = { scalp, rest: scalp.average, field: BodyField.build(model, scalp.average) }

/** Bodies far from the average, with heads of other sizes. */
export const BODIES = {
  slight: { height: 0.15, weight: 0.1, muscle: 0.2, frame: 0.1 },
  heavy: { height: 0.6, weight: 0.95, muscle: 0.4, frame: 0.8 },
  tall: { height: 0.95, weight: 0.4, muscle: 0.8, frame: 1 },
}
export function bodyOf(macros: Record<string, number>): Float32Array {
  const shape = averageShape()
  Object.assign(shape.macros, macros)
  return model.shape(shape)
}

export async function styleStrands(id: string): Promise<Strands> {
  const { pack } = styleInfo(id)!
  const strands = pack ? await fromFile(pack) : growRecipe(id, bed)
  if (!strands) throw new Error(`${id} has no source`)
  return strands
}

async function fromFile(path: string): Promise<Strands> {
  const pack = await readPack<TuftInfo & { origin: Vec3 }>(new Uint8Array(readFileSync(`public/${path}`)))
  const { guides, roots } = readTufts(pack)
  return growTufts(guides, roots, pack.data, bed.field)
}

export { HAIR_STYLES }

/** Share of strands that start in the skin. */
export function rooted({ count, points, positions }: Pick<Strands, 'count' | 'points' | 'positions'>, field: BodyField): number {
  let good = 0
  for (let s = 0; s < count; s++) {
    const o = s * points * 3
    if (Math.abs(field.at(positions[o], positions[o + 1], positions[o + 2])) < 0.004) good++
  }
  return good / count
}

/** Share of points deeper in the body than `depth` metres. */
export function buried(positions: ArrayLike<number>, field: BodyField, depth: number): number {
  let deep = 0
  let all = 0
  for (let i = 0; i < positions.length; i += 15) {
    all++
    if (field.at(positions[i], positions[i + 1], positions[i + 2]) < -depth) deep++
  }
  return deep / all
}
