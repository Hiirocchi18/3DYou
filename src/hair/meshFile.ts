/** Reads a person's own hair model and puts it on the head. Everything stays on this device. */
import { Box3, Color, Mesh, Vector3, type BufferAttribute, type InterleavedBufferAttribute, type MeshStandardMaterial, type Object3D, type Texture } from 'three'
import type { HairPiece } from './fromMesh'
import { MARK, skullOf } from './scalp'

/** Names that artists give to hair, and to things that are not hair. */
const HAIR_NAME = /hair|wig|fringe|bangs|braid|lock|curl|ponytail|haar|cheveu|pelo|cabello|capelli/i
const OTHER_NAME = /body|skin|head|face|eye|lash|teeth|tooth|tongue|cloth|shirt|dress|shoe|plane|floor/i
/** Larger pictures only cost time: strands take their colour at a few points. */
const PICTURE = 1024
const MOST_FACES = 400000

export async function readHairModel(file: Blob, name: string, body: ArrayLike<number>): Promise<HairPiece[]> {
  const root = await parse(file, name)
  try {
    root.updateMatrixWorld(true)
    const all: Mesh[] = []
    root.traverse((o) => {
      if (o instanceof Mesh && o.geometry.getAttribute('position')?.count > 2) all.push(o)
    })
    const called = (m: Mesh) => `${m.name} ${m.parent?.name ?? ''} ${[m.material].flat().map((x) => x.name).join(' ')}`
    let meshes = all.filter((m) => HAIR_NAME.test(called(m)))
    if (!meshes.length) meshes = all.filter((m) => !OTHER_NAME.test(called(m)))
    if (!meshes.length) throw new Error('This file has no part that looks like hair. Name the hair mesh "hair" and try again.')
    const faces = meshes.reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3, 0)
    if (faces > MOST_FACES) throw new Error(`The hair has ${Math.round(faces / 1000)} thousand faces. Up to ${MOST_FACES / 1000} thousand can be turned into strands.`)
    const pieces = meshes.flatMap(piecesOf)
    place(pieces, body)
    return pieces
  } finally {
    root.traverse((o) => {
      if (!(o instanceof Mesh)) return
      o.geometry.dispose()
      for (const m of [o.material].flat() as MeshStandardMaterial[]) {
        const image = m.map?.image as { close?: () => void } | undefined
        image?.close?.()
        m.map?.dispose()
        m.dispose()
      }
    })
  }
}

async function parse(file: Blob, name: string): Promise<Object3D> {
  if (/\.obj$/i.test(name)) {
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js')
    return new OBJLoader().parse(await file.text())
  }
  if (!/\.glb$/i.test(name)) throw new Error('Choose a GLB or OBJ file.')
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three/addons/libs/meshopt_decoder.module.js')])
  const loader = new GLTFLoader()
  loader.setMeshoptDecoder(MeshoptDecoder)
  try {
    return (await loader.parseAsync(await file.arrayBuffer(), '')).scene
  } catch (error) {
    throw new Error(/draco|ktx2/i.test(String(error)) ? 'This GLB uses a compression that is not supported. Export it without Draco or KTX2.' : 'This GLB file cannot be read.', { cause: error })
  }
}

/** One piece per material, in world space. */
function piecesOf(mesh: Mesh): HairPiece[] {
  const { geometry } = mesh
  const from = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv') as BufferAttribute | InterleavedBufferAttribute | undefined
  const positions = new Float32Array(from.count * 3)
  const p = new Vector3()
  for (let i = 0; i < from.count; i++) mesh.localToWorld(p.fromBufferAttribute(from, i)).toArray(positions, i * 3)
  const index = geometry.index ? Uint32Array.from(geometry.index.array) : Uint32Array.from({ length: from.count }, (_, i) => i)
  const materials = [mesh.material].flat() as MeshStandardMaterial[]
  const groups = geometry.groups.length && materials.length > 1 ? geometry.groups : [{ start: 0, count: index.length, materialIndex: 0 }]
  return groups.map(({ start, count, materialIndex = 0 }) => {
    const material = materials[materialIndex] ?? materials[0]
    const picture = uv && material.map ? pixelsOf(material.map) : null
    const uvs = uv && picture ? new Float32Array(from.count * 2) : null
    if (uv && uvs)
      for (let i = 0; i < from.count; i++) {
        uvs[i * 2] = uv.getX(i)
        uvs[i * 2 + 1] = uv.getY(i)
      }
    const color = material.color instanceof Color ? material.color : new Color(0.1, 0.06, 0.04)
    // hair without a picture is often left white by the modelling program
    const plain = !picture && color.r > 0.75 && color.g > 0.75 && color.b > 0.75
    return { positions, indices: index.slice(start, Math.min(index.length, start + count)), uvs, picture, color: plain ? [0.06, 0.035, 0.02] : [color.r, color.g, color.b] }
  })
}

function pixelsOf(map: Texture): HairPiece['picture'] {
  const image = map.image as (CanvasImageSource & { width: number; height: number }) | null
  if (!image?.width) return null
  const scale = Math.min(1, PICTURE / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.width * scale))
  canvas.height = Math.max(1, Math.round(image.height * scale))
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  if (map.flipY) {
    context.translate(0, canvas.height)
    context.scale(1, -1)
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const { width, height, data } = context.getImageData(0, 0, canvas.width, canvas.height)
  return { width, height, data: new Uint8Array(data.buffer) }
}

/**
 * Finds the unit and the place. A model made on this avatar (or in its coordinates) keeps its place; any other is
 * scaled and moved until its upper part sits around the skull.
 */
export function place(pieces: HairPiece[], body: ArrayLike<number>): void {
  const box = new Box3()
  const p = new Vector3()
  // pieces of one mesh share their positions
  const shared = new Set(pieces.map((s) => s.positions))
  for (const s of shared) for (let i = 0; i < s.length; i += 3) box.expandByPoint(p.fromArray(s, i))
  if (box.isEmpty() || !Number.isFinite(box.min.y + box.max.y)) throw new Error('This model has no usable shape.')
  const { center, radii } = skullOf(body)
  const top = body[MARK.top * 3 + 1]
  const middle = (box.min.x + box.max.x) / 2
  for (const unit of [1, 0.01, 0.1, 0.001]) {
    const width = (box.max.x - box.min.x) * unit
    if (Math.abs(box.max.y * unit - top) < 0.09 && Math.abs(middle * unit) < 0.08 && width > radii[0] * 1.4 && width < 0.9) return move(shared, unit, [0, 0, 0])
  }
  // the part around the skull, from the top down to about the ears; its size follows from its own width
  const span = (low: number, axis: 'x' | 'z') => {
    const list: number[] = []
    for (const s of shared) for (let i = 0; i < s.length; i += 3) if (s[i + 1] > low) list.push(s[i + (axis === 'x' ? 0 : 2)])
    list.sort((a, b) => a - b)
    return [list[Math.floor(list.length * 0.02)] ?? 0, list[Math.floor(list.length * 0.98)] ?? 1]
  }
  let low = box.max.y - (box.max.x - box.min.x) * 0.6
  let [x0, x1] = span(low, 'x')
  low = box.max.y - (x1 - x0) * 0.7
  ;[x0, x1] = span(low, 'x')
  const [z0, z1] = span(low, 'z')
  if (!(x1 - x0 > 0) || !(z1 - z0 > 0)) throw new Error('This model has no usable shape.')
  // hair stands about 2 cm off the head
  const scale = ((radii[0] * 2 + 0.04) / (x1 - x0) + (radii[2] * 2 + 0.05) / (z1 - z0)) / 2
  move(shared, scale, [-((x0 + x1) / 2) * scale, top + 0.022 - box.max.y * scale, center[2] - ((z0 + z1) / 2) * scale])
}

function move(shared: Iterable<Float32Array>, scale: number, by: [number, number, number]): void {
  for (const s of shared) for (let i = 0; i < s.length; i++) s[i] = s[i] * scale + by[i % 3]
}
