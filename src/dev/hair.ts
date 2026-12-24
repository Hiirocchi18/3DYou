/**
 * Photographs hair. Parameters:
 * style= beard= brows=  photo=key (a pack with strands from a photo at scratch/hair_<key>.pack, only when present)
 * kind= straight|wavy|curly|coily|braids|locs grows the hair of a photo again
 * color= tips= (hex without #)  highlights= grey= length= volume= curl= frizz= thickness= shine=
 * bare=1 shows only the shade on the scalp
 * light= turn= backdrop= skin= frame= weight= height=  shot=head|face|full  orbit= lift= (degrees)  zoom=  nod= tilt= shake= (degrees)
 * live=1 keeps moving, webgl=1 uses WebGL 2, quality=low|medium|high. window.ready is true when the picture is complete.
 */
import { averageShape, BodyModel } from '@/body/BodyModel'
import { BONE, restPose } from '@/body/skeleton'
import { newAvatar, type Hex } from '@/avatar/spec'
import type { Performance, Scan, Strands } from '@/avatar/types'
import { parsePack } from '@/core/pack'
import { qAxis, qMul } from '@/core/vec'
import { HAIR_KINDS, HairView } from '@/hair'
import { AvatarView, Stage, type Shot } from '@/render'
import type { Quality } from '@/render/quality'

declare global {
  interface Window {
    hair: HairView
  }
}

let made: Promise<{ stage: Stage; view: AvatarView; model: BodyModel; hair: HairView }> | undefined

async function setup(q: URLSearchParams) {
  const canvas = document.querySelector<HTMLCanvasElement>('#view')!
  const [stage, model] = await Promise.all([Stage.create(canvas, { forceWebGL: q.get('webgl') === '1', manual: q.get('live') !== '1', quality: (q.get('quality') as Quality) ?? 'high' }), BodyModel.load()])
  const view = new AvatarView(model, stage)
  const hair = new HairView(stage, model)
  hair.onScalp = (...scalp) => view.setScalp(...scalp)
  view.setHair(hair.object, () => hair.strands())
  Object.assign(window, { stage, view, hair })
  return { stage, view, model, hair }
}

const scans = new Map<string, Promise<Scan | null>>()

async function loadScan(key: string, model: BodyModel): Promise<Scan | null> {
  const answer = await fetch(`/scratch/hair_${key}.pack`)
  if (!answer.ok || answer.headers.get('content-type')?.includes('html')) return null
  const { data, arrays } = parsePack<{ count: number; points: number; beard: number; light?: number[] }>(await answer.arrayBuffer())
  const shape = averageShape()
  const plain = model.shape(shape)
  const rest = arrays.rest as Float32Array
  const strands = (prefix: string, count: number): Strands | null => count ? { count, points: data.points, positions: arrays[`${prefix}positions`] as Float32Array, colors: arrays[`${prefix}colors`] as Uint8Array, radii: arrays[`${prefix}radii`] as Float32Array, roots: arrays[`${prefix}roots`] as Uint16Array } : null
  return {
    id: key, photo: { width: 1, height: 1, data: new Uint8ClampedArray(4) }, shape, residual: rest.map((v, i) => v - plain[i]), pose: { hip: [0, 0, 0], q: [] }, expression: {}, gaze: { yaw: 0, pitch: 0 },
    camera: { width: 700, height: 900, focal: 2000, cx: 350, cy: 450, position: [0, 1, 5], rotation: [0, 0, 0, 1] }, light: Float32Array.from(data.light ?? Array.from({ length: 27 }, (_, i) => (i < 3 ? 3.5 : 0))),
    body: { color: { width: 1, height: 1, data: new Uint8ClampedArray([200, 150, 125, 255]) }, normal: null, extra: null }, eyes: { iris: [0.09, 0.05, 0.03], rim: [0.03, 0.02, 0.012], white: [0.6, 0.56, 0.52] },
    tones: { skin: [0.5, 0.3, 0.2], lips: [0.4, 0.15, 0.13], hair: [0.03, 0.02, 0.01], brows: [0.03, 0.02, 0.01] }, garments: [], hair: strands('', data.count), beard: strands('beard_', data.beard), notes: [],
  }
}

async function draw(query: string): Promise<Record<string, number>> {
  const q = new URLSearchParams(query)
  const { stage, view, model, hair } = await (made ??= setup(q))
  const num = (key: string, or = 0) => Number(q.get(key) ?? or)
  const spec = newAvatar()
  const key = q.get('photo')
  if (key && !scans.has(key)) scans.set(key, loadScan(key, model))
  const scan = key ? await scans.get(key)! : null
  spec.body.macros.frame = num('frame', 0.5)
  for (const macro of ['weight', 'height', 'age'] as const) if (q.has(macro)) spec.body.macros[macro] = num(macro)
  view.setShape(scan && !q.has('refit') ? scan.shape : spec.body, scan && !q.has('refit') ? scan.residual : null)
  spec.skin.source = q.get('skin') ?? 'skin-1'
  view.setLook(spec)
  const hex = (name: string) => (q.has(name) ? (`#${q.get(name)}` as Hex) : null)
  Object.assign(spec.hair, { kind: HAIR_KINDS.find((kind) => kind === q.get('kind')) ?? 'photo', style: scan ? 'photo' : (q.get('style') ?? 'none'), beard: scan ? 'photo' : (q.get('beard') ?? 'none'), brows: q.get('brows') ?? 'photo', color: hex('color'), tips: hex('tips') })
  for (const name of ['highlights', 'grey', 'length', 'volume', 'curl', 'frizz', 'thickness', 'shine'] as const) spec.hair[name] = num(name)
  spec.hair.physics = q.get('physics') !== '0'
  const started = performance.now()
  hair.setBody(view.basePositions, view.rig)
  await hair.setSpec(spec.hair, scan)
  const groomed = performance.now() - started
  await view.ready
  Object.assign(spec.scene, { light: q.get('light') ?? 'studio', backdrop: q.get('backdrop') ?? 'wall', turn: (num('turn') * Math.PI) / 180 })
  stage.setScene(spec.scene, scan?.light)

  const pose = restPose(view.rig)
  const rad = Math.PI / 180
  pose.q[BONE.head] = qMul(qMul(qAxis([0, 1, 0], num('shake') * rad), qAxis([1, 0, 0], num('nod') * rad)), qAxis([0, 0, 1], num('tilt') * rad))
  const acting: Performance = { pose, face: {}, gaze: { yaw: 0, pitch: 0 }, planted: { l: true, r: true } }
  view.apply(acting)
  stage.show((q.get('shot') as Shot) ?? 'face', view, false)
  const { camera } = stage
  const { controls } = (stage as unknown as { rig: { controls: { target: typeof camera.position; update(): void } } }).rig
  controls.target.y += num('up')
  const d = camera.position.clone().sub(controls.target)
  const around = Math.atan2(d.x, d.z) + num('orbit') * rad
  const above = Math.asin(d.y / d.length()) + num('lift') * rad
  const r = d.length() / num('zoom', 1)
  camera.position.set(Math.sin(around) * Math.cos(above) * r, Math.sin(above) * r, Math.cos(around) * Math.cos(above) * r).add(controls.target)
  controls.update()
  if (q.get('live') === '1') {
    if (q.has('clip')) {
      const { Performer } = await import('@/motion')
      const performer = new Performer(view.rig)
      await performer.play(q.get('clip')!)
      stage.onFrame((dt) => {
        view.apply(performer.update(dt))
        hair.update(dt, view.skin)
      })
    } else stage.onFrame((dt) => hair.update(dt, view.skin))
    return { groomed }
  }
  hair.object.visible = q.get('bare') !== '1'
  // give the hair time to settle in this pose
  for (let i = 0; i < num('settle', 60); i++) hair.update(1 / 30, view.skin)
  hair.update(1 / 30, view.skin)
  stage.renderOnce()
  const before = performance.now()
  stage.renderOnce()
  return { groomed, frame: performance.now() - before }
}

window.draw = async (query) => {
  window.ready = false
  try {
    const out = await draw(query)
    window.ready = true
    return out
  } catch (error) {
    window.failed = error instanceof Error ? `${error.message}\n${error.stack}` : String(error)
    document.title = `Failed: ${window.failed}`
    throw error
  }
}
void window.draw(location.search)
