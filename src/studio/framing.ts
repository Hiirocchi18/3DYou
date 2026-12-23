/** Framing that belongs to the studio rather than to the camera of the stage. */
import type { Scan } from '@/avatar/types'
import { Matrix4, Quaternion, Vector3 } from 'three/webgpu'

/** Places on the figure that decide how it is framed, in world space. */
export interface Figure {
  floor: number
  top: number
  halfWidth: number
  centre: { x: number; z: number }
}

/** Share of the height that a whole figure fills, as in the other shots of the stage. */
const FILL = 0.862
/** The orbit controls of the stage allow no more, in metres. Beyond it perspective hardly changes. */
const FARTHEST = 8.8

/**
 * The camera of the photo, turned towards the middle of the figure and zoomed until the figure fills the picture.
 * Turning on the spot and zooming keep the perspective, so face and limbs overlap exactly as in the photo.
 */
export function photographerView(camera: Scan['camera'], figure: Figure): Scan['camera'] {
  const eye = new Vector3(...camera.position)
  const middle = new Vector3(figure.centre.x, figure.floor + (figure.top - figure.floor) * 0.49, figure.centre.z)
  const away = eye.distanceTo(middle)
  if (away > FARTHEST) eye.sub(middle).multiplyScalar(FARTHEST / away).add(middle)
  const turn = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(eye, middle, new Vector3(0, 1, 0)))
  const back = turn.clone().invert()
  const seen = new Vector3()
  /** How far a place lies from the middle of the picture, for a lens of focal length 1. */
  const spread = (x: number, y: number) => {
    seen.set(x, y, middle.z).sub(eye).applyQuaternion(back)
    return [Math.abs(seen.x / seen.z), Math.abs(seen.y / seen.z)]
  }
  const half = Math.max(spread(middle.x, figure.floor)[1], spread(middle.x, figure.top)[1]) / FILL
  const side = Math.max(spread(middle.x - figure.halfWidth, middle.y)[0], spread(middle.x + figure.halfWidth, middle.y)[0]) * 1.12
  return { width: side * 2, height: half * 2, focal: 1, cx: side, cy: half, position: [eye.x, eye.y, eye.z], rotation: [turn.x, turn.y, turn.z, turn.w] }
}

/** How the picture of a camera is enlarged about its middle and then moved, in CSS pixels. */
export interface Fit {
  scale: number
  x: number
  y: number
}

/** Bars that lie on the stage while comparing, in CSS pixels. */
const BARS = { top: 66, bottom: 112 }

/**
 * Brings the person in the photo between the bars. Photo and avatar are enlarged and moved alike, so that they stay
 * on top of each other. `unit` is the size of a pixel of the photo on the canvas before that.
 */
export function fitPerson(camera: Scan['camera'], figure: Figure, canvas: { width: number; height: number }, unit: number): Fit {
  const eye = new Vector3(...camera.position)
  const back = new Quaternion(...camera.rotation).invert()
  const at = (x: number, y: number) => {
    const p = new Vector3(x, y, figure.centre.z).sub(eye).applyQuaternion(back)
    return [camera.cx - (camera.focal * p.x) / p.z, camera.cy + (camera.focal * p.y) / p.z]
  }
  const { x } = figure.centre
  const middle = (figure.floor + figure.top) / 2
  const [top, low, left, right] = [at(x, figure.top)[1], at(x, figure.floor)[1], at(x - figure.halfWidth, middle)[0], at(x + figure.halfWidth, middle)[0]]
  const room = Math.max(80, canvas.height - BARS.top - BARS.bottom)
  const scale = Math.min(4, Math.max(0.5, Math.min(room / Math.max(1, (low - top) * unit), (canvas.width * 0.9) / Math.max(1, Math.abs(right - left) * unit))))
  return {
    scale,
    x: ((left + right) / 2 - camera.cx) * unit * scale,
    y: ((top + low) / 2 - camera.cy) * unit * scale + canvas.height / 2 - (BARS.top + room / 2),
  }
}
