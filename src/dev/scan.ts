/**
 * Shows what the reconstruction made of a photo, on the real stage. Parameters: webgl=1
 * In the console: await measure('/photo.jpg') runs the whole way from the photo, await load('/scan.pack') opens a stored
 * scan, await see({ shot, orbit, light, pose }) draws a picture and returns it as a data URL, await keep() returns the
 * scan as bytes.
 */
import { newAvatar, type AvatarSpec } from '@/avatar/spec'
import type { Performance, Scan } from '@/avatar/types'
import { BodyModel } from '@/body/BodyModel'
import { restPose } from '@/body/skeleton'
import { HairView } from '@/hair'
import { poseFor } from '@/motion'
import { packScan, unpackScan } from '@/project'
import { AvatarView, Stage, type Shot } from '@/render'
import { scanPhoto, specFromScan, type ScanAnswers } from '@/scan'
import { fitOutfit, soleDepth } from '@/wardrobe'

interface Look {
  shot?: Shot
  /** Degrees around the avatar and above it. */
  orbit?: number
  lift?: number
  zoom?: number
  /** A light set, 'photo' by default. */
  light?: string
  backdrop?: string
  /** 'photo', 'rest' or the id of a pose. */
  pose?: string
  width?: number
  height?: number
  /** Leaves out clothes or hair. */
  without?: ('clothes' | 'hair')[]
}

declare global {
  interface Window {
    ready: boolean
    measure: (url: string, answers?: Partial<ScanAnswers>) => Promise<Record<string, unknown>>
    load: (url: string) => Promise<Record<string, unknown>>
    see: (look: Look) => Promise<string>
    keep: () => Promise<Uint8Array>
  }
}

const q = new URLSearchParams(location.search)
const canvas = document.querySelector<HTMLCanvasElement>('#view')!
const [stage, model] = await Promise.all([Stage.create(canvas, { forceWebGL: q.get('webgl') === '1', manual: true, quality: 'high' }), BodyModel.load()])
const view = new AvatarView(model, stage)
const hair = new HairView(stage, model)
hair.onScalp = (color, amount) => view.setScalp(color, amount)
let scan: Scan | null = null
let spec: AvatarSpec = newAvatar()

async function dress(next: Scan) {
  scan = next
  spec = specFromScan(next)
  view.setScan(next)
  view.setShape(spec.body, next.residual)
  view.setLook(spec)
  hair.setBody(view.basePositions, view.rig)
  view.setHair(hair.object)
  await hair.setSpec(spec.hair, next)
  const garments = await fitOutfit(spec.outfit, { model, positions: view.basePositions }, { scans: Object.fromEntries(next.garments.map((g) => [g.id, g])) })
  view.setGarments(garments)
  view.root.position.y = soleDepth(garments)
  await view.ready
  return { frame: next.shape.macros.frame, garments: next.garments.map((g) => `${g.id} ${g.offsets.length / 3}`), hair: next.hair?.count ?? 0, beard: next.beard?.count ?? 0, notes: next.notes, eyes: next.eyes, tones: next.tones }
}

const blobUrl = (blob: Blob) => new Promise<string>((resolve) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result as string)
  reader.readAsDataURL(blob)
})

Object.assign(window, {
  measure: async (url: string, answers: Partial<ScanAnswers> = {}) => {
    const started = performance.now()
    const times: Record<string, number> = {}
    const result = await scanPhoto(await (await fetch(url)).blob(), { height: null, frame: null, ...answers }, {
      onProgress: ({ step, done }) => {
        if (step in times) return
        times[step] = Math.round((performance.now() - started) / 100) / 10
        console.log(`${times[step]} s: ${step} (${Math.round(done * 100)} %)`)
      },
    })
    return { seconds: Math.round((performance.now() - started) / 1000), times, ...(await dress(result)) }
  },
  load: async (url: string) => dress(await unpackScan(new Uint8Array(await (await fetch(url)).arrayBuffer()))),
  see: async ({ shot = 'full', orbit = 0, lift = 0, zoom = 1, light = 'photo', backdrop = 'wall', pose = 'photo', width = 900, height = 1200, without = [] }: Look) => {
    if (!scan) throw new Error('Load a scan first')
    Object.assign(spec.scene, { light, backdrop, depth: 0, grain: 0, vignette: 0 })
    stage.setScene(spec.scene, scan.light)
    view.setHair(without.includes('hair') ? null : hair.object)
    const still = pose === 'photo'
    const held: Performance = {
      pose: still ? scan.pose : pose === 'rest' ? restPose(view.rig) : (poseFor(pose, view.rig) ?? restPose(view.rig)),
      face: still ? scan.expression : {},
      gaze: still ? scan.gaze : { yaw: 0, pitch: 0 },
      planted: { l: true, r: true },
    }
    view.apply(held)
    stage.show(shot, view, false)
    const { camera } = stage
    const { controls } = (stage as unknown as { rig: { controls: { target: typeof camera.position; update(): void } } }).rig
    const d = camera.position.clone().sub(controls.target)
    const around = Math.atan2(d.x, d.z) + (orbit * Math.PI) / 180
    const above = Math.asin(d.y / d.length()) + (lift * Math.PI) / 180
    const r = d.length() / zoom
    camera.position.set(Math.sin(around) * Math.cos(above) * r, Math.sin(above) * r, Math.cos(around) * Math.cos(above) * r).add(controls.target)
    controls.update()
    hair.update(1 / 30, view.skin)
    stage.renderOnce(1 / 30)
    return blobUrl(await stage.still({ width, height }))
  },
  keep: async () => packScan(scan!),
  ready: true,
})
