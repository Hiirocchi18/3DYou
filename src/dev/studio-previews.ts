/**
 * Draws the small moving pictures of clips, poses and hand animations: six moments side by side on a clear ground.
 * tools/build-previews.ts opens this page and calls `strip(kind, id)`. By hand: ?show=clip:walk,pose:pose-lunge,hand:fist
 */
import { BufferAttribute, BufferGeometry, Color, DirectionalLight, HemisphereLight, Mesh, MeshStandardNodeMaterial, PerspectiveCamera, Scene, SRGBColorSpace, Vector3, WebGPURenderer } from 'three/webgpu'
import { averageShape, BodyModel, SKIN_VERTS } from '@/body/BodyModel'
import { BONE, BONES, makeRig, SKIN_BONE_COUNT, skinMatrices, solvePose } from '@/body/skeleton'
import { smoothstep } from '@/core/linalg'
import { skinPositions, triangulate, vertexNormals } from '@/core/mesh'
import { CLIPS, clipInfo, HAND_CLIPS, Performer, poseFor, POSES } from '@/motion'

type Kind = 'clip' | 'pose' | 'hand'
declare global {
  interface Window {
    strip: (kind: Kind, id: string) => Promise<string>
    list: { kind: Kind; id: string }[]
    previewsReady: boolean
  }
}

const FRAMES = 6
const SIZE = 112
/** Drawn larger and shrunk, which smooths the edges better than multisampling alone. */
const DRAW = SIZE * 2

const model = await BodyModel.load()
const rest = model.shape(averageShape())
const rig = makeRig(model.joints(rest))
const skin = rest.slice(0, SKIN_VERTS * 3)
const triangles = triangulate(model.quads)
const posed = new Float32Array(skin.length)
const matrices = new Float32Array(SKIN_BONE_COUNT * 16)

const isHand = Array.from({ length: SKIN_BONE_COUNT }, (_, b) => /^(hand|thumb|index|middle|ring|pinky)_?.*_r$/.test(BONES[b] ?? ''))
const isArm = Array.from({ length: SKIN_BONE_COUNT }, (_, b) => /^(clavicle|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/.test(BONES[b] ?? 'upperarm'))
const share = (v: number, bones: boolean[]) => [0, 1, 2, 3].reduce((sum, k) => sum + (bones[model.skinBones[v * 4 + k]] ? model.skinWeights[v * 4 + k] : 0), 0)

/** The figure wears the colours of the app: pale blue with an ink tank top and shorts. */
const colors = new Float32Array(skin.length)
{
  const [body, cloth] = [new Color('#8db4d6'), new Color('#2f4356')]
  const top = rig.joints.neck_01[1] - 0.035
  const bottom = (rig.joints.thigh_l[1] + rig.joints.calf_l[1]) / 2
  for (let v = 0; v < SKIN_VERTS; v++) {
    const [x, y] = [Math.abs(skin[v * 3]), skin[v * 3 + 1]]
    const neck = smoothstep(0, 0.02, top - Math.max(0, 0.07 - x) * 0.9 - y)
    const worn = neck * smoothstep(0, 0.02, y - bottom) * (1 - smoothstep(0.25, 0.65, share(v, isArm)))
    const c = new Color().lerpColors(body, cloth, worn)
    colors.set([c.r, c.g, c.b], v * 3)
  }
}

const geometry = new BufferGeometry()
geometry.setAttribute('position', new BufferAttribute(posed, 3))
geometry.setAttribute('normal', new BufferAttribute(new Float32Array(posed.length), 3))
geometry.setAttribute('color', new BufferAttribute(colors, 3))
const whole = new Uint32Array(triangles)
const wrist = rig.joints.hand_r
const nearHand = (v: number) => share(v, isHand) > 0.01 || (share(v, isArm) > 0.9 && skin[v * 3] < 0 && Math.hypot(skin[v * 3] - wrist[0], skin[v * 3 + 1] - wrist[1], skin[v * 3 + 2] - wrist[2]) < 0.075)
const hand = whole.filter((_, i) => [0, 1, 2].every((k) => nearHand(whole[i - (i % 3) + k])))
const indices = { whole: new BufferAttribute(whole, 1), hand: new BufferAttribute(hand, 1) }
const handVertices = [...new Set(hand)]
const allVertices = Array.from({ length: SKIN_VERTS / 3 }, (_, i) => i * 3)

const canvas = document.createElement('canvas')
canvas.width = canvas.height = DRAW
const renderer = new WebGPURenderer({ canvas, antialias: true, alpha: true, forceWebGL: true })
renderer.outputColorSpace = SRGBColorSpace
renderer.setPixelRatio(1)
renderer.setSize(DRAW, DRAW, false)
renderer.setClearColor(0, 0)
await renderer.init()
const scene = new Scene()
const mesh = new Mesh(geometry, new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.75 }))
mesh.frustumCulled = false
const key = new DirectionalLight('#fff4e4', 2.7)
scene.add(mesh, key, new HemisphereLight('#ffffff', '#7a8794', 1.9))
const camera = new PerspectiveCamera(18, 1, 0.05, 30)

/** Times of the six pictures. The first is the most telling one, because it is what stands still. */
function moments(from: number, length: number, first: number): number[] {
  return Array.from({ length: FRAMES }, (_, i) => from + ((((first - from) / length + i / FRAMES) % 1) + 1) % 1 * length)
}

/** Points the camera so that everything the six pictures show stays inside. */
function aim(points: Float32Array[], vertices: number[], direction: Vector3, up: Vector3, margin: number): void {
  const right = new Vector3().crossVectors(up, direction).normalize()
  const above = new Vector3().crossVectors(direction, right).normalize()
  const box = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity]
  const p = new Vector3()
  for (const set of points)
    for (const v of vertices) {
      p.fromArray(set, v * 3)
      ;[right, above, direction].forEach((axis, i) => {
        const at = p.dot(axis)
        box[i * 2] = Math.min(box[i * 2], at)
        box[i * 2 + 1] = Math.max(box[i * 2 + 1], at)
      })
    }
  const middle = new Vector3().addScaledVector(right, (box[0] + box[1]) / 2).addScaledVector(above, (box[2] + box[3]) / 2).addScaledVector(direction, (box[4] + box[5]) / 2)
  const reach = (Math.max(box[1] - box[0], box[3] - box[2]) / 2) * margin
  camera.up.copy(up)
  camera.position.copy(middle).addScaledVector(direction, reach / Math.tan((camera.fov * Math.PI) / 360) + (box[5] - box[4]) / 2)
  camera.lookAt(middle)
  camera.updateMatrixWorld()
  key.position.copy(middle).addScaledVector(right, -1.6).addScaledVector(above, 2.4).addScaledVector(direction, 2.2)
  key.target.position.copy(middle)
  key.target.updateMatrixWorld()
}

async function poses(kind: Kind, id: string): Promise<Float32Array[]> {
  const shapes: Float32Array[] = []
  const add = (pose: Parameters<typeof solvePose>[1]) => {
    skinMatrices(rig, solvePose(rig, pose), matrices)
    shapes.push(skinPositions(skin, model.skinBones, model.skinWeights, matrices).slice())
  }
  if (kind === 'pose') {
    const pose = poseFor(id, rig)
    if (!pose) throw new Error(`No pose "${id}"`)
    add(pose)
    return shapes
  }
  const performer = new Performer(rig)
  performer.setLife({ breathing: 0, blink: false })
  performer.lookAt(null)
  if (kind === 'clip') {
    await performer.play(id, { fade: 0 })
    performer.finish()
    const info = clipInfo(id)
    const { duration } = performer
    // what plays once shows its middle, without the walk back to standing
    const poster = info?.poster ?? duration * 0.3
    const times = info?.loop ? moments(0, duration, poster) : moments(duration * 0.05, duration * 0.88, Math.min(duration * 0.92, poster))
    for (const t of times) {
      performer.seek(t)
      add(performer.update(0).pose)
    }
    return shapes
  }
  const still = poseFor('pose-relaxed', rig)
  if (still) performer.hold(still, 0)
  await performer.hand('r', id, 0)
  performer.finish()
  // hand clips run by themselves, so they are walked through step by step
  const { duration, poster } = HAND_CLIPS.find((c) => c.id === id)!
  const times = moments(0, duration, poster)
  const order = times.map((_, i) => i).sort((a, b) => times[a] - times[b])
  let now = 0
  for (const i of order) {
    for (; now < times[i] - 1e-6; now += 1 / 30) performer.update(Math.min(1 / 30, times[i] - now))
    add(performer.update(0).pose)
  }
  return times.map((_, i) => shapes[order.indexOf(i)])
}

window.strip = async (kind, id) => {
  const shapes = await poses(kind, id)
  geometry.setIndex(kind === 'hand' ? indices.hand : indices.whole)
  if (kind === 'hand') {
    // fingers up, seen from the palm and a little from the thumb
    const at = (name: string) => new Vector3(...solved.p[BONE[name]])
    const solved = solvePose(rig, poseFor('pose-relaxed', rig)!)
    const up = at('hand_r').sub(at('lowerarm_r')).normalize()
    const across = at('index_01_r').sub(at('pinky_01_r')).normalize()
    const palm = new Vector3().crossVectors(across, up).normalize()
    aim(shapes, handVertices, palm.addScaledVector(across, 0.3).normalize(), up, 1.06)
  } else aim(shapes, allVertices, new Vector3(Math.sin(0.6), 0.1, Math.cos(0.6)).normalize(), new Vector3(0, 1, 0), 1.06)

  const sheet = document.createElement('canvas')
  sheet.width = SIZE * shapes.length
  sheet.height = SIZE
  const pen = sheet.getContext('2d')!
  pen.imageSmoothingQuality = 'high'
  for (const [i, shape] of shapes.entries()) {
    posed.set(shape)
    vertexNormals(posed, whole, geometry.attributes.normal.array as Float32Array)
    geometry.attributes.position.needsUpdate = true
    geometry.attributes.normal.needsUpdate = true
    renderer.render(scene, camera)
    pen.drawImage(canvas, i * SIZE, 0, SIZE, SIZE)
  }
  return sheet.toDataURL('image/webp', 0.62)
}

window.list = [...CLIPS.map((c) => ({ kind: 'clip' as const, id: c.id })), ...POSES.map((p) => ({ kind: 'pose' as const, id: p.id })), ...HAND_CLIPS.map((h) => ({ kind: 'hand' as const, id: h.id }))]

for (const [kind, id] of (new URLSearchParams(location.search).get('show') ?? '').split(',').filter(Boolean).map((s) => s.split(':'))) {
  const url = await window.strip(kind as Kind, id)
  const figure = document.createElement('figure')
  figure.append(Object.assign(new Image(), { src: url }), `${id} ${Math.round((url.length * 3) / 4 / 102.4) / 10} kB`)
  document.getElementById('out')!.append(figure)
}
window.previewsReady = true
