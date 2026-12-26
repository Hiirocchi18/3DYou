import { describe, expect, it } from 'vitest'
import { plane, rgba } from '@/core/image'
import { coverOn, coversOf, reliefOver, visibleFace } from '@/photo/covers'
import type { FaceResult, View } from '@/photo/types'

const SIZE = 160
/** A face from the front: its eyes 40 pixels apart, the chin 70 below the bridge of the nose. */
const AT: Record<number, [number, number]> = {
  168: [80, 60], 5: [80, 88], 152: [80, 130], 13: [80, 108], 33: [54, 62], 133: [68, 62], 263: [106, 62], 362: [92, 62],
  230: [62, 69], 231: [58, 69], 450: [98, 69], 451: [102, 69], 50: [52, 88], 280: [108, 88], 205: [58, 98], 425: [102, 98], 151: [80, 40],
}
const face = (): FaceResult => {
  const points = new Float32Array(478 * 3)
  for (const [id, [x, y]] of Object.entries(AT)) points.set([x, y, 0], Number(id) * 3)
  return { points, expression: { jawOpen: 0.4, mouthSmileLeft: 0.5, eyeBlinkLeft: 0.3, browInnerUp: 0.2 } }
}
/** The head view, with things and clothes where the functions say so, and as bright as the third one says. */
function view(other: (x: number, y: number) => boolean, clothes: (x: number, y: number) => boolean = () => false, light: (x: number, y: number) => number = () => 200): View {
  const planes = ['background', 'hair', 'bodySkin', 'faceSkin', 'clothes', 'other'].map((name) => [name, plane(SIZE, SIZE)] as const)
  const classes = Object.fromEntries(planes) as unknown as View['classes']
  const image = rgba(SIZE, SIZE)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x
      const name = other(x, y) ? 'other' : clothes(x, y) ? 'clothes' : Math.hypot((x - 80) / 42, (y - 80) / 56) < 1 ? 'faceSkin' : 'background'
      classes[name].data[i] = 0.95
      image.data.set([light(x, y), light(x, y), light(x, y), 255], i * 4)
    }
  return { crop: { cx: SIZE / 2, cy: SIZE / 2, half: SIZE / 2 }, size: SIZE, image, matte: plane(SIZE, SIZE, 1), classes, normals: { width: SIZE, height: SIZE, data: new Float32Array(SIZE * SIZE * 3) } }
}
const lens = (x: number, y: number, r: number) => Math.min(Math.hypot(x - 61, y - 63), Math.hypot(x - 99, y - 63)) < r
const frame = (x: number, y: number) => (lens(x, y, 16) && !lens(x, y, 13)) || (Math.abs(y - 60) < 2 && Math.abs(x - 80) < 5)
const detail = { x: 0, y: 0, scale: 1 }

describe('what covers a face', () => {
  it('is nothing on a bare face, whatever lies below it', () => {
    const covers = coversOf(view(() => false, (_, y) => y > 134), face())
    expect(covers).toMatchObject({ glasses: null, mask: null, dark: false })
    expect(coverOn(covers, { head: view(() => false), detail })).toBeNull()
    expect(coversOf(view(frame), null).glasses).toBeNull()
  })

  it('can be glasses with clear lenses, through which the skin is seen', () => {
    const seen = view(frame)
    const covers = coversOf(seen, face())
    expect(covers.mask).toBeNull()
    expect(covers.dark).toBe(false)
    const at = coverOn(covers, { head: seen, detail })!
    expect(at(61, 48.5)).toBeGreaterThan(0.8)
    expect(at(61, 63)).toBeLessThan(0.1)
    expect(at(80, 40)).toBe(0)
  })

  it('can be glasses without rims, of which the network sees no more than a trace', () => {
    /** The head view with so faint traces of things where the function says so, and hardly anything elsewhere. */
    const traces = (where: (x: number, y: number) => boolean) => {
      const seen = view(() => false)
      seen.classes.other.data.forEach((_, i, all) => (all[i] = where(i % SIZE, Math.floor(i / SIZE)) ? 0.25 : 0.016))
      return seen
    }
    const fine = (x: number, y: number) => (lens(x, y, 16) && !lens(x, y, 14.5)) || (Math.abs(y - 60) < 1.5 && Math.abs(x - 80) < 5)
    const seen = traces(fine)
    const covers = coversOf(seen, face())
    expect(covers).toMatchObject({ mask: null, dark: false, fine: true })
    const at = coverOn(covers, { head: seen, detail })!
    expect(at(61, 48)).toBeGreaterThan(0.6)
    expect(at(61, 64)).toBeLessThan(0.1)
    // neither a line that does not cross the nose, nor something that lies over the whole face
    expect(coversOf(traces((x, y) => fine(x, y) && x > 82), face()).glasses).toBeNull()
    expect(coversOf(traces((_, y) => y > 40 && y < 100), face()).glasses).toBeNull()
    expect(coversOf(view(frame), face()).fine).toBe(false)
  })

  it('hides the relief of the skin under whole lenses, in every view of the photo', () => {
    const seen = view(frame)
    const covers = coversOf(seen, face())
    const near = reliefOver(covers, seen, face(), seen)!
    const at = (p: { data: Float32Array }, size: number, x: number, y: number) => p.data[Math.floor(y) * size + Math.floor(x)]
    // both lenses and the bridge, but neither cheeks nor forehead nor the tip of the nose
    for (const [x, y] of [[61, 63], [99, 63], [80, 60]]) expect(at(near, SIZE, x, y)).toBeGreaterThan(0.9)
    for (const [x, y] of [[80, 90], [50, 95], [80, 40]]) expect(at(near, SIZE, x, y)).toBe(0)
    // half the pixels, and twice as much around the head
    const far = reliefOver(covers, seen, face(), { size: SIZE / 2, crop: { cx: 100, cy: 80, half: SIZE } })!
    const place = (x: number, y: number) => at(far, SIZE / 2, (x - 100 + SIZE) / 4, (y - 80 + SIZE) / 4)
    expect(place(61, 63)).toBeGreaterThan(0.9)
    expect(place(80, 95)).toBeLessThan(0.1)
    expect(reliefOver(coversOf(view(() => false), face()), seen, face(), seen)).toBeNull()
  })

  it('can be dark glasses that hide the eyes', () => {
    const covers = coversOf(view((x, y) => lens(x, y, 16) || (Math.abs(y - 60) < 2 && Math.abs(x - 80) < 5), undefined, (x, y) => (lens(x, y, 16) ? 40 : 200)), face())
    expect(covers.dark).toBe(true)
    const { expression } = visibleFace(face(), covers)
    expect(expression.eyeBlinkLeft).toBeUndefined()
    expect(expression.mouthSmileLeft).toBe(0.5)
  })

  it('can be a mask of paper or cloth, and is no pair of glasses because of its upper corners', () => {
    const mask = (x: number, y: number) => y > 76 - Math.abs(x - 80) * 0.25 && y < 128 && Math.abs(x - 80) < 34
    for (const seen of [view(mask), view(() => false, mask)]) {
      const covers = coversOf(seen, face())
      expect(covers.glasses).toBeNull()
      expect(coverOn(covers, { head: seen, detail })!(80, 105)).toBeGreaterThan(0.9)
      expect(coverOn(covers, { head: seen, detail })!(80, 50)).toBe(0)
      const { expression } = visibleFace(face(), covers)
      expect(expression.jawOpen).toBeUndefined()
      expect(expression.eyeBlinkLeft).toBe(0.3)
    }
  })

  it('can be both at once', () => {
    const covers = coversOf(view((x, y) => frame(x, y) || (y > 84 && y < 128 && Math.abs(x - 80) < 34)), face())
    expect(covers.glasses).not.toBeNull()
    expect(covers.mask).not.toBeNull()
  })
})
