/**
 * Makes files from an avatar and shows them next to the stage. Parameters:
 * wear=garment ids  style= beard= color=hex (hair)  skin=  lips=hex  pose=stand|rest|a pose id  face=unit:value,…  yaw= pitch= (degrees)
 * weight= height=  light= backdrop=  webgl=1
 * project=url of a .3dyou file: its avatar with its scan, in the pose of the photo unless pose= says otherwise
 * In the console: await make('glb', { clips: ['walk'] }) returns the size, await save() downloads the file,
 * await project() saves and opens a project with a large made-up scan, in the browser's storage and as a file.
 * await see({ from: 'file'|'stage', shot, orbit, clip, at, unit, value }) draws one picture.
 */
import { AnimationMixer, Mesh, RenderTarget, type AnimationClip, type Group, type Object3D } from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { newAvatar, wear, type Hex } from '@/avatar/spec'
import type { Performance, Scan } from '@/avatar/types'
import { BodyModel, type Expression } from '@/body/BodyModel'
import { stanceOf, standIn } from '@/fit/shoeStance'
import { restPose, toPose } from '@/body/skeleton'
import type { FaceUnit } from '@/body/sliders'
import type { Rgba } from '@/core/image'
import { download, FORMATS, type ExportSource, type ModelOptions } from '@/export'
import { HairView } from '@/hair'
import { poseFor } from '@/motion'
import { copyPose } from '@/motion/fk'
import { AvatarView, Stage, type Shot } from '@/render'
import { fitOutfit, soleDepth } from '@/wardrobe'
import { posture } from '@/wardrobe/postures'
import { readProject } from '@/project'
import { fakeScan } from './studio-scan'

interface Look {
  from?: 'file' | 'stage'
  shot?: Shot
  /** Degrees around the avatar and above it. */
  orbit?: number
  lift?: number
  zoom?: number
  /** Movement by name and second. */
  clip?: string
  at?: number
  /** One face unit of the file. */
  unit?: string
  value?: number
}

declare global {
  interface Window {
    ready: boolean | Promise<unknown>
    failed?: string
    make: (id: string, options?: Partial<ModelOptions>) => Promise<{ size: number; seconds: number }>
    save: () => void
    see: (look: Look) => Promise<string[]>
    halt: AbortController
    project: () => Promise<Record<string, unknown>>
    source: ExportSource
  }
}

const q = new URLSearchParams(location.search)
const num = (key: string, or = 0) => Number(q.get(key) ?? or)
const list = (key: string) => (q.get(key) ?? '').split(',').filter(Boolean)

async function setup(): Promise<ExportSource & { acting: Performance }> {
  const canvas = document.querySelector<HTMLCanvasElement>('#view')!
  const [stage, model] = await Promise.all([Stage.create(canvas, { forceWebGL: q.get('webgl') === '1', manual: true, quality: 'high' }), BodyModel.load()])
  const view = new AvatarView(model, stage)
  // software WebGPU loses its device as soon as anything is drawn on the canvas itself
  if (q.get('offscreen') === '1') stage.renderer.setRenderTarget(new RenderTarget(64, 64))
  const hair = new HairView(stage, model)
  hair.onScalp = (...scalp) => view.setScalp(...scalp)
  view.setHair(hair.object, () => hair.strands())
  const saved = q.has('project') ? await readProject(await (await fetch(q.get('project')!)).blob()) : null
  const spec = saved?.spec ?? newAvatar()
  for (const macro of ['weight', 'height', 'frame'] as const) if (q.has(macro)) spec.body.macros[macro] = num(macro)
  // a made-up reading of a photo, with holes in the shirt to try the cut-out edge
  const scan = q.has('scan') ? await fakeScan(new URLSearchParams('pace=0'))(new File([], 'photo'), { height: null, frame: null }, {}) : (saved?.scan ?? null)
  if (scan && !saved) {
    const { color } = scan.garments[0].maps
    for (let i = 0; i < color.width * color.height; i++) if (Math.hypot((i % 32) - 16, (Math.floor(i / color.width) % 32) - 16) < 6) color.data[i * 4 + 3] = 0
  }
  if (scan) view.setScan(scan)
  view.setShape(spec.body)
  if (!saved || q.has('skin')) spec.skin.source = q.get('skin') ?? (scan ? 'photo' : 'skin-1')
  if (q.has('lips')) spec.makeup.lips = { color: `#${q.get('lips')}` as Hex, amount: 0.8, gloss: 0.4 }
  view.setLook(spec)
  if (!saved || q.has('style')) Object.assign(spec.hair, { style: q.get('style') ?? 'none', beard: q.get('beard') ?? 'none', color: q.has('color') ? `#${q.get('color')}` : null })
  hair.setBody(view.basePositions, view.rig)
  await hair.setSpec(spec.hair, scan)
  if (!saved) spec.outfit = [...list('wear'), ...(scan?.garments ?? []).map((g) => g.id)].map((id) => wear(id))
  const garments = await fitOutfit(spec.outfit, { model, positions: view.basePositions }, { scans: Object.fromEntries((scan?.garments ?? []).map((g) => [g.id, g])) })
  view.setGarments(garments)
  const stance = stanceOf(garments.filter((g) => g.slot === 'shoes').flatMap((g) => g.parts.map((p) => p.mesh)), view.rig)
  view.root.position.y = stance.raise.l || stance.raise.r ? stance.depth : soleDepth(garments)
  await view.ready
  if (!saved || q.has('light')) Object.assign(spec.scene, { light: q.get('light') ?? 'studio', backdrop: q.get('backdrop') ?? 'wall', depth: 0, grain: 0, vignette: 0 })
  stage.setScene(spec.scene)
  const name = q.get('pose') ?? (saved?.scan ? 'photo' : 'stand')
  const chosen = name === 'photo' && scan ? scan.pose : name === 'rest' ? restPose(view.rig) : name === 'stand' ? toPose(view.rig, posture('stand', view.rig)) : (poseFor(name, view.rig) ?? restPose(view.rig))
  // the shoes change it below, and the scan keeps its own
  const pose = copyPose(chosen)
  const face: Expression = saved && !q.has('face') ? { ...scan?.expression } : Object.fromEntries(list('face').map((p) => p.split(':')).map(([k, v = '1']) => [k as FaceUnit, Number(v)]))
  const rad = Math.PI / 180
  const acting: Performance = { pose, face, gaze: { yaw: num('yaw') * rad, pitch: num('pitch') * rad }, planted: { l: true, r: true } }
  standIn(stance, view.rig, acting.pose, acting.planted)
  view.apply(acting)
  for (let i = 0; i < 20; i++) hair.update(1 / 30, view.skin)
  return { stage, view, hair, spec, scan, stance, acting }
}

let made: Blob | null = null
let kind = 'glb'
let loaded: { scene: Group; clips: AnimationClip[] } | null = null

async function load(blob: Blob): Promise<{ scene: Group; clips: AnimationClip[] }> {
  const { scene, animations } = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
  scene.traverse((o) => {
    o.frustumCulled = false
    o.castShadow = o.receiveShadow = true
  })
  return { scene, clips: animations }
}

const starting = setup()

window.make = async (id, options = {}) => {
  const source = await starting
  const format = FORMATS.find((f) => f.id === id)
  if (!format) throw new Error(`There is no format "${id}"`)
  window.halt = new AbortController()
  const start = performance.now()
  made = await format.run(source, { clips: [], face: true, hair: true, texture: 2048, ...options }, (share) => (document.title = `${Math.round(share * 100)} %`), window.halt.signal)
  kind = format.extension
  loaded = id === 'glb' ? await load(made) : null
  return { size: made.size, seconds: (performance.now() - start) / 1000 }
}
window.save = () => {
  if (made) download(made, 'avatar', kind)
}

window.see = async ({ from = 'file', shot = 'full', orbit = 0, lift = 0, zoom = 1, clip, at = 0, unit, value = 1 }) => {
  const { stage, view, acting, hair } = await starting
  const file = loaded?.scene
  if (from === 'file' && !file) throw new Error('Make a GLB first')
  if (clip === undefined) view.apply({ ...acting, face: unit ? { ...acting.face, [unit]: value } : acting.face })
  hair?.update(1 / 30, view.skin)
  stage.show(shot, view, false)
  const { camera } = stage
  const { controls } = (stage as unknown as { rig: { controls: { target: typeof camera.position; update(): void } } }).rig
  const d = camera.position.clone().sub(controls.target)
  const around = Math.atan2(d.x, d.z) + (orbit * Math.PI) / 180
  const above = Math.asin(d.y / d.length()) + (lift * Math.PI) / 180
  const r = d.length() / zoom
  camera.position.set(Math.sin(around) * Math.cos(above) * r, Math.sin(above) * r, Math.cos(around) * Math.cos(above) * r).add(controls.target)
  controls.update()
  const names: string[] = []
  const mixer = file && new AnimationMixer(file)
  if (file && mixer) {
    if (clip !== undefined) {
      const chosen = loaded!.clips.find((c) => c.name === clip)
      if (!chosen) throw new Error(`No clip "${clip}" among ${loaded!.clips.map((c) => c.name).join(', ')}`)
      mixer.clipAction(chosen).play()
      mixer.setTime(at)
    }
    file.traverse((o: Object3D) => {
      if (!(o instanceof Mesh)) return
      names.push(o.name)
      const slot = unit && o.morphTargetDictionary?.[unit]
      if (typeof slot === 'number' && o.morphTargetInfluences) o.morphTargetInfluences[slot] = value
    })
    if (from === 'file') stage.scene.add(file)
  }
  view.root.visible = from === 'stage'
  stage.renderOnce()
  stage.renderOnce()
  view.root.visible = true
  file?.removeFromParent()
  // back to the pose the file opens with
  mixer?.stopAllAction()
  await new Promise((resolve) => requestAnimationFrame(resolve))
  return names
}

async function pixels(url: string, size: number): Promise<Rgba> {
  const image = await createImageBitmap(await (await fetch(url)).blob(), { resizeWidth: size, resizeHeight: size })
  const context = new OffscreenCanvas(size, size).getContext('2d')!
  context.drawImage(image, 0, 0)
  return context.getImageData(0, 0, size, size) as Rgba
}

window.project = async () => {
  const { spec, view, hair } = await starting
  const { packProject, saveLocal, listLocal, openLocal, deleteLocal } = await import('@/project')
  const color = await pixels('/assets/skins/skin-3.webp', 2048)
  const normal = await pixels('/assets/skins/relief.webp', 2048)
  for (let i = 3; i < normal.data.length; i += 4) normal.data[i] = 255
  const cloth = await pixels('/assets/wardrobe/straight-jeans.color.webp', 1024)
  for (let i = 3; i < cloth.data.length; i += 4) cloth.data[i] = i % 4096 < 600 ? 0 : 255
  const vertices = 6000
  const scan: Scan = {
    id: `test-${Date.now()}`, photo: await pixels('/assets/skins/skin-3.webp', 1600), shape: spec.body, residual: Float32Array.from(view.basePositions, (x) => Math.sin(x * 40) * 0.004),
    pose: restPose(view.rig), expression: { jawOpen: 0.2 }, gaze: { yaw: 0, pitch: 0 }, camera: { width: 1600, height: 1600, focal: 3000, cx: 800, cy: 800, position: [0, 1, 4], rotation: [0, 0, 0, 1] }, light: new Float32Array(27).fill(0.5),
    body: { color, normal, extra: normal }, eyes: { iris: [0.1, 0.05, 0.02], rim: [0.02, 0.01, 0.01], white: [0.6, 0.55, 0.5] }, tones: { skin: [0.5, 0.3, 0.2], lips: [0.4, 0.2, 0.2], hair: [0.02, 0.02, 0.01], brows: [0.03, 0.02, 0.01] },
    garments: [{ id: 'photo:top', label: 'Shirt', slot: 'top', layer: 10, bindIds: new Uint16Array(vertices * 3), bindWeights: new Float32Array(vertices * 3).fill(1 / 3), offsets: new Float32Array(vertices * 3).fill(0.003), uvs: new Float32Array(vertices * 2).fill(0.5), indices: new Uint32Array(vertices * 6), bones: new Uint16Array(vertices * 4), weights: Float32Array.from({ length: vertices * 4 }, (_, i) => (i % 4 ? 0 : 1)), maps: { color: cloth, normal: null, extra: null }, roughness: 0.8 }],
    hair: hair?.strands() ?? null, beard: null, notes: [],
  }
  const out: Record<string, unknown> = { strands: scan.hair?.count ?? 0 }
  const timed = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
    const start = performance.now()
    const value = await run()
    out[name] = Math.round(performance.now() - start)
    return value
  }
  /** Largest and mean difference of the colours that can be seen. */
  const apart = (a: Rgba, b: Rgba | null | undefined) => {
    if (!b || a.data.length !== b.data.length) return 'another size'
    let [most, sum, n] = [0, 0, 0]
    for (let i = 0; i < a.data.length; i++) {
      if (i % 4 < 3 && a.data[i | 3] === 0) continue
      const d = Math.abs(a.data[i] - b.data[i])
      most = Math.max(most, d)
      sum += d
      n++
    }
    return [most, Math.round((sum / n) * 1000) / 1000]
  }
  const project = { id: crypto.randomUUID(), spec: { ...spec, name: 'Storage test', scan: scan.id }, scan, hair: {}, thumbnail: null }
  const info = await timed('first save ms', () => saveLocal(project))
  await timed('second save ms', () => saveLocal({ ...project, spec: { ...project.spec, name: 'Storage test 2' } }))
  out.listed = (await listLocal()).filter((p) => p.id === info.id).map((p) => p.name)
  const back = await timed('open ms', () => openLocal(info.id))
  out['skin colour'] = apart(color, back.scan?.body.color)
  out['skin normal'] = apart(normal, back.scan?.body.normal)
  out['cloth with holes'] = apart(cloth, back.scan?.garments[0].maps.color)
  const file = await timed('file ms', () => packProject(project))
  out['file MB'] = file.size / 1e6
  const read = await timed('read ms', () => readProject(file))
  out['read name'] = read.spec.name
  await deleteLocal(info.id)
  out['left after delete'] = (await listLocal()).filter((p) => p.id === info.id).length
  out['gone'] = await openLocal(info.id).then(() => 'still there', (error: unknown) => String(error))
  out['junk'] = await readProject(new Blob(['PK junk'])).then(() => 'accepted', (error: unknown) => String(error))
  return out
}

starting.then(
  (source) => {
    window.source = source
    window.ready = true
    return window.see({ from: 'stage' })
  },
  (error: unknown) => {
    window.failed = String(error instanceof Error ? (error.stack ?? error.message) : error)
    window.ready = true
  },
)
