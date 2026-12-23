/**
 * The parts of the engine the session drives. They are loaded together, away from the start screen, and handed
 * to the session as one object, so that tests can put stand-ins in their place.
 */
import type { FittedGarment } from '@/avatar/types'
import { BodyModel } from '@/body/BodyModel'
import type { Rig } from '@/body/skeleton'
import type { OnBytes } from '@/core/load'
import { HairView } from '@/hair'
import { Performer } from '@/motion'
import { AvatarView, Stage } from '@/render'
import { ClothSim, fitOutfit, followBody, soleDepth } from '@/wardrobe'

export interface Engine {
  stage: (canvas: HTMLCanvasElement, onBytes: OnBytes) => Promise<Stage>
  body: (onBytes: OnBytes) => Promise<BodyModel>
  view: (model: BodyModel, stage: Stage) => AvatarView
  performer: (rig: Rig, body: { model: BodyModel; positions: Float32Array }) => Performer
  hair: (stage: Stage, model: BodyModel) => HairView
  fitOutfit: typeof fitOutfit
  followBody: typeof followBody
  soleDepth: typeof soleDepth
  cloth: (garment: FittedGarment, body: { model: BodyModel; positions: Float32Array }) => Pick<ClothSim, 'active' | 'parts' | 'step' | 'settle' | 'reset'>
}

export const engine: Engine = {
  stage: (canvas, onBytes) => Stage.create(canvas, { onBytes, forceWebGL: new URLSearchParams(location.search).get('webgl') === '1' }),
  body: (onBytes) => BodyModel.load(onBytes),
  view: (model, stage) => new AvatarView(model, stage),
  performer: (rig, body) => new Performer(rig, body),
  hair: (stage, model) => new HairView(stage, model),
  fitOutfit,
  followBody,
  soleDepth,
  cloth: (garment, body) => new ClothSim(garment, body),
}
