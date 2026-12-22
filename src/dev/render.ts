/**
 * Photographs an avatar. Parameters:
 * skin= light= backdrop= shot= curve=film|agx|neutral|aces  frame=0..1  weight= muscle= height= build=key:value,… (details)
 * face=unit:value,…  yaw= pitch= (degrees)  look=key:value,… (skin)  eyes=key:value,…  make=lips:~aa0000:0.8,liner:~000000:1,… (~ stands for #)
 * pose=rest|stand|a pose id  orbit=degrees  lift=degrees  zoom=  fov=  at=x,y,z  wear=garment ids  live=1  webgl=1  turn= exposure= depth= grain= vignette=
 * offscreen=1 (for browsers that cannot show a WebGPU canvas)  only=mesh names (draws nothing else)  scan=1 tests photo light with a made-up scan. window.ready becomes true when the picture is complete.
 */
import { RenderTarget } from 'three/webgpu'
import { newAvatar, wear, type Hex } from '@/avatar/spec'
import type { Performance, Scan } from '@/avatar/types'
import { BodyModel, type Expression } from '@/body/BodyModel'
import { restPose, toPose } from '@/body/skeleton'
import type { FaceUnit } from '@/body/sliders'
import { AvatarView, Stage, type Shot } from '@/render'
import type { Curve } from '@/render/Stage'

declare global {
  interface Window {
    ready: boolean | Promise<unknown>
    failed?: string
    draw: (query: string) => Promise<Record<string, number>>
    stage: Stage
    view: AvatarView
  }
}

const pairs = (text: string | null): [string, number][] =>
  (text ?? '').split(',').filter(Boolean).map((p) => {
    const [k, v = '1'] = p.split(':')
    return [k, Number(v)]
  })

let offscreen: RenderTarget | undefined
let made: Promise<{ stage: Stage; view: AvatarView; model: BodyModel }> | undefined

async function setup(q: URLSearchParams) {
  const canvas = document.querySelector<HTMLCanvasElement>('#view')!
  const [stage, model] = await Promise.all([Stage.create(canvas, { forceWebGL: q.get('webgl') === '1', manual: q.get('live') !== '1' }), BodyModel.load()])
  if (q.get('offscreen') === '1') {
    offscreen = new RenderTarget(canvas.width, canvas.height, { depthBuffer: false })
    stage.renderer.setRenderTarget(offscreen)
  }
  const view = new AvatarView(model, stage)
  window.stage = stage
  window.view = view
  return { stage, view, model }
}

/** Shows what is in the target on a plain canvas on top. */
async function copy(stage: Stage, target: RenderTarget): Promise<void> {
  const { width, height } = target
  const pixels = (await stage.renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height)) as Uint8Array
  // WebGPU pads rows to 256 bytes
  const row = pixels.length >= height * width * 4 ? Math.round(pixels.length / height / 4) * 4 : width * 4
  const image = new ImageData(width, height)
  for (let y = 0; y < height; y++) image.data.set(pixels.subarray(y * row, y * row + width * 4), y * width * 4)
  let top = document.querySelector<HTMLCanvasElement>('#copy')
  if (!top) {
    top = Object.assign(document.createElement('canvas'), { id: 'copy' })
    top.style.cssText = 'position:absolute;inset:0'
    document.body.append(top)
  }
  top.width = width
  top.height = height
  top.getContext('2d')!.putImageData(image, 0, 0)
}

/** A scan with plain skin and light from one side, to compare the picture with the formula. */
function madeUpScan(): Scan {
  const color = { width: 4, height: 4, data: new Uint8ClampedArray(64).map((_, i) => [196, 148, 122, 255][i % 4]) }
  const light = new Float32Array(27)
  const set = (i: number, r: number, g: number, b: number) => light.set([r, g, b], i * 3)
  set(0, 2.2, 2.1, 2)
  set(1, 0.4, 0.42, 0.5)
  set(2, 0.5, 0.5, 0.5)
  set(3, 0.9, 0.8, 0.65)
  const shape = newAvatar().body
  return {
    id: 'test', photo: { width: 1, height: 1, data: new Uint8ClampedArray(4) }, shape, residual: new Float32Array(0), pose: { hip: [0, 0, 0], q: [] }, expression: {}, gaze: { yaw: 0, pitch: 0 },
    camera: { width: 700, height: 900, focal: 2000, cx: 350, cy: 450, position: [0, 1, 5], rotation: [0, 0, 0, 1] }, light,
    body: { color, normal: null, extra: null }, eyes: { iris: [0.09, 0.05, 0.03], rim: [0.03, 0.02, 0.012], white: [0.6, 0.56, 0.52] },
    tones: { skin: [0.5, 0.3, 0.2], lips: [0.4, 0.15, 0.13], hair: [0.03, 0.02, 0.01], brows: [0.03, 0.02, 0.01] }, garments: [], hair: null, beard: null, notes: [],
  }
}

async function draw(query: string): Promise<Record<string, number>> {
  const q = new URLSearchParams(query)
  const { stage, view, model } = await (made ??= setup(q))
  const num = (key: string, or: number) => Number(q.get(key) ?? or)
  const spec = newAvatar()
  const times: Record<string, number> = {}
  const timed = <T>(name: string, run: () => T): T => {
    const t = performance.now()
    const out = run()
    times[name] = performance.now() - t
    return out
  }

  spec.body.macros.frame = num('frame', 0.5)
  spec.body.macros.weight = num('weight', spec.body.macros.weight)
  spec.body.macros.muscle = num('muscle', spec.body.macros.muscle)
  spec.body.macros.height = num('height', spec.body.macros.height)
  if (q.has('age')) spec.body.macros.age = num('age', 0)
  if (q.has('bust')) spec.body.macros.bust = num('bust', 0.5)
  for (const [id, v] of pairs(q.get('build'))) spec.body.details[id] = v
  timed('shape', () => view.setShape(spec.body))

  spec.skin.source = q.get('skin') ?? 'skin-1'
  Object.assign(spec.skin, Object.fromEntries(pairs(q.get('look'))))
  for (const p of (q.get('eyes') ?? '').split(',').filter(Boolean)) {
    const [k, v] = p.replace('~', '#').split(':')
    if (k === 'color') spec.eyes.color = v as Hex
    else Object.assign(spec.eyes, { [k]: Number(v) })
  }
  for (const p of (q.get('make') ?? '').split(',').filter(Boolean)) {
    const [k, color, amount = '1', gloss = '0.3'] = p.replace('~', '#').split(':')
    if (k === 'lashes') spec.makeup.lashes = Number(color)
    else if (k === 'lips') spec.makeup.lips = { color: color as Hex, amount: Number(amount), gloss: Number(gloss) }
    else if (k === 'shadow' || k === 'liner' || k === 'brows') spec.makeup[k] = { color: color as Hex, amount: Number(amount) }
  }
  const scan = q.get('scan') === '1' ? madeUpScan() : null
  view.setScan(scan)
  view.setLook(spec)
  if (q.has('scalp')) view.setScalp([0.03, 0.018, 0.012], num('scalp', 0))
  else view.setScalp([0.03, 0.018, 0.012], 0)
  await view.ready

  if (q.has('wear')) {
    const { fitOutfit } = await import('@/wardrobe')
    view.setGarments(q.get('wear') ? await fitOutfit(q.get('wear')!.split(',').map((id) => wear(id)), { model, positions: view.basePositions }) : [])
  }

  Object.assign(spec.scene, { light: q.get('light') ?? 'studio', backdrop: q.get('backdrop') ?? 'wall', turn: (num('turn', 0) * Math.PI) / 180, exposure: num('exposure', 0), depth: num('depth', 0.3), grain: num('grain', 0), vignette: num('vignette', 0) })
  if (q.get('backdrop')?.match(/^[0-9a-f]{6}$/)) spec.scene.backdrop = `#${q.get('backdrop')}`
  stage.setScene(spec.scene, scan?.light)
  if (q.has('curve')) stage.setCurve(q.get('curve') as Curve)

  let pose = restPose(view.rig)
  if (q.get('pose') === 'stand' || q.get('pose') === null) {
    const { posture } = await import('@/wardrobe/postures')
    pose = toPose(view.rig, posture('stand', view.rig))
  } else if (q.get('pose') && q.get('pose') !== 'rest') {
    const { poseFor } = await import('@/motion')
    pose = poseFor(q.get('pose')!, view.rig) ?? pose
  }
  const face: Expression = {}
  for (const [unit, v] of pairs(q.get('face'))) face[unit as FaceUnit] = v
  const acting: Performance = { pose, face, gaze: { yaw: (num('yaw', 0) * Math.PI) / 180, pitch: (num('pitch', 0) * Math.PI) / 180 }, planted: { l: true, r: true } }
  timed('apply', () => view.apply(acting))
  stage.show((q.get('shot') as Shot) ?? 'full', view, false)
  const { camera } = stage
  const controls = (stage as unknown as { rig: { controls: { target: { x: number; y: number; z: number; set(x: number, y: number, z: number): void }; update(): void } } }).rig.controls
  if (q.has('at')) {
    const { x, y, z } = controls.target
    const [dx, dy, dz] = q.get('at')!.split(',').map(Number)
    controls.target.set(x + dx, y + dy, z + dz)
    camera.position.x += dx
    camera.position.y += dy
    camera.position.z += dz
  }
  const d = camera.position.clone().sub(controls.target as unknown as typeof camera.position)
  const around = Math.atan2(d.x, d.z) + (num('orbit', 0) * Math.PI) / 180
  const above = Math.asin(d.y / d.length()) + (num('lift', 0) * Math.PI) / 180
  const r = d.length() / num('zoom', 1)
  camera.position.set(Math.sin(around) * Math.cos(above) * r, Math.sin(above) * r, Math.cos(around) * Math.cos(above) * r).add(controls.target as unknown as typeof camera.position)
  controls.update()
  // a long lens for macro pictures of eyes and mouth
  camera.fov = num('fov', camera.fov)
  camera.updateProjectionMatrix()
  // names of meshes to draw alone, to find the one that breaks a driver
  if (q.has('only')) stage.scene.traverse((o) => { if ('isMesh' in o) o.visible = q.get('only')!.split(',').includes(o.name) })
  if (q.get('live') === '1') {
    const { Performer } = await import('@/motion')
    const performer = new Performer(view.rig)
    if (q.has('clip')) await performer.play(q.get('clip')!)
    stage.onFrame((dt) => {
      performer.lookAt([camera.position.x, camera.position.y, camera.position.z])
      view.apply(performer.update(dt))
    })
  } else {
    timed('first', () => stage.renderOnce())
    timed('second', () => stage.renderOnce())
    if (offscreen) await copy(stage, offscreen)
  }
  return times
}

window.draw = async (query) => {
  window.ready = false
  const out = await draw(query)
  await new Promise((resolve) => requestAnimationFrame(resolve))
  window.ready = true
  return out
}
window.draw(location.search).then(
  (times) => console.info(JSON.stringify(times)),
  (error: unknown) => {
    window.failed = String(error instanceof Error ? (error.stack ?? error.message) : error)
    window.ready = true
  },
)
