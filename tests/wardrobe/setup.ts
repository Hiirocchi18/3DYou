import { readFileSync } from 'node:fs'
import { averageShape, BodyModel, type BodyShape } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { readPack } from '@/core/pack'

let model: Promise<BodyModel> | undefined
export const loadBody = () => (model ??= readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))).then((pack) => new BodyModel(pack)))

const build = (changes: Partial<BodyShape['macros']>): BodyShape => ({ ...averageShape(), macros: { ...averageShape().macros, ...changes } })
/** Bodies far apart in size and proportions. */
export const BODIES: Record<string, BodyShape> = {
  average: averageShape(),
  thin: build({ weight: 0.12, muscle: 0.35, frame: 0.2 }),
  heavy: build({ weight: 0.95, muscle: 0.4, frame: 0.3 }),
  muscular: build({ weight: 0.6, muscle: 0.95, frame: 1, height: 0.7 }),
}
