/**
 * Developer page of the motion module: a plain shaded body that plays clips, poses and hand animations.
 *
 *   ?clip=walk&t=0.4            a clip or pose id at a time in seconds (default: its poster), &play=1 to run it
 *   &hands=Point,Two            Handcraft ids for the left and right hand, with &ht= for their time
 *   &shape=frame:0,weight:1     macro controls; &details=hip-width:1 for single controls
 *   &view=front|side|back|three|hand_l|hand_r|face  &w=700&h=900
 *   &drag=hand_l:0.3:1.5:0.3  handles of the pose dragged to points, several with commas
 *   &webgpu (instead of WebGL 2), &plain without shadow, grid and smoothing
 *   &look=x,y,z                 where the avatar looks
 *   &sheet=fade:idle>pose-lunge  a change from one clip or pose to another, &fade= seconds
 *   &sheet=walk,jog&frames=6    a contact sheet: one row per clip, or &sheet=hands:l for all hand clips
 */
import { BufferAttribute, BufferGeometry, Color, DirectionalLight, GridHelper, HemisphereLight, Mesh, MeshStandardNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, SRGBColorSpace, WebGPURenderer } from 'three/webgpu'
import { averageShape, BodyModel, SKIN_VERTS, type BodyShape } from '@/body/BodyModel'
import { BONE, makeRig, skinMatrices, solvePose, type Pose, type Rig, type Side } from '@/body/skeleton'
import { RenderSurface } from '@/body/surface'
import { skinPositions, vertexNormals } from '@/core/mesh'
import type { Vec3 } from '@/core/vec'
import { CLIPS, dragHandle, HAND_CLIPS, Performer, poseFor, POSES } from '@/motion'

const query = new URLSearchParams(location.search)
const num = (name: string, fallback: number) => Number(query.get(name) ?? fallback)
const label = document.getElementById('label') as HTMLDivElement

const pairs = (text: string | null) => (text ?? '').split(',').filter(Boolean).map((p) => p.split(':') as [string, string])
function shapeFrom(text: string | null, details: string | null): BodyShape {
  const shape = averageShape()
  for (const [k, v] of pairs(text)) if (k in shape.macros && k !== 'base') Object.assign(shape.macros, { [k]: Number(v) })
  for (const [k, v] of pairs(details)) shape.details[k] = Number(v)
  return shape
}

class View {
  readonly mesh: Mesh
  rig!: Rig
  private rest!: Float32Array
  positions!: Float32Array
  private readonly surface: RenderSurface
  private readonly geometry = new BufferGeometry()

  constructor(readonly model: BodyModel, shape: BodyShape) {
    this.surface = new RenderSurface(model.quads, SKIN_VERTS, { bones: model.skinBones, weights: model.skinWeights })
    const n = this.surface.pointCount
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3))
    this.geometry.setAttribute('normal', new BufferAttribute(new Float32Array(n * 3), 3))
    const colors = new Float32Array(n * 3).fill(1)
    this.geometry.setAttribute('color', new BufferAttribute(colors, 3))
    this.geometry.setIndex(new BufferAttribute(this.surface.pointTris, 1))
    this.mesh = new Mesh(this.geometry, new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.62 }))
    this.mesh.frustumCulled = false
    this.setShape(shape)
    this.paint(colors)
  }

  setShape(shape: BodyShape): void {
    this.positions = this.model.shape(shape)
    this.rig = makeRig(this.model.joints(this.positions))
    this.rest = this.surface.points(this.positions)
  }

  /** Skin with a plain tank and shorts, by height and distance from the middle at rest. */
  private paint(colors: Float32Array): void {
    const skin = new Color('#c99a7c')
    const cloth = new Color('#51606f')
    const { joints } = this.rig
    const top = joints.neck_01[1] - 0.035
    const bottom = (joints.thigh_l[1] + joints.calf_l[1]) / 2
    for (let i = 0; i < this.surface.pointCount; i++) {
      const x = Math.abs(this.rest[i * 3])
      const y = this.rest[i * 3 + 1]
      const { bones, weights } = this.surface.skin
      let arm = 0
      for (let k = 0; k < 4; k++) if ((bones[i * 4 + k] >= BONE.upperarm_l && bones[i * 4 + k] < BONE.thigh_l && bones[i * 4 + k] !== BONE.clavicle_r) || bones[i * 4 + k] >= 52) arm += weights[i * 4 + k]
      const c = y < top - Math.max(0, 0.07 - x) * 0.9 && y > bottom && arm < 0.45 ? cloth : skin
      colors.set([c.r, c.g, c.b], i * 3)
    }
  }

  apply(pose: Pose): void {
    const matrices = skinMatrices(this.rig, solvePose(this.rig, pose))
    const position = this.geometry.getAttribute('position') as BufferAttribute
    const normal = this.geometry.getAttribute('normal') as BufferAttribute
    skinPositions(this.rest, this.surface.skin.bones, this.surface.skin.weights, matrices, position.array as Float32Array)
    vertexNormals(position.array as Float32Array, this.surface.pointTris, normal.array as Float32Array)
    position.needsUpdate = true
    normal.needsUpdate = true
  }
}

const width = num('w', 700)
const height = num('h', 900)
const renderer = new WebGPURenderer({ antialias: !query.has('plain'), forceWebGL: !query.has('webgpu') })
renderer.outputColorSpace = SRGBColorSpace
renderer.setSize(width, height)
document.body.append(renderer.domElement)
const scene = new Scene()
scene.background = new Color('#d9dde1')
scene.add(new HemisphereLight('#ffffff', '#8f8a84', 1.6))
const sun = new DirectionalLight('#fff4e6', 2.6)
sun.position.set(1.6, 3, 2.4)
sun.castShadow = !query.has('plain')
sun.shadow.mapSize.set(1024, 1024)
Object.assign(sun.shadow.camera, { left: -1.6, right: 1.6, top: 2.2, bottom: -1.2 })
sun.shadow.normalBias = 0.02
renderer.shadowMap.enabled = true
scene.add(sun)
const floor = new Mesh(new PlaneGeometry(12, 12), new MeshStandardNodeMaterial({ color: '#c3c8cd', roughness: 1 }))
floor.rotation.x = -Math.PI / 2
floor.receiveShadow = true
scene.add(floor)
if (!query.has('plain')) scene.add(new GridHelper(6, 24, '#9aa3ab', '#b2b9c0'))
const camera = new PerspectiveCamera(28, width / height, 0.05, 40)

const views: Record<string, (view: View, pose: Pose) => [Vec3, Vec3]> = {
  front: () => [[0, 1.05, 4.6], [0, 0.88, 0]],
  side: () => [[4.6, 1.05, 0], [0, 0.88, 0]],
  back: () => [[0, 1.05, -4.6], [0, 0.88, 0]],
  three: () => [[2.4, 1.3, 3.9], [0, 0.86, 0]],
  left: () => [[-2.4, 1.3, 3.9], [0, 0.86, 0]],
  feet: () => [[1.2, 0.5, 1.6], [0, 0.12, 0]],
  chest: () => [[0.5, 1.35, 1.9], [0, 1.2, 0]],
  face: (v, pose) => {
    const w = solvePose(v.rig, pose)
    const [x, y, z] = w.p[BONE.head]
    return [[x + 0.1, y + 0.1, z + 1], [x, y + 0.06, z]]
  },
}
for (const side of ['l', 'r'] as Side[])
  for (const [name, from] of Object.entries({ palm: [0, 0, 1], out: [0, 0, -1], thumb: [side === 'l' ? -1 : 1, 0, 0.25], hand: [side === 'l' ? -0.6 : 0.6, 0.1, 0.8] } as Record<string, Vec3>))
    views[`${name}_${side}`] = (v, pose) => {
      const w = solvePose(v.rig, pose)
      const middle = w.p[BONE[`middle_01_${side}`]]
      const q = w.q[BONE[`hand_${side}`]]
      const dir = rotateBy(q, from)
      const d = v.rig.leg * num('close', 0.72)
      camera.up.set(...rotateBy(q, [0, 1, 0]))
      return [[middle[0] + dir[0] * d, middle[1] + dir[1] * d, middle[2] + dir[2] * d], middle]
    }
function rotateBy([x, y, z, w]: number[], v: Vec3): Vec3 {
  const tx = 2 * (y * v[2] - z * v[1])
  const ty = 2 * (z * v[0] - x * v[2])
  const tz = 2 * (x * v[1] - y * v[0])
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]
}

function aim(name: string, view: View, pose: Pose): void {
  camera.up.set(0, 1, 0)
  const [from, to] = views[name](view, pose)
  camera.position.set(...from)
  camera.lookAt(...to)
}

async function main(): Promise<void> {
  await renderer.init()
  const model = await BodyModel.load()
  const view = new View(model, shapeFrom(query.get('shape'), query.get('details')))
  view.mesh.castShadow = true
  scene.add(view.mesh)
  const performer = new Performer(view.rig, { model, positions: view.positions })
  if (query.has('look')) performer.lookAt((query.get('look') ?? '').split(',').map(Number) as Vec3)
  performer.setLife({ breathing: num('breathing', 0.6), blink: !query.has('still') })

  const show = async (id: string, t: number | null, hands: (string | null)[], ht: number | null) => {
    performer.playing = query.has('play')
    await performer.play(id, { fade: 0 })
    const info = CLIPS.find((c) => c.id === id)
    performer.seek(t ?? info?.poster ?? 0)
    for (const [i, side] of (['l', 'r'] as Side[]).entries()) {
      await performer.hand(side, hands[i] || null, 0)
      if (hands[i] && ht !== null) performer.seekHand(side, ht)
    }
    performer.finish()
    return performer.update(0)
  }

  /** Eight moments of a change, spread over a little more than the fade. */
  const fadeSheet = async ([from, to]: string[], canvas: HTMLCanvasElement, g: CanvasRenderingContext2D) => {
    const fade = num('fade', 0.6)
    canvas.width = 8 * width
    canvas.height = height
    await show(from, null, [], null)
    performer.playing = true
    await performer.play(to, { fade })
    for (let i = 0; i < 8; i++) {
      const { pose } = performer.update(0)
      view.apply(pose)
      aim(query.get('view') ?? 'three', view, pose)
      renderer.render(scene, camera)
      g.drawImage(renderer.domElement, i * width, 0)
      for (let k = 0; k < 10; k++) performer.update((fade * 1.15) / 70)
    }
    renderer.domElement.replaceWith(canvas)
    Object.assign(window, { ready: true })
  }

  const sheet = query.get('sheet')
  if (sheet) {
    const canvas = document.createElement('canvas')
    const g = canvas.getContext('2d') as CanvasRenderingContext2D
    const angles = (query.get('view') ?? 'three').split(',')
    const cells: { id: string; t: number | null; hands: (string | null)[]; ht: number | null; view: string; text: string }[] = []
    let columns = num('columns', 0)
    if (sheet.startsWith('hands')) {
      const side = sheet.endsWith('r') ? 1 : 0
      const only = query.get('only')?.split(',')
      for (const c of HAND_CLIPS) if (!only || only.includes(c.id)) for (const v of angles) cells.push({ id: 'pose-hands', t: null, hands: side ? [null, c.id] : [c.id, null], ht: query.has('ht') ? num('ht', 0) * c.duration : null, view: v, text: c.id })
      columns ||= 10
    } else {
      const ids = sheet === 'poses' ? POSES.map((p) => p.id) : (CLIPS.some((c) => c.group === sheet) ? CLIPS.filter((c) => c.group === sheet).map((c) => c.id) : sheet.split(','))
      const frames = num('frames', sheet === 'poses' ? 1 : 6)
      for (const id of ids) {
        const duration = CLIPS.find((c) => c.id === id)?.duration ?? 0
        for (const v of angles) for (let f = 0; f < frames; f++) cells.push({ id, t: frames > 1 ? (duration * f) / frames : null, hands: [], ht: null, view: v, text: f ? '' : id })
      }
      columns ||= frames > 1 ? frames * angles.length * Math.max(1, Math.floor(10 / (frames * angles.length))) : 9
    }
    if (sheet.startsWith('fade:')) {
      await fadeSheet(sheet.slice(5).split('>'), canvas, g)
      return
    }
    canvas.width = columns * width
    canvas.height = Math.ceil(cells.length / columns) * height
    g.font = '600 12px sans-serif'
    for (const [i, cell] of cells.entries()) {
      const { pose } = await show(cell.id, cell.t, cell.hands, cell.ht)
      view.apply(pose)
      aim(cell.view, view, pose)
      renderer.render(scene, camera)
      const x = (i % columns) * width
      const y = Math.floor(i / columns) * height
      g.drawImage(renderer.domElement, x, y)
      g.fillText(cell.text, x + 5, y + 14)
    }
    renderer.domElement.replaceWith(canvas)
  } else {
    const hands = (query.get('hands') ?? '').split(',')
    const id = query.get('clip') ?? 'pose-relaxed'
    await show(id, query.has('t') ? num('t', 0) : null, hands, query.has('ht') ? num('ht', 0) : null)
    if (query.has('drag')) {
      let pose = poseFor(id, view.rig)
      for (const [handle, ...at] of (query.get('drag') ?? '').split(',').map((d) => d.split(':'))) if (pose) pose = dragHandle(view.rig, pose, handle, at.map(Number) as Vec3)
      if (pose) performer.hold(pose, 0)
      performer.finish()
    }
    const draw = (dt: number) => {
      const { pose } = performer.update(dt)
      view.apply(pose)
      aim(query.get('view') ?? 'three', view, pose)
      renderer.render(scene, camera)
    }
    draw(0)
    label.textContent = id
    if (query.has('play')) {
      let last = performance.now()
      renderer.setAnimationLoop((now: number) => {
        draw((now - last) / 1000)
        last = now
      })
    }
  }
  Object.assign(window, { ready: true, performer })
}

main().catch((error: unknown) => {
  label.textContent = String(error)
  Object.assign(window, { ready: true, failed: String(error) })
})
