import { DataTexture, ImageBitmapLoader, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat, SRGBColorSpace, Texture, UnsignedByteType } from 'three/webgpu'
import type { Rgba } from '@/core/image'
import { assetUrl } from '@/core/load'
import { MASK_PLANES, MASK_SIZE } from './headPack'

/**
 * Texture coordinates have v pointing up, while pictures start at the top. Every map in this module is
 * therefore stored upside down in memory, once, and never flipped by the GPU upload.
 */
export function mapTexture(width: number, height: number, data: Uint8Array | Uint8ClampedArray, color: boolean, topDown = true): DataTexture {
  const bytes = new Uint8Array(data.length)
  if (topDown) for (let y = 0; y < height; y++) bytes.set(data.subarray(y * width * 4, (y + 1) * width * 4), (height - 1 - y) * width * 4)
  else bytes.set(data)
  const texture = new DataTexture(bytes, width, height, RGBAFormat, UnsignedByteType)
  texture.colorSpace = color ? SRGBColorSpace : NoColorSpace
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

export const rgbaTexture = (image: Rgba, color: boolean) => mapTexture(image.width, image.height, image.data, color)

/** One texel, used wherever a map is missing so that swapping maps never rebuilds a shader. */
export const plainTexture = (r: number, g: number, b: number, color = false) => mapTexture(1, 1, new Uint8Array([r, g, b, 255]), color)

/** Decodes off the main thread. */
export function loadTexture(path: string, color: boolean): Promise<Texture> {
  const loader = new ImageBitmapLoader()
  loader.setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  return loader.loadAsync(assetUrl(path)).then((bitmap) => {
    const texture = new Texture(bitmap)
    texture.flipY = false
    texture.colorSpace = color ? SRGBColorSpace : NoColorSpace
    texture.minFilter = LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.anisotropy = 4
    texture.needsUpdate = true
    return texture
  })
}

export const tile = (texture: Texture): Texture => {
  texture.wrapS = texture.wrapT = RepeatWrapping
  return texture
}

/** Three four-channel textures from the sheet of twelve grey masks, in the order of MASK_PLANES. */
export async function loadMasks(): Promise<[DataTexture, DataTexture, DataTexture]> {
  const response = await fetch(assetUrl('assets/head/masks.webp'))
  if (!response.ok) throw new Error('The skin masks could not be loaded. Check the connection and reload the page.')
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' })
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('This browser cannot read pictures, so the avatar cannot be shown.')
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  const N = MASK_SIZE
  const make = (row: number) => {
    const out = new Uint8Array(N * N * 4)
    for (let p = 0; p < 4 && row * 4 + p < MASK_PLANES.length; p++) {
      const { data } = context.getImageData(p * N, row * N, N, N)
      for (let i = 0, n = N * N; i < n; i++) out[i * 4 + p] = data[i * 4]
    }
    return mapTexture(N, N, out, false)
  }
  return [make(0), make(1), make(2)]
}

/** Small repeatable generator, so that every visit draws the same iris. */
export function random(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/**
 * Iris and sclera detail, drawn once. Iris in polar form (u around, v from pupil to rim): red holds the
 * fibres, green the ring around the pupil and dark crypts, blue relief. Alpha is the net of vessels on the
 * white of the eye, in a square around the front of the eyeball.
 */
export function eyeTexture(size = 512): DataTexture {
  const next = random(5)
  const fibre = new Float32Array(size * size)
  const crypt = new Float32Array(size * size)
  // several generations of radial fibres that wander a little and split up towards the rim
  for (let i = 0; i < 1500; i++) {
    let x = next() * size
    const from = next() < 0.7 ? next() * 0.3 : next() * 0.7
    const to = Math.min(1, from + 0.25 + next() * 0.6)
    const light = (next() < 0.72 ? 1 : -0.8) * (0.25 + next() * 0.5)
    const width = 0.6 + next() * 1.6
    const drift = (next() - 0.5) * 0.12
    let wave = next() * 6
    for (let y = Math.floor(from * size); y < to * size; y++) {
      wave += 0.05
      x += drift + Math.sin(wave) * 0.12
      const along = (y / size - from) / (to - from)
      const strength = light * Math.sin(Math.PI * Math.min(1, along * 1.05)) ** 0.6
      for (let o = -3; o <= 3; o++) {
        const c = ((Math.floor(x) + o) % size + size) % size
        const d = (Math.floor(x) + o + 0.5 - x) / width
        fibre[y * size + c] += strength * Math.exp(-d * d)
      }
    }
  }
  for (let i = 0; i < 34; i++) {
    const cx = next() * size
    const cy = (0.24 + next() * 0.4) * size
    const rx = (0.006 + next() * 0.014) * size
    const ry = rx * (1.5 + next() * 2)
    const deep = 0.3 + next() * 0.5
    for (let y = Math.max(0, Math.floor(cy - ry * 2)); y < Math.min(size, cy + ry * 2); y++)
      for (let o = -Math.ceil(rx * 2); o <= rx * 2; o++) {
        const c = ((Math.floor(cx) + o) % size + size) % size
        crypt[y * size + c] = Math.max(crypt[y * size + c], deep * Math.exp(-(((o / rx) ** 2 + ((y - cy) / ry) ** 2) ** 2)))
      }
  }
  const veins = new Float32Array(size * size)
  const vein = (x: number, y: number, angle: number, width: number, length: number, strength: number) => {
    for (let s = 0; s < length; s++) {
      angle += (next() - 0.5) * 0.42
      x += Math.cos(angle)
      y += Math.sin(angle)
      const fade = strength * (1 - s / length) ** 0.7
      for (let oy = -2; oy <= 2; oy++)
        for (let ox = -2; ox <= 2; ox++) {
          const px = Math.floor(x) + ox
          const py = Math.floor(y) + oy
          if (px < 0 || py < 0 || px >= size || py >= size) continue
          const d = Math.hypot(px + 0.5 - x, py + 0.5 - y) / width
          veins[py * size + px] = Math.max(veins[py * size + px], fade * Math.exp(-d * d))
        }
      if (width > 0.6 && next() < 0.03) vein(x, y, angle + (next() < 0.5 ? 1 : -1) * (0.4 + next() * 0.5), width * 0.7, (length - s) * 0.7, fade * 0.8)
    }
  }
  for (let i = 0; i < 46; i++) {
    // vessels come in from both corners and stop before the iris
    const side = i % 2 ? 0 : Math.PI
    const a = side + (next() - 0.5) * 2.1
    vein(size / 2 + Math.cos(a) * size * 0.49, size / 2 + Math.sin(a) * size * 0.49, a + Math.PI + (next() - 0.5) * 0.9, 0.55 + next() * 0.7, size * (0.1 + next() * 0.2), 0.35 + next() * 0.5)
  }
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const f = 0.5 + 0.5 * Math.tanh(fibre[i] * 0.55)
      const ring = Math.exp(-(((y / size - 0.25 - 0.03 * Math.sin((x / size) * Math.PI * 14)) / 0.09) ** 2))
      data[i * 4] = f * 255
      data[i * 4 + 1] = Math.max(0, 0.5 + ring * 0.4 - crypt[i] * 0.5) * 255
      data[i * 4 + 2] = Math.min(1, Math.max(0, f * 0.7 + ring * 0.25 - crypt[i] * 0.3)) * 255
      data[i * 4 + 3] = Math.min(1, veins[i]) * 255
    }
  const texture = mapTexture(size, size, data, false, false)
  texture.wrapS = RepeatWrapping
  return texture
}
