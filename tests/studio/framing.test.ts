import { describe, expect, it } from 'vitest'
import { Quaternion, Vector3 } from 'three/webgpu'
import { farEnough, fitPerson, photographerView, portraitView, shownPart } from '@/studio/framing'

const figure = { floor: 0, top: 1.7, halfWidth: 0.4, centre: { x: 0.05, z: 0 } }
const photo = { width: 1000, height: 1500, focal: 1600, cx: 500, cy: 750, position: [0.6, 1.5, 3.2] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number] }

describe('the view of the photographer', () => {
  it('stays where the photo was taken and looks at the figure', () => {
    const view = photographerView(photo, figure)
    expect(view.position).toEqual(photo.position)
    const forward = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...view.rotation))
    const towards = new Vector3(0.05, 0.833, 0).sub(new Vector3(...photo.position)).normalize()
    expect(forward.distanceTo(towards)).toBeLessThan(1e-6)
  })
  it('shows the whole figure', () => {
    const view = photographerView(photo, figure)
    const back = new Quaternion(...view.rotation).invert()
    for (const y of [0, 1.7]) {
      const p = new Vector3(0.05, y, 0).sub(new Vector3(...view.position)).applyQuaternion(back)
      expect(Math.abs(p.y / p.z) / (view.height / 2 / view.focal)).toBeLessThan(0.87)
    }
  })
  it('comes closer when the photo was taken with a long lens', () => {
    const view = photographerView({ ...photo, position: [0, 1, 20] }, figure)
    expect(new Vector3(...view.position).distanceTo(new Vector3(0.05, 0.833, 0))).toBeCloseTo(8.8, 3)
  })
})

describe('comparing', () => {
  it('puts the person between the bars, with one scale for photo and avatar', () => {
    const canvas = { width: 390, height: 422 }
    const straight = { ...photo, position: [0.05, 0.85, 4] as [number, number, number] }
    const unit = 0.25
    const { scale, x, y } = fitPerson(straight, figure, canvas, unit)
    const place = (height: number) => canvas.height / 2 + (photo.cy - (photo.focal * (height - 0.85)) / 4 - photo.cy) * unit * scale - y
    expect(place(1.7)).toBeCloseTo(66, 0)
    expect(place(0)).toBeCloseTo(422 - 112, 0)
    expect(x).toBeCloseTo(0, 5)
  })
})

describe('a portrait', () => {
  // a metre away, down to the chest
  const near = { ...photo, width: 1000, height: 1000, cy: 500, position: [0.05, 1.5, 1.1] as [number, number, number] }
  it('shows the figure as far down as the photo reaches', () => {
    const { whole, figure: part } = shownPart(near, figure)
    expect(whole).toBe(false)
    expect(part.floor).toBeGreaterThan(1.12)
    expect(part.floor).toBeLessThan(1.21)
    expect(shownPart({ ...photo, position: [0.05, 0.85, 4] }, figure)).toEqual({ whole: true, figure })
  })
  it('is no place to see the whole figure from', () => {
    expect(farEnough(near, figure)).toBe(false)
    expect(farEnough({ ...photo, position: [0.05, 0.85, 4] }, figure)).toBe(true)
    // down to the knees, but from far away
    expect(farEnough({ ...photo, height: 1100, position: [0.05, 1.2, 3] }, figure)).toBe(true)
  })
  it('is seen first between the hair and the lower edge of the photo', () => {
    const view = portraitView(near, { ...figure, chin: { x: 0.1, z: 0.05 } })
    const [low, high] = [1, -1].map((sign) => {
      const ray = new Vector3(0, (-sign * view.height) / 2, -1).applyQuaternion(new Quaternion(...view.rotation))
      const t = -(near.position[2] - 0.05) / ray.z
      return near.position[1] + ray.y * t
    })
    // some room above the hair, and the figure goes on below the picture
    expect(high).toBeGreaterThan(1.74)
    expect(high).toBeLessThan(1.85)
    expect(low).toBeGreaterThan(1)
    expect(low).toBeLessThan(shownPart(near, figure).figure.floor)
  })
  it('is compared where there is a photo', () => {
    const canvas = { width: 1000, height: 900 }
    const unit = 0.5
    const { scale, y } = fitPerson(near, figure, canvas, unit)
    const low = canvas.height / 2 + (near.height - near.cy) * unit * scale - y
    expect(Math.abs(low - (900 - 112))).toBeLessThan(6)
  })
})
