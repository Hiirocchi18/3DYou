import { describe, expect, it } from 'vitest'
import { Quaternion, Vector3 } from 'three/webgpu'
import { fitPerson, photographerView } from '@/studio/framing'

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
