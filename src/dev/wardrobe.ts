/**
 * Photographs clothes on a body. Parameters: wear=id,id&fabric=id&ease=&adjust=name:value,…&color=slot:hex,…
 * body=average|thin|heavy|muscular&pose=rest|stand|walk|raise|sit&turn=degrees&focus=full|top|legs|feet|head|neck|waist|item
 * &clay=1&w=&h=&webgpu=1&read=1&body3d=0. window.ready resolves when the picture is drawn.
 */
import { ACESFilmicToneMapping, Box3, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, HemisphereLight, Mesh, MeshPhysicalNodeMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, RenderTarget, Scene, SRGBColorSpace, Vector3, WebGPURenderer } from 'three/webgpu'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { FittedGarment, RigMesh, ScanGarment } from '@/avatar/types'
import { wear, type Hex, type OutfitItem } from '@/avatar/spec'
import { averageShape, BodyModel, VERTS, type BodyShape } from '@/body/BodyModel'
import { makeRig, skinMatrices } from '@/body/skeleton'
import { RenderSurface, refineSkin } from '@/body/surface'
import { applyStencil, skinPositions, vertexNormals } from '@/core/mesh'
import { ClothSim, fitGarment, fitOutfit } from '@/wardrobe'
import { garmentMaterial } from '@/wardrobe/material'
import { posture } from '@/wardrobe/postures'
import { photoSample } from '@/wardrobe/sample'

declare global {
  interface Window {
    ready: boolean | Promise<unknown>
    shoot: (query: string) => Promise<unknown>
  }
}

const shapes: Record<string, Partial<BodyShape['macros']>> = {
  average: {}, thin: { weight: 0.12, muscle: 0.35, frame: 0.2 }, heavy: { weight: 0.95, muscle: 0.4, frame: 0.3 }, muscular: { weight: 0.6, muscle: 0.95, frame: 1, height: 0.7 },
  f: { frame: 0 }, m: { frame: 1 }, fheavy: { frame: 0, weight: 0.95 }, fcurvy: { frame: 0, weight: 0.65, bust: 0.85 },
}

let stage: Promise<{ renderer: WebGPURenderer; scene: Scene; camera: PerspectiveCamera; model: BodyModel; surface: RenderSurface; shell: RenderSurface }> | undefined

async function setup(q: URLSearchParams) {
  const canvas = document.querySelector<HTMLCanvasElement>('#view')!
  const renderer = new WebGPURenderer({ canvas, antialias: true, forceWebGL: q.get('webgpu') !== '1', alpha: true })
  await renderer.init()
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.72
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  const scene = new Scene()
  const pmrem = new PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture
  scene.environmentIntensity = 0.55
  const key = new DirectionalLight('#fff4e8', 2.6)
  key.position.set(1.6, 3.2, 3)
  key.target.position.set(0, 1, 0)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  Object.assign(key.shadow.camera, { left: -1.1, right: 1.1, top: 1.3, bottom: -1.2, near: 0.5, far: 8 })
  key.shadow.bias = -0.0003
  key.shadow.normalBias = 0.004
  key.shadow.radius = 4
  const rim = new DirectionalLight('#dbe8ff', 1.2)
  rim.position.set(-2.5, 2.2, -2.5)
  scene.add(key, key.target, rim, new HemisphereLight('#ffffff', '#8a8176', 0.35))
  const model = await BodyModel.load()
  const skin = { bones: model.skinBones, weights: model.skinWeights }
  return { renderer, scene, camera: new PerspectiveCamera(22, 1, 0.1, 30), model, surface: new RenderSurface(model.quads, VERTS, skin), shell: new RenderSurface(model.tights, VERTS, skin) }
}

function geometry(mesh: Pick<RigMesh, 'positions' | 'uvs' | 'normals'> & { indices: Uint32Array }): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(mesh.positions, 3))
  g.setAttribute('normal', new BufferAttribute(mesh.normals, 3))
  g.setAttribute('uv', new BufferAttribute(mesh.uvs, 2))
  g.setIndex(new BufferAttribute(mesh.indices, 1))
  return g
}

/** Items from "a,b@fabric,c", with ease, adjust and colour applied to the last one, or per item as "id;ease=1;length=-1;main=#ff0000". */
function outfit(q: URLSearchParams): OutfitItem[] {
  return (q.get('wear') ?? 'relaxed-tee').split(',').filter(Boolean).map((text) => {
    const [head, ...rest] = text.split(';')
    const [id, fabric = null] = head.split('@')
    const item = wear(id, { fabric })
    for (const pair of rest) {
      const [name, value] = pair.split('=')
      if (value.startsWith('~')) item.colors[name] = `#${value.slice(1)}` as Hex
      else if (name === 'ease') item.ease = Number(value)
      else item.adjust[name] = Number(value)
    }
    return item
  })
}

const blendMatrices = (a: Float32Array, b: Float32Array, t: number) => a.map((x, i) => x + (b[i] - x) * t)

async function draw(query: string) {
  const q = new URLSearchParams(query)
  const { renderer, scene, camera, model, surface, shell } = await (stage ??= setup(q))
  const [w, h] = [Number(q.get('w') ?? 700), Number(q.get('h') ?? 900)]
  renderer.setSize(w, h)
  for (const old of scene.children.filter((c) => c.userData.item)) {
    scene.remove(old)
    ;(old as Mesh).geometry.dispose()
    ;((old as Mesh).material as MeshPhysicalNodeMaterial).dispose()
  }
  const shape = { ...averageShape(), macros: { ...averageShape().macros, ...shapes[q.get('body') ?? 'average'] } }
  const base = model.shape(shape)
  const rig = makeRig(model.joints(base))
  const matrices = skinMatrices(rig, posture(q.get('pose') ?? 'rest', rig))
  const items = outfit(q)
  const scans: Record<string, ScanGarment> = {}
  if (items.some((item) => item.garment === 'photo-top')) scans['photo-top'] = photoSample(await fitGarment(wear('roll-neck'), { model, positions: base }), base)
  const started = performance.now()
  const garments: FittedGarment[] = await fitOutfit(items, { model, positions: base }, { scans })
  const fitted = Math.round(performance.now() - started)

  const add = (g: BufferGeometry, material: MeshPhysicalNodeMaterial) => {
    const mesh = new Mesh(g, material)
    mesh.castShadow = mesh.receiveShadow = true
    mesh.userData.item = true
    scene.add(mesh)
  }
  const clay = q.get('clay')
  const matte = (color: string) => {
    const m = new MeshPhysicalNodeMaterial()
    m.color = new Color(color)
    m.roughness = 0.62
    m.side = DoubleSide
    return m
  }
  const hides = new Uint8Array(VERTS)
  const covers = { top: false, bottom: false }
  for (const g of garments) {
    g.hides.forEach((v, i) => (hides[i] |= v))
    covers.top ||= g.covers.top
    covers.bottom ||= g.covers.bottom
  }
  if (q.get('body3d') !== '0') {
    const layer = model.baseLayer
    const quads = surface.quads.length / 16
    const tris: number[] = []
    for (let f = 0; f < quads; f++) {
      const part = layer.hidden[f]
      if ((part === 1 && !covers.top) || (part === 2 && !covers.bottom)) continue
      const corners = [0, 1, 2, 3].map((k) => model.quads[f * 4 + k])
      if (corners.every((v) => hides[v])) continue
      for (let i = f * 24; i < f * 24 + 24; i++) tris.push(surface.tris[i])
    }
    const points = skinPositions(surface.points(base), surface.skin.bones, surface.skin.weights, matrices)
    const indices = Uint32Array.from(tris)
    add(geometry({ positions: points, normals: vertexNormals(points, surface.pointTris), uvs: new Float32Array((points.length / 3) * 2), indices }), matte('#c58c6d'))
    // the base layer
    const n = layer.a.length
    const stencil = { start: Uint32Array.from({ length: n + 1 }, (_, i) => i * 2), index: new Uint32Array(n * 2), weight: new Float32Array(n * 2) }
    for (let i = 0; i < n; i++) {
      stencil.index.set([layer.a[i], layer.b[i]], i * 2)
      stencil.weight.set([1 - layer.t[i] / 255, layer.t[i] / 255], i * 2)
    }
    const skin = refineSkin(stencil, shell.skin.bones, shell.skin.weights)
    const cloth = skinPositions(applyStencil(stencil, shell.points(base), 3), skin.bones, skin.weights, matrices)
    const parts: number[] = []
    for (let t = 0; t < layer.part.length; t++) if (layer.part[t] ? !covers.top : !covers.bottom) parts.push(layer.tris[t * 3], layer.tris[t * 3 + 1], layer.tris[t * 3 + 2])
    add(geometry({ positions: cloth, normals: vertexNormals(cloth, layer.tris), uvs: new Float32Array(n * 2), indices: Uint32Array.from(parts) }), matte('#9aa0a6'))
  }
  let count = 0
  let simulated = 0
  const moving = new Map<object, Float32Array>()
  if (q.get('sim') !== '0')
    for (const g of garments) {
      const sim = new ClothSim(g, { model, positions: base })
      if (!sim.active) continue
      const began = performance.now()
      const frames = Number(q.get('frames') ?? 45)
      // from standing to the pose in a third of a second, then on
      const from = posture('rest', rig)
      const to = posture(q.get('pose') ?? 'rest', rig)
      for (let f = 0; f <= frames; f++) sim.step(1 / 60, blendMatrices(skinMatrices(rig, from), skinMatrices(rig, to), Math.min(1, f / 20)))
      simulated += (performance.now() - began) / (frames + 1)
      for (const { part, positions } of sim.parts) moving.set(part, positions)
    }
  for (const g of garments)
    for (const part of g.parts) {
      const m = part.mesh
      const posed = skinPositions(moving.get(part) ?? m.positions, m.bones, m.weights, matrices)
      const turned = skinPositions(m.normals, m.bones, m.weights, matrices.map((v, i) => (i % 16 > 11 ? 0 : v)))
      count += m.indices.length / 3
      add(geometry({ positions: posed, normals: turned, uvs: m.uvs, indices: m.indices }), clay === '1' ? matte(['#8fa9c4', '#c4a98f', '#9fc48f', '#c48fb3'][garments.indexOf(g) % 4]) : garmentMaterial(part))
    }
  if (q.get('floor') !== '0' && q.get('focus') !== 'item') {
    const floor = matte('#c3c9cf')
    const plane = new PlaneGeometry(8, 8).rotateX(-Math.PI / 2).translate(0, -0.03, 0)
    add(plane, floor)
  }

  const tall = model.height(base)
  const views: Record<string, [number, number]> = { full: [0.5, 1.12], top: [0.74, 0.5], legs: [0.27, 0.6], feet: [0.05, 0.24], head: [0.92, 0.3], neck: [0.83, 0.26], waist: [0.58, 0.34], raised: [0.6, 1.5] }
  const [at, span] = views[q.get('focus') ?? 'full'] ?? views.full
  const turn = (Number(q.get('turn') ?? 0) * Math.PI) / 180
  camera.aspect = w / h
  const away = (tall * span) / 2 / Math.tan((camera.fov * Math.PI) / 360)
  const lift = Number(q.get('lift') ?? 0.06)
  camera.position.set(Math.sin(turn) * away, tall * at + away * lift, Math.cos(turn) * away)
  camera.lookAt(0, tall * at, 0)
  camera.updateProjectionMatrix()
  if (q.get('focus') === 'item') frame(camera, scene.children.filter((c): c is Mesh => c instanceof Mesh && c.userData.item === true), Number(q.get('margin') ?? 0.06))
  if (q.get('read') === '1') await copyPixels(renderer, scene, camera, w, h)
  else {
    renderer.render(scene, camera)
    renderer.render(scene, camera)
  }
  return { fitted, triangles: count, simulated: Number(simulated.toFixed(2)) }
}

/** Software WebGPU stops working in headless browsers once it draws to a canvas, so the picture is read back onto a plain one. */
async function copyPixels(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera, w: number, h: number) {
  const target = new RenderTarget(w, h, { samples: 4 })
  target.texture.colorSpace = SRGBColorSpace
  renderer.setRenderTarget(target)
  renderer.render(scene, camera)
  renderer.render(scene, camera)
  const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, w, h)
  renderer.setRenderTarget(null)
  target.dispose()
  const plain = document.querySelector<HTMLCanvasElement>('#copy') ?? document.body.appendChild(Object.assign(document.createElement('canvas'), { id: 'copy' }))
  Object.assign(plain, { width: w, height: h })
  const row = pixels.length / h
  const tight = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w * 4; x++) tight[y * w * 4 + x] = Number(pixels[y * row + x])
  plain.getContext('2d')?.putImageData(new ImageData(tight, w, h), 0, 0)
}

/** Points the camera so that the meshes fill the picture. */
function frame(camera: PerspectiveCamera, meshes: Mesh[], margin: number) {
  const box = new Box3()
  for (const mesh of meshes) box.expandByObject(mesh)
  const middle = box.getCenter(new Vector3())
  const view = camera.getWorldDirection(new Vector3())
  const point = new Vector3()
  const half = Math.tan((camera.fov * Math.PI) / 360) * (1 - margin)
  // twice, because the centre of the box is not the centre of the picture
  for (let round = 0; round < 2; round++) {
    camera.position.set(0, 0, 0)
    camera.updateMatrixWorld()
    const [lo, hi] = [new Vector3(Infinity, Infinity, 0), new Vector3(-Infinity, -Infinity, 0)]
    let away = 0
    const start = point.copy(middle).applyMatrix4(camera.matrixWorldInverse).clone()
    for (const mesh of meshes) {
      const p = mesh.geometry.getAttribute('position')
      for (let i = 0; i < p.count; i++) {
        point.fromBufferAttribute(p, i).applyMatrix4(camera.matrixWorldInverse).sub(start)
        lo.min(point)
        hi.max(point)
        away = Math.max(away, point.z + Math.max(Math.abs(point.x) / camera.aspect, Math.abs(point.y)) / half)
      }
    }
    const shift = lo.add(hi).multiplyScalar(0.5).setZ(0).applyQuaternion(camera.quaternion)
    if (round === 0) middle.add(shift)
    else camera.position.copy(middle).addScaledVector(view, -away)
  }
  camera.updateMatrixWorld()
}

window.shoot = draw
window.ready = draw(location.search)
