import { describe, expect, it } from 'vitest'
import { focalOf } from '@/photo/exif'

type Tag = [id: number, value: number | [number, number]]

/** The first bytes of a JPEG file whose camera wrote these numbers. */
function file(tags: Tag[], little = true): ArrayBuffer {
  const at = 26
  const fractions = at + 2 + tags.length * 12 + 4
  const tiff = new DataView(new ArrayBuffer(fractions + tags.length * 8))
  const [u16, u32] = [(o: number, v: number) => tiff.setUint16(o, v, little), (o: number, v: number) => tiff.setUint32(o, v, little)]
  tiff.setUint16(0, little ? 0x4949 : 0x4d4d)
  u16(2, 42)
  u32(4, 8)
  // one entry in the first directory: where the second one is
  u16(8, 1)
  u16(10, 0x8769)
  u16(12, 4)
  u32(14, 1)
  u32(18, at)
  u16(at, tags.length)
  tags.forEach(([id, value], i) => {
    const entry = at + 2 + i * 12
    u16(entry, id)
    u32(entry + 4, 1)
    if (typeof value === 'number') {
      u16(entry + 2, value > 0xffff ? 4 : 3)
      if (value > 0xffff) u32(entry + 8, value)
      else u16(entry + 8, value)
    } else {
      u16(entry + 2, 5)
      u32(entry + 8, fractions + i * 8)
      u32(fractions + i * 8, value[0])
      u32(fractions + i * 8 + 4, value[1])
    }
  })
  const size = 2 + 6 + tiff.byteLength
  const out = new Uint8Array(4 + size)
  out.set([0xff, 0xd8, 0xff, 0xe1, size >> 8, size & 255, ...'Exif\0\0'].map((v) => (typeof v === 'number' ? v : v.charCodeAt(0))))
  out.set(new Uint8Array(tiff.buffer), 12)
  return out.buffer
}

describe('the lens that a photo names', () => {
  it('is read from the equivalent for the classic frame', () => {
    expect(focalOf(file([[0xa405, 26], [0xa002, 4032], [0xa003, 3024]]), 4032, 3024)).toBeCloseTo(26 / 34.6, 4)
    expect(focalOf(file([[0xa405, 85]], false), 4000, 6000)).toBeCloseTo(85 / 36, 4)
  })

  it('is worked out from the real focal length and the pixels of the sensor', () => {
    // a full frame camera: 5472 pixels on 36 mm
    const tags: Tag[] = [[0x920a, [85, 1]], [0xa20e, [5472000, 3600]], [0xa210, 3]]
    expect(focalOf(file(tags), 3648, 5472)).toBeCloseTo(85 / 36, 3)
    // smaller, but the file still tells how large it was
    expect(focalOf(file([...tags, [0xa002, 5472], [0xa003, 3648]]), 1000, 1500)).toBeCloseTo(85 / 36, 3)
    // pixels to an inch
    expect(focalOf(file([[0x920a, [50, 1]], [0xa20e, [5472 * 254, 360]], [0xa210, 2]]), 5472, 3648)).toBeCloseTo(50 / 36, 3)
  })

  it('stays unknown when numbers are missing or cannot be', () => {
    expect(focalOf(file([[0x920a, [85, 1]]]), 3648, 5472)).toBeNull()
    // made smaller without a word: this would be a sensor of 8 mm
    expect(focalOf(file([[0x920a, [85, 1]], [0xa20e, [5472000, 3600]], [0xa210, 3]]), 800, 1200)).toBeNull()
    expect(focalOf(file([[0xa405, 3]]), 4000, 3000)).toBeNull()
    expect(focalOf(new ArrayBuffer(40), 4000, 3000)).toBeNull()
  })

  it('belongs to the whole picture when that was cut', () => {
    expect(focalOf(file([[0xa405, 36], [0xa002, 6000], [0xa003, 4000]]), 3000, 3000)).toBeCloseTo(2, 4)
  })
})
