/** Clothes modelled on the base mesh (the CC0 outfits of MakeHuman), bound to it vertex by vertex. */
import { VERTS } from '@/body/BodyModel'
import { RenderSurface } from '@/body/surface'
import type { SurfaceMaps } from '@/avatar/types'
import type { Rgba } from '@/core/image'
import { assetUrl, loadPack } from '@/core/load'
import type { Pack } from '@/core/pack'
import type { Sheet } from './cloth-mesh'

/** Header of a garment pack. */
export interface FittedData {
  parts: string[]
  /** Per axis: two base vertices and their distance in metres on the body the garment was made for. */
  scale: ([a: number, b: number, size: number] | null)[]
  color: boolean
  relief: boolean
}

/** Pictures of this wardrobe keep slopes in red and green and shadow in blue of one image. */
export interface ReliefMaps extends SurfaceMaps {
  packed: true
}

interface Fitted {
  data: FittedData
  ids: Uint16Array
  weights: Int16Array
  offsets: Int16Array
  surface: RenderSurface
  /** Part name per corner of the fine mesh. */
  regions: string[]
}

type Loader = (id: string) => Promise<Pack<FittedData>>
let load: Loader = (id) => loadPack<FittedData>(`assets/wardrobe/${id}.pack`)

/** Lets tests and tools read packs from disk. */
export function useLoader(loader: Loader): void {
  load = loader
  known.clear()
}

const known = new Map<string, Promise<Fitted>>()

async function open(id: string): Promise<Fitted> {
  const { data, arrays } = await load(id)
  const count = arrays.ids.length / 3
  const plain = { bones: new Uint16Array(count * 4), weights: new Float32Array(count * 4).fill(0.25) }
  const surface = new RenderSurface(arrays.quads, count, plain, { quads: arrays.uvQuads, uvs: Float32Array.from(arrays.uvs, (x) => x / 65535) })
  const regions = new Array<string>(surface.pointOf.length)
  // 24 corners of the fine mesh come from each quad, in order
  for (let i = 0; i < surface.tris.length; i++) regions[surface.tris[i]] = data.parts[arrays.part[Math.floor(i / 24)]]
  return { data, ids: arrays.ids as Uint16Array, weights: arrays.weights as Int16Array, offsets: arrays.offsets as Int16Array, surface, regions }
}

/** The garment on a body at rest, one subdivision finer than the original. */
export async function fittedSheet(id: string, base: Float32Array): Promise<Sheet> {
  let pending = known.get(id)
  if (!pending) {
    known.set(id, (pending = open(id)))
    pending.catch(() => known.delete(id))
  }
  const { data, ids, weights, offsets, surface, regions } = await pending
  if (base.length < VERTS * 3) throw new Error('The body mesh is incomplete')
  const scale = data.scale.map((s, c) => (s ? Math.abs(base[s[0] * 3 + c] - base[s[1] * 3 + c]) / s[2] : 1))
  const coarse = new Float32Array(ids.length)
  for (let i = 0; i < ids.length; i += 3)
    for (let c = 0; c < 3; c++) {
      let x = offsets[i + c] * 1e-5 * scale[c]
      for (let k = 0; k < 3; k++) x += (weights[i + k] / 8192) * base[ids[i + k] * 3 + c]
      coarse[i + c] = x
    }
  const positions = surface.spread(surface.points(coarse), 3)
  // quads with a doubled corner leave triangles without area
  const indices: number[] = []
  const at = (v: number) => surface.pointOf[v]
  for (let i = 0; i < surface.tris.length; i += 3) {
    const [a, b, c] = [surface.tris[i], surface.tris[i + 1], surface.tris[i + 2]]
    if (at(a) !== at(b) && at(b) !== at(c) && at(a) !== at(c)) indices.push(a, b, c)
  }
  return { positions, uvs: surface.uvs.slice(), indices: Uint32Array.from(indices), regions: regions.slice(), occlusion: new Float32Array(regions.length) }
}

const pictures = new Map<string, Promise<ReliefMaps | null>>()

async function picture(path: string): Promise<Rgba> {
  const response = await fetch(assetUrl(path))
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`)
  const bitmap = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('This browser cannot read pictures')
  context.drawImage(bitmap, 0, 0)
  const { width, height, data } = context.getImageData(0, 0, bitmap.width, bitmap.height)
  bitmap.close()
  return { width, height, data }
}

const white: Rgba = { width: 1, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255]) }

/** The pictures of a garment, loaded once. Null where there are none, or outside a browser. */
export function fittedMaps(id: string): Promise<ReliefMaps | null> {
  if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') return Promise.resolve(null)
  let maps = pictures.get(id)
  if (!maps) {
    const get = async (): Promise<ReliefMaps | null> => {
      const { data } = await load(id)
      if (!data.color && !data.relief) return null
      const [color, normal] = await Promise.all([data.color ? picture(`assets/wardrobe/${id}.color.webp`) : white, data.relief ? picture(`assets/wardrobe/${id}.relief.webp`) : null])
      return { color, normal, extra: null, packed: true }
    }
    pictures.set(id, (maps = get()))
    maps.catch(() => pictures.delete(id))
  }
  return maps
}
