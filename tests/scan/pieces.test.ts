import { describe, expect, it } from 'vitest'
import { shade, turnLight } from '@/bake/light'
import { BONE, restPose, solvePose, toPose } from '@/body/skeleton'
import { qAxis, qInv, qMul, rotate, unit, type Vec3 } from '@/core/vec'
import { groundOf } from '@/fit/ground'
import { focalOf } from '@/photo/exif'
import { movedWorld, placeInWorld, turnOf } from '@/scan/frame'
import { contourOf } from '@/scan/marks'
import { body } from '../motion/setup'

/** A TIFF block with one directory that points to a second one, as cameras write it. */
function tiff(entries: [tag: number, value: number][], little = true): Uint8Array {
  const data = new DataView(new ArrayBuffer(8 + 18 + 2 + entries.length * 12 + 4))
  data.setUint16(0, little ? 0x4949 : 0x4d4d)
  data.setUint16(2, 42, little)
  data.setUint32(4, 8, little)
  const entry = (at: number, tag: number, type: number, value: number) => {
    data.setUint16(at, tag, little)
    data.setUint16(at + 2, type, little)
    data.setUint32(at + 4, 1, little)
    if (type === 3) data.setUint16(at + 8, value, little)
    else data.setUint32(at + 8, value, little)
  }
  data.setUint16(8, 1, little)
  entry(10, 0x8769, 4, 26)
  data.setUint16(26, entries.length, little)
  entries.forEach(([tag, value], i) => entry(28 + i * 12, tag, value > 65535 ? 4 : 3, value))
  return new Uint8Array(data.buffer)
}

const text = (s: string) => Array.from(s, (c) => c.charCodeAt(0))
const jpeg = (block: Uint8Array) => {
  const size = block.length + 8
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xe1, size >> 8, size & 255, ...text('Exif'), 0, 0, ...block, 0xff, 0xda, 0, 2, 0, 0, 0, 0, 0, 0]).buffer
}

describe('the lens of the camera', () => {
  it('is read from JPEG files in both byte orders', () => {
    for (const little of [true, false]) expect(focalOf(jpeg(tiff([[0xa405, 26]], little)), 3024, 4032)).toBeCloseTo(26 / 34.6, 5)
  })
  it('is read from PNG and WebP files', () => {
    const block = tiff([[0xa405, 50]])
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, block.length, ...text('eXIf'), ...block, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(focalOf(png.buffer, 3000, 2000)).toBeCloseTo(50 / 36, 5)
    const webp = Uint8Array.from([...text('RIFF'), 0, 0, 0, 0, ...text('WEBP'), ...text('EXIF'), block.length, 0, 0, 0, ...block, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(focalOf(webp.buffer, 3000, 2000)).toBeCloseTo(50 / 36, 5)
  })
  it('stays right when the picture was cut', () => {
    // half of a 4000 x 3000 picture: the lens looks twice as long
    expect(focalOf(jpeg(tiff([[0xa405, 26], [0xa002, 4000], [0xa003, 3000]])), 2000, 2000)).toBeCloseTo((2 * 26) / 34.6, 5)
  })
  it('is unknown when the file says nothing, or nonsense', () => {
    expect(focalOf(jpeg(tiff([[0xa002, 4000]])), 4000, 3000)).toBeNull()
    expect(focalOf(jpeg(tiff([[0xa405, 0]])), 4000, 3000)).toBeNull()
    expect(focalOf(new ArrayBuffer(4), 4000, 3000)).toBeNull()
    expect(focalOf(jpeg(tiff([[0xa405, 26]]).slice(0, 20)), 4000, 3000)).toBeNull()
  })
})

describe('contourOf', () => {
  it('walks once around the largest patch', () => {
    const [width, height] = [12, 10]
    const data = new Float32Array(width * height)
    for (let y = 2; y < 8; y++) for (let x = 3; x < 8; x++) data[y * width + x] = 1
    data[0] = 1
    const line = contourOf({ width, height, data })
    expect(line).toHaveLength(2 * (5 + 6))
    expect(Math.min(...line.map((p) => p[0]))).toBe(3)
    expect(Math.max(...line.map((p) => p[0]))).toBe(8)
    expect(Math.min(...line.map((p) => p[1]))).toBe(2)
    expect(Math.max(...line.map((p) => p[1]))).toBe(8)
  })
  it('ends for shapes that touch at corners only', () => {
    const data = Float32Array.from([1, 0, 1, 0, 1, 0, 1, 0, 1])
    expect(contourOf({ width: 3, height: 3, data }).length).toBeGreaterThan(3)
    expect(contourOf({ width: 3, height: 3, data: new Float32Array(9) })).toHaveLength(0)
  })
})

describe('turnLight', () => {
  it('gives the same brightness for a surface that turns with the light', () => {
    const light = Float32Array.from({ length: 27 }, (_, i) => Math.sin(i * 7.3) * (i < 3 ? 3 : 0.8))
    const turn = qMul(qAxis([0, 1, 0], 0.7), qAxis(unit([1, 0.3, 0]), -0.4))
    const turned = turnLight(light, turn)
    const [a, b] = [[0, 0, 0], [0, 0, 0]]
    for (let i = 0; i < 20; i++) {
      const n = unit([Math.sin(i * 1.3), Math.cos(i * 2.1), Math.sin(i * 0.7 + 1)])
      const m = rotate(turn, n)
      shade(light, ...n, a)
      shade(turned, ...m, b)
      for (let c = 0; c < 3; c++) expect(b[c]).toBeCloseTo(a[c], 4)
    }
  })
})

describe('placeInWorld', () => {
  it('stands a person up that a tilted camera saw from the side', () => {
    const { rig, positions: rest } = body()
    const own = solvePose(rig, restPose(rig))
    // a camera at chest height, two and a half metres away, turned by 0.5 and tilted down by 0.2
    const turn = qMul(qAxis([0, 1, 0], 0.5), qAxis([1, 0, 0], -0.2))
    const at: Vec3 = [1.2, 1.3, 2.4]
    const toCamera = (p: Vec3) => rotate(qInv(turn), [p[0] - at[0], p[1] - at[1], p[2] - at[2]])
    const seen = { q: own.q.map((q) => qMul(qInv(turn), q)), p: own.p.map(toCamera) }
    const points = new Float32Array(3 * 1000)
    for (let i = 0; i < 1000; i++) points.set(toCamera([rest[i * 39], rest[i * 39 + 1], rest[i * 39 + 2]]), i * 3)
    points.set(toCamera([0, 0, 0]), 0)
    const lean = rotate(qInv(turn), [0, 1, 0])
    const placement = placeInWorld(rig, seen, groundOf(lean), points)
    const pose = toPose(rig, movedWorld(seen, placement))
    // most of the tilt is known, a little of it is put down to the person
    const up = rotate(placement.turn, lean)
    expect(up[1]).toBeGreaterThan(0.998)
    const forward = rotate(turnOf(rig, solvePose(rig, pose), 'pelvis'), [0, 0, 1])
    expect(Math.abs(forward[0])).toBeLessThan(0.02)
    expect(forward[2]).toBeGreaterThan(0.99)
    expect(Math.hypot(pose.hip[0], pose.hip[2])).toBeLessThan(1e-6)
    expect(Math.abs(Math.hypot(...placement.shift) - Math.hypot(...at))).toBeLessThan(0.1)
    expect(solvePose(rig, pose).p[BONE.foot_l][1]).toBeGreaterThan(0)
  })
})
