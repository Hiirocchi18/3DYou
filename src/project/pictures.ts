/**
 * Pictures inside a project. In the browser they are stored as WebP or PNG, elsewhere (tests, tools) as plain
 * pixels. Transparency is stored on its own, because a canvas forgets the colour of transparent pixels.
 */
import type { Rgba } from '@/core/image'
import type { Arrays, Packed } from './bytes'
import { fields, number } from './check'
import { damaged, ProjectError } from './errors'

export interface PictureInfo {
  width: number
  height: number
  codec: 'raw' | 'image'
  alpha: boolean
}

/** 'fine' keeps every value, for normals and data; 'photo' is as good as the eye can tell. */
export type PictureQuality = 'fine' | 'photo'

const LARGEST = 8192
/** All pictures of a project together, in pixels. A scan has about 30 million at most. */
export const MOST_PIXELS = 120e6

const canEncode = () => typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined'

const context = (width: number, height: number) => {
  const canvas = new OffscreenCanvas(width, height)
  const c = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' })
  if (!c) throw new ProjectError('blocked', 'There is not enough memory to save the pictures of this project. Close other tabs and try again.')
  return { canvas, c }
}

async function encode(opaque: Uint8ClampedArray<ArrayBuffer>, width: number, height: number, quality: PictureQuality): Promise<Uint8Array<ArrayBuffer>> {
  const { canvas, c } = context(width, height)
  c.putImageData(new ImageData(opaque, width, height), 0, 0)
  const bytes = async (options: ImageEncodeOptions) => new Uint8Array(await (await canvas.convertToBlob(options)).arrayBuffer())
  if (quality === 'photo') return bytes({ type: 'image/webp', quality: 0.93 })
  // full quality means lossless WebP in some browsers only; the file tells
  const webp = await bytes({ type: 'image/webp', quality: 1 })
  return isLossless(webp) ? webp : bytes({ type: 'image/png' })
}

const tag = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4))
const isWebp = (b: Uint8Array) => b.length > 30 && tag(b, 0) === 'RIFF' && tag(b, 8) === 'WEBP'
const isPng = (b: Uint8Array) => b.length > 24 && b[0] === 0x89 && tag(b, 1).startsWith('PNG') && tag(b, 12) === 'IHDR'

function isLossless(b: Uint8Array): boolean {
  if (isPng(b)) return true
  if (!isWebp(b)) return false
  // an extended file lists its parts one after the other
  for (let at = 12; at + 8 <= b.length; ) {
    if (tag(b, at) === 'VP8L') return true
    if (tag(b, at) === 'VP8 ') return false
    const size = b[at + 4] | (b[at + 5] << 8) | (b[at + 6] << 16) | (b[at + 7] << 24)
    if (size < 0) return false
    at += 8 + size + (size & 1)
  }
  return false
}

/** Width and height as the file states them, read before a decoder reserves memory for them. */
export function pictureSize(b: Uint8Array): [width: number, height: number] | null {
  const be = (at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0
  if (isPng(b)) return [be(16), be(20)]
  if (!isWebp(b)) return null
  const kind = tag(b, 12)
  if (kind === 'VP8X') return [1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16))]
  if (kind === 'VP8L') return [1 + (((b[22] & 63) << 8) | b[21]), 1 + (((b[24] & 15) << 10) | (b[23] << 2) | (b[22] >> 6))]
  if (kind === 'VP8 ') return [(b[26] | (b[27] << 8)) & 16383, (b[28] | (b[29] << 8)) & 16383]
  return null
}

/** Stores a picture in the arrays of a pack and returns what the header has to say about it. */
export async function putPicture(image: Rgba, key: string, quality: PictureQuality, arrays: Arrays, raw = !canEncode()): Promise<PictureInfo> {
  const { width, height, data } = image
  const n = width * height
  let alpha = false
  for (let i = 3; i < n * 4 && !alpha; i += 4) alpha = data[i] !== 255
  if (raw) {
    arrays[key] = new Uint8Array(data.buffer, data.byteOffset, n * 4)
    return { width, height, codec: 'raw', alpha: false }
  }
  const opaque = new Uint8ClampedArray(data)
  if (alpha) {
    const cover = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      cover[i] = opaque[i * 4 + 3]
      opaque[i * 4 + 3] = 255
    }
    arrays[`${key}.alpha`] = cover
  }
  arrays[key] = await encode(opaque, width, height, quality)
  return { width, height, codec: 'image', alpha }
}

/** Counts pixels over a whole file, so that many small pictures cannot add up to too much either. */
export class PixelBudget {
  private left = MOST_PIXELS
  take(width: number, height: number): void {
    this.left -= width * height
    if (this.left < 0) throw damaged('The pictures are too large')
  }
}

export async function getPicture(info: unknown, key: string, arrays: Packed, budget: PixelBudget): Promise<Rgba> {
  const from = fields(info)
  const width = number(from.width, 0, LARGEST, 0)
  const height = number(from.height, 0, LARGEST, 0)
  const bytes = arrays[key]
  if (width < 1 || height < 1 || width !== from.width || height !== from.height || !Number.isInteger(width * height) || !(bytes instanceof Uint8Array)) throw damaged(`The picture "${key}" is incomplete`)
  budget.take(width, height)
  const n = width * height
  if (from.codec === 'raw') {
    if (bytes.length !== n * 4) throw damaged(`The picture "${key}" has the wrong size`)
    return { width, height, data: new Uint8ClampedArray(bytes) }
  }
  const size = pictureSize(bytes)
  if (from.codec !== 'image' || size?.[0] !== width || size[1] !== height) throw damaged(`The picture "${key}" is not what the file says`)
  const type = isPng(bytes) ? 'image/png' : 'image/webp'
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).catch((error: unknown) => {
    throw damaged(`The picture "${key}" cannot be decoded`, error)
  })
  if (bitmap.width !== width || bitmap.height !== height) throw damaged(`The picture "${key}" has the wrong size`)
  const { c } = context(width, height)
  c.drawImage(bitmap, 0, 0)
  bitmap.close()
  const { data } = c.getImageData(0, 0, width, height)
  if (from.alpha === true) {
    const cover = arrays[`${key}.alpha`]
    if (!(cover instanceof Uint8Array) || cover.length !== n) throw damaged(`The outline of "${key}" is incomplete`)
    for (let i = 0; i < n; i++) data[i * 4 + 3] = cover[i]
  }
  return { width, height, data }
}
