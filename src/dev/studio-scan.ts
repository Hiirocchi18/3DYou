/** Plays the part of src/scan: takes a picture of a dressed avatar and returns the scan a perfect reading of it would give. */
import { Quaternion, Vector3 } from 'three/webgpu'
import { newAvatar, wear } from '@/avatar/spec'
import type { Scan, ScanGarment, ScanNote } from '@/avatar/types'
import { BodyModel, SKIN_VERTS, VERTS } from '@/body/BodyModel'
import type { Pose } from '@/body/skeleton'
import type { Rgba } from '@/core/image'
import { assetUrl } from '@/core/load'
import { poseFor } from '@/motion'
import type { PersonBox } from '@/photo/types'
import { AvatarView, Stage } from '@/render'
import { SCAN_STEPS, ScanError, type ScanFailure, type ScanMarks, type ScanOptions, type scanPhoto } from '@/scan'
import { fitOutfit } from '@/wardrobe'

const [WIDTH, HEIGHT] = [900, 1200]
const MESSAGES: Partial<Record<string, string>> = {
  nobody: 'I could not find a person in this photo. Use one where your whole body is visible.',
  unreadable: 'This file could not be opened as a photo. Use a JPEG, PNG or WebP picture.',
  'too-small': 'The person in this photo is too small to measure. Use one where the person fills most of the height.',
  download: 'The download stopped. Check your connection and try again.',
  memory: 'This device ran out of memory. Close other tabs and try again.',
  broken: 'Something went wrong while measuring. Try again, or use another photo.',
}

const wait = (seconds: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, seconds * 1000)
    signal?.addEventListener('abort', () => (clearTimeout(timer), reject(new DOMException('Cancelled', 'AbortError'))), { once: true })
  })

async function pixels(source: Blob, width?: number, height?: number): Promise<Rgba> {
  const bitmap = await createImageBitmap(source)
  const canvas = new OffscreenCanvas(width ?? bitmap.width, height ?? bitmap.height)
  const pen = canvas.getContext('2d')!
  pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return { width: canvas.width, height: canvas.height, data: pen.getImageData(0, 0, canvas.width, canvas.height).data }
}

/** A close shirt cut from the skin itself: the simplest garment that has every field a real one has. */
function shirt(model: BodyModel, positions: Float32Array): ScanGarment {
  const joints = model.joints(positions)
  const [low, high] = [joints.thigh_l[1] + 0.02, joints.neck_01[1] - 0.012]
  const reach = Math.abs(joints.lowerarm_l[0]) - 0.05
  const inside = (v: number) => v < SKIN_VERTS && positions[v * 3 + 1] > low && positions[v * 3 + 1] < high && Math.abs(positions[v * 3]) < reach
  const known = new Map<string, number>()
  const [ids, uvs, indices]: number[][] = [[], [], []]
  for (let q = 0; q < model.quads.length; q += 4) {
    if (![0, 1, 2, 3].every((k) => inside(model.quads[q + k]))) continue
    const corner = [0, 1, 2, 3].map((k) => {
      const [v, t] = [model.quads[q + k], model.uvQuads[q + k]]
      const key = `${v}/${t}`
      if (!known.has(key)) {
        known.set(key, ids.length)
        ids.push(v)
        uvs.push(model.uvs[t * 2], model.uvs[t * 2 + 1])
      }
      return known.get(key)!
    })
    indices.push(corner[0], corner[1], corner[2], corner[0], corner[2], corner[3])
  }
  const n = ids.length
  const normals = new Float32Array(VERTS * 3)
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()]
  for (let i = 0; i < indices.length; i += 3) {
    const [p, q, r] = [0, 1, 2].map((k) => ids[indices[i + k]])
    a.fromArray(positions, p * 3)
    b.fromArray(positions, q * 3).sub(a)
    c.fromArray(positions, r * 3).sub(a)
    b.cross(c)
    for (const v of [p, q, r]) [b.x, b.y, b.z].forEach((x, k) => (normals[v * 3 + k] += x))
  }
  const garment: ScanGarment = {
    id: 'photo-top', label: 'Striped shirt', slot: 'top', layer: 2, roughness: 0.85,
    bindIds: new Uint16Array(n * 3), bindWeights: new Float32Array(n * 3), offsets: new Float32Array(n * 3), uvs: new Float32Array(uvs), indices: new Uint32Array(indices), bones: new Uint16Array(n * 4), weights: new Float32Array(n * 4),
    maps: { color: { width: 256, height: 256, data: new Uint8ClampedArray(256 * 256 * 4) }, normal: null, extra: null },
  }
  ids.forEach((v, i) => {
    garment.bindIds.fill(v, i * 3, i * 3 + 3)
    garment.bindWeights[i * 3] = 1
    a.fromArray(normals, v * 3).normalize().multiplyScalar(0.009).toArray(garment.offsets, i * 3)
    for (let k = 0; k < 4; k++) {
      garment.bones[i * 4 + k] = model.skinBones[v * 4 + k]
      garment.weights[i * 4 + k] = model.skinWeights[v * 4 + k]
    }
  })
  for (let i = 0; i < 256 * 256; i++) garment.maps.color.data.set((i >> 8) % 10 < 4 ? [38, 62, 98, 255] : [232, 228, 218, 255], i * 4)
  return garment
}

let taken: Promise<{ scan: Scan; picture: Blob; pose: Pose }> | undefined

async function take(notes: ScanNote[]): Promise<{ scan: Scan; picture: Blob; pose: Pose }> {
  const box = document.createElement('div')
  box.style.cssText = `position:fixed;left:-3000px;width:${WIDTH / 3}px;height:${HEIGHT / 3}px`
  const canvas = document.createElement('canvas')
  box.append(canvas)
  document.body.append(box)
  const [stage, model] = await Promise.all([Stage.create(canvas, { forceWebGL: true, manual: true }), BodyModel.load()])
  const view = new AvatarView(model, stage)
  const spec = newAvatar()
  Object.assign(spec.body.macros, { weight: 0.56, muscle: 0.58, frame: 0.6, height: 0.56 })
  Object.assign(spec.skin, { source: 'skin-6' })
  Object.assign(spec.scene, { light: 'window', backdrop: 'sand' })
  view.setShape(spec.body)
  view.setScan(null)
  view.setLook(spec)
  view.setScalp([0.03, 0.018, 0.012], 0.8)
  await view.ready
  const top = shirt(model, view.basePositions)
  view.setGarments(await fitOutfit([wear('straight-jeans'), wear(top.id)], { model, positions: view.basePositions }, { scans: { [top.id]: top } }).catch(() => []))
  stage.setScene(spec.scene)
  const pose = poseFor('pose-relaxed', view.rig) ?? poseFor('pose-contrapposto', view.rig)
  if (!pose) throw new Error('The made-up photo needs a pose.')
  view.apply({ pose, face: { mouthSmileLeft: 0.3, mouthSmileRight: 0.3 }, gaze: { yaw: 0, pitch: 0 }, planted: { l: true, r: true } })
  stage.show('full', view, false)
  const { camera } = stage
  // not quite straight on, so that comparing shows whether the camera is used
  camera.position.x += 0.45
  camera.lookAt(0, camera.position.y - 0.12, 0)
  camera.updateMatrixWorld()
  const picture = await stage.still({ width: WIDTH, height: HEIGHT })
  const turn = camera.getWorldQuaternion(new Quaternion())
  const light = new Float32Array(27)
  ;[[1.9, 1.95, 2.05], [0.35, 0.38, 0.45], [0.55, 0.52, 0.5], [0.75, 0.7, 0.62]].forEach((rgb, i) => light.set(rgb, i * 3))
  const scan: Scan = {
    id: `made-up-${Date.now().toString(36)}`, photo: await pixels(picture), shape: spec.body, residual: new Float32Array(0), pose, expression: { mouthSmileLeft: 0.3, mouthSmileRight: 0.3 }, gaze: { yaw: 0, pitch: 0 },
    camera: { width: WIDTH, height: HEIGHT, focal: HEIGHT / 2 / Math.tan((camera.fov * Math.PI) / 360), cx: WIDTH / 2, cy: HEIGHT / 2, position: [camera.position.x, camera.position.y, camera.position.z], rotation: [turn.x, turn.y, turn.z, turn.w] },
    light, body: { color: await pixels(await (await fetch(assetUrl('assets/skins/skin-6.webp'))).blob(), 1024, 1024), normal: null, extra: null },
    eyes: { iris: [0.09, 0.05, 0.03], rim: [0.03, 0.02, 0.012], white: [0.6, 0.56, 0.52] }, tones: { skin: [0.5, 0.3, 0.2], lips: [0.4, 0.15, 0.13], hair: [0.03, 0.02, 0.01], brows: [0.03, 0.02, 0.01] },
    garments: [top], hair: null, beard: null, notes,
  }
  view.dispose()
  stage.dispose()
  box.remove()
  return { scan, picture, pose }
}

/** Marks as the reading would find them, drawn by hand on a standing figure. */
const tape = (id: ScanMarks['tapes'][number]['id'], points: number[]): ScanMarks['tapes'][number] => ({ id, points: new Float32Array(points), metres: null })
const LENGTHS = { height: 1.74, shoulders: 0.42, arm: 0.58, leg: 0.81 }

export function fakeScan(q: URLSearchParams): typeof scanPhoto {
  return async (file, _answers, { choose, onProgress, signal }: ScanOptions = {}) => {
    const outcome = q.get('scan') ?? 'ok'
    const pace = Number(q.get('pace') ?? 1)
    if (outcome === 'unreadable') throw new ScanError('unreadable', MESSAGES.unreadable!)
    // drawing the made-up photo takes a while, and a scan that fails does not need it
    const failing: Partial<Record<ScanFailure, (typeof SCAN_STEPS)[number]>> = { download: 'download', nobody: 'look', 'too-small': 'look', memory: 'shape', broken: 'shape' }
    const fails = failing[outcome as ScanFailure]
    const { scan, picture } = fails ? { scan: null, picture: file } : await (taken ??= take((q.get('notes') ?? '').split(',').filter(Boolean) as ScanNote[]))
    signal?.throwIfAborted()
    let marks: ScanMarks = { photo: await createImageBitmap(picture), outline: null, face: null, hands: [], tapes: [] }
    for (const [i, step] of SCAN_STEPS.entries()) {
      if (step === 'measure') marks = { ...marks, outline: new Float32Array(Array.from({ length: 48 }, (_, k) => [0.5 + 0.16 * Math.sin((k / 48) * 2 * Math.PI), 0.5 - 0.43 * Math.cos((k / 48) * 2 * Math.PI)]).flat()), tapes: [tape('height', [0.74, 0.07, 0.74, 0.93]), tape('shoulders', [0.39, 0.23, 0.5, 0.215, 0.61, 0.23]), tape('leg', [0.45, 0.53, 0.44, 0.72, 0.44, 0.9])] }
      if (step === 'shape') marks = { ...marks, face: new Float32Array(Array.from({ length: 468 }, (_, k) => [0.5 + 0.035 * Math.sqrt(k / 468) * Math.cos(k * 2.4), 0.12 + 0.036 * Math.sqrt(k / 468) * Math.sin(k * 2.4)]).flat()) }
      if (step === 'clothes') marks = { ...marks, tapes: marks.tapes.map((t) => ({ ...t, metres: LENGTHS[t.id] })) }
      for (let part = 0; part < 4; part++) {
        onProgress?.({ step, done: (i + part / 4) / SCAN_STEPS.length, bytes: step === 'download' ? { loaded: 31e6 * (part + 1), total: 124e6 } : null, marks })
        await wait(pace / 4, signal)
      }
      if (fails === step) throw new ScanError(outcome as ScanFailure, MESSAGES[outcome]!)
      if (step === 'look' && outcome === 'people' && choose && marks.photo) {
        const people: PersonBox[] = [{ x: 0.52 * WIDTH, y: 0.1 * HEIGHT, width: 0.4 * WIDTH, height: 0.82 * HEIGHT }, { x: 0.06 * WIDTH, y: 0.18 * HEIGHT, width: 0.36 * WIDTH, height: 0.74 * HEIGHT }]
        await choose(marks.photo, people)
      }
    }
    if (!scan) throw new ScanError('broken', MESSAGES.broken!)
    return { ...scan, id: `made-up-${Date.now().toString(36)}` }
  }
}
