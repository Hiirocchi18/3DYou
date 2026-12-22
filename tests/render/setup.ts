import { readFileSync } from 'node:fs'
import { averageShape, BodyModel, type BodyShape } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { readPack } from '@/core/pack'
import type { HeadPackData } from '@/render/headPack'

const read = (file: string) => new Uint8Array(readFileSync(`public/assets/${file}`))

let model: Promise<BodyModel> | undefined
export const loadBody = () => (model ??= readPack<BodyPackData>(read('body.pack')).then((pack) => new BodyModel(pack)))
export const loadHead = () => readPack<HeadPackData>(read('head/head.pack'))

const build = (changes: Partial<BodyShape['macros']>): BodyShape => ({ ...averageShape(), macros: { ...averageShape().macros, ...changes } })
/** Bodies far apart in size and proportions. */
export const BODIES: Record<string, BodyShape> = {
  average: averageShape(),
  thin: build({ weight: 0.1, muscle: 0.3, frame: 0 }),
  heavy: build({ weight: 1, muscle: 0.4, frame: 1 }),
  old: build({ age: 1, height: 0.2 }),
  tall: build({ height: 1, muscle: 1, frame: 1 }),
}
