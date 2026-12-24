/**
 * Shows what the reconstruction made of a photo, on the real stage. Parameters: webgl=1
 * In the console: await measure('/photo.jpg', { height: 1.7 }, '/face.jpg') runs the whole way from the photo, await load('/scan.pack') opens a stored
 * scan, await see({ shot, orbit, light, pose }) draws a picture and returns it as a data URL, where('head') tells where a
 * part of the body is in the photo, await keep() returns the scan as bytes.
 */
import { Matrix4 } from 'three/webgpu'
import { newAvatar, type AvatarSpec } from '@/avatar/spec'
import type { Performance, Scan } from '@/avatar/types'
import { BodyModel, SKIN_VERTS } from '@/body/BodyModel'
import { BONES, restPose } from '@/body/skeleton'
import { skinPositions } from '@/core/mesh'
import { HairView } from '@/hair'
import { poseFor } from '@/motion'
import { packScan, unpackScan } from '@/project'
import { AvatarView, Stage, type Shot } from '@/render'
import { scanPhoto, specFromScan, type ScanAnswers } from '@/scan'
import { fitOutfit, soleDepth } from '@/wardrobe'
import { BAREFOOT, stanceOf, standIn } from '@/fit/shoeStance'

interface Look {
  shot?: Shot
  /** Degrees around the avatar and above it. */
  orbit?: number
  lift?: number
  zoom?: number
  /** A light set, 'photo' by default. 'flat' shows the colours without any light on them. */
  light?: string
  backdrop?: string
  /** 'photo', 'rest' or the id of a pose. */
  pose?: string
  width?: number
  height?: number
  /** Leaves out clothes or hair. */
  without?: ('clothes' | 'hair')[]
  /** Exposures that are averaged. One is fast, two dozen are what a saved picture gets. */
  exposures?: number
  /** Only this part of the shot 'photo': left, top, right and bottom as shares of the photo. */
  crop?: [number, number, number, number] | null
}

const q = new URLSearchParams(location.search)
const canvas = document.querySelector<HTMLCanvasElement>('#view')!
const [stage, model] = await Promise.all([Stage.create(canvas, { forceWebGL: q.get('webgl') === '1', manual: true, quality: 'high' }), BodyModel.load()])
const view = new AvatarView(model, stage)
const hair = new HairView(stage, model)
hair.onScalp = (...scalp) => view.setScalp(...scalp)
let scan: Scan | null = null
let stance = BAREFOOT
let lift = 0
let spec: AvatarSpec = newAvatar()

async function dress(next: Scan) {
  scan = next
  spec = specFromScan(next)
  view.setScan(next)
  view.setShape(spec.body, next.residual)
  view.setLook(spec)
  hair.setBody(view.basePositions, view.rig)
  view.setHair(hair.object, () => hair.strands())
  await hair.setSpec(spec.hair, next)
  const garments = await fitOutfit(spec.outfit, { model, positions: view.basePositions }, { scans: Object.fromEntries(next.garments.map((g) => [g.id, g])) })
  view.setGarments(garments)
  await hair.setGarments(garments)
  stance = stanceOf(garments.filter((g) => g.slot === 'shoes').flatMap((g) => g.parts.map((p) => p.mesh)), view.rig)
  lift = stance.raise.l || stance.raise.r ? stance.depth : soleDepth(garments)
  await view.ready
  return { frame: next.shape.macros.frame, garments: next.garments.map((g) => `${g.id} ${g.offsets.length / 3}`), hair: next.hair?.count ?? 0, beard: next.beard?.count ?? 0, notes: next.notes, eyes: next.eyes, tones: next.tones }
}

const PARTS = { head: /^head/, hands: /^(hand|thumb|index|middle|ring|pinky)/, feet: /^(foot|ball)/, trunk: /^(spine|pelvis)/, body: /./ }

/** Left, top, right and bottom of a part in the photo, as shares of its width and height. */
function where(part: keyof typeof PARTS): number[] {
  if (!scan) throw new Error('Load a scan first')
  const { model: m, camera: c } = { model, camera: scan.camera }
  view.apply({ pose: scan.pose, face: scan.expression, gaze: scan.gaze, planted: { l: true, r: true } })
  const at = skinPositions(view.basePositions, m.skinBones, m.skinWeights, view.skin)
  const [x, y, z, w] = c.rotation
  const box = [1, 1, 0, 0]
  for (let v = 0; v < SKIN_VERTS; v++) {
    if (!PARTS[part].test(BONES[m.skinBones[v * 4]] ?? '')) continue
    // the inverse of the camera's turn
    const p = [at[v * 3] - c.position[0], at[v * 3 + 1] - c.position[1], at[v * 3 + 2] - c.position[2]]
    const t = [2 * (-y * p[2] + z * p[1]), 2 * (-z * p[0] + x * p[2]), 2 * (-x * p[1] + y * p[0])]
    const q = [p[0] + w * t[0] - y * t[2] + z * t[1], p[1] + w * t[1] - z * t[0] + x * t[2], p[2] + w * t[2] - x * t[1] + y * t[0]]
    const px = (c.cx + (c.focal * q[0]) / -q[2]) / c.width
    const py = (c.cy - (c.focal * q[1]) / -q[2]) / c.height
    box[0] = Math.min(box[0], px)
    box[1] = Math.min(box[1], py)
    box[2] = Math.max(box[2], px)
    box[3] = Math.max(box[3], py)
  }
  return box
}

/** While set, the camera only shows this part of the photo's frame. */
let cropped: Look['crop'] = null
{
  const { camera } = stage
  const usual = camera.updateProjectionMatrix.bind(camera)
  camera.updateProjectionMatrix = () => {
    if (!cropped || !scan) return usual()
    camera.aspect = scan.camera.width / scan.camera.height
    usual()
    const [x0, y0, x1, y1] = cropped
    const [w, h] = [x1 - x0, y1 - y0]
    camera.projectionMatrix.premultiply(new Matrix4().set(1 / w, 0, 0, -(x0 + x1 - 1) / w, 0, 1 / h, 0, (y0 + y1 - 1) / h, 0, 0, 1, 0, 0, 0, 0, 1))
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  }
}

const blobUrl = (blob: Blob) => new Promise<string>((resolve) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result as string)
  reader.readAsDataURL(blob)
})

Object.assign(window, {
  measure: async (url: string, answers: Partial<ScanAnswers> = {}, faceUrl: string | null = null) => {
    const started = performance.now()
    const times: Record<string, number> = {}
    const [photo, face] = await Promise.all([url, faceUrl].map(async (u) => (u ? (await fetch(u)).blob() : null)))
    const result = await scanPhoto(photo!, { height: null, frame: null, ...answers }, {
      face,
      onProgress: ({ step, done }) => {
        if (step in times) return
        times[step] = Math.round((performance.now() - started) / 100) / 10
        console.log(`${times[step]} s: ${step} (${Math.round(done * 100)} %)`)
      },
    })
    return { seconds: Math.round((performance.now() - started) / 1000), times, ...(await dress(result)) }
  },
  load: async (url: string) => dress(await unpackScan(new Uint8Array(await (await fetch(url)).arrayBuffer()))),
  see: async ({ shot = 'full', orbit = 0, lift: above = 0, zoom = 1, light = 'photo', backdrop = 'wall', pose = 'photo', width = 900, height = 1200, without = [], exposures = 1, crop = null }: Look) => {
    if (!scan) throw new Error('Load a scan first')
    const flat = light === 'flat'
    Object.assign(spec.scene, { light: flat ? 'photo' : light, backdrop, depth: 0, grain: 0, vignette: 0 })
    stage.setScene(spec.scene, flat ? Float32Array.from({ length: 27 }, (_, i) => (i < 3 ? 1 / 0.282095 : 0)) : scan.light)
    view.setHair(without.includes('hair') ? null : hair.object, () => (without.includes('hair') ? null : hair.strands()))
    const still = pose === 'photo'
    const held: Performance = {
      pose: still ? scan.pose : pose === 'rest' ? restPose(view.rig) : (poseFor(pose, view.rig) ?? restPose(view.rig)),
      face: still ? scan.expression : {},
      gaze: still ? scan.gaze : { yaw: 0, pitch: 0 },
      planted: { l: true, r: true },
    }
    held.pose = { hip: [...held.pose.hip], q: held.pose.q.slice() }
    standIn(stance, view.rig, held.pose, held.planted)
    // the camera of the photo saw the person where the scan puts them
    view.root.position.y = shot === 'photo' ? 0 : lift
    view.apply(held)
    // views are chosen for the shape of the picture and not for that of the page
    ;(stage as unknown as { rig: { setAspect(aspect: number): void } }).rig.setAspect(width / height)
    stage.show(shot, view, false)
    if (orbit || above || zoom !== 1) {
      const { camera } = stage
      const { controls } = (stage as unknown as { rig: { controls: { target: typeof camera.position; update(): void } } }).rig
      const d = camera.position.clone().sub(controls.target)
      const around = Math.atan2(d.x, d.z) + (orbit * Math.PI) / 180
      const height = Math.asin(d.y / d.length()) + (above * Math.PI) / 180
      const r = d.length() / zoom
      camera.position.set(Math.sin(around) * Math.cos(height) * r, Math.sin(height) * r, Math.cos(around) * Math.cos(height) * r).add(controls.target)
      controls.update()
    }
    hair.update(1 / 30, view.skin)
    stage.renderOnce(1 / 30)
    cropped = crop
    try {
      return await blobUrl(await stage.still({ width, height, exposures, patience: Infinity }))
    } finally {
      cropped = null
      stage.camera.updateProjectionMatrix()
    }
  },
  where,
  size: () => [scan!.camera.width, scan!.camera.height],
  keep: async () => packScan(scan!),
  /** For experiments in the console. */
  parts: { stage, view, hair },
  ready: true,
})
