/** Framing that belongs to the studio rather than to the camera of the stage. */
import type { Scan } from '@/avatar/types'
import { Matrix4, Quaternion, Vector3 } from 'three/webgpu'

/** Places on the figure that decide how it is framed, in world space. */
export interface Figure {
  floor: number
  top: number
  halfWidth: number
  centre: { x: number; z: number }
  /** A portrait has the face near its middle, wherever the feet are. */
  chin?: { x: number; z: number }
}

/** Share of the height that a whole figure fills, as in the other shots of the stage. */
const FILL = 0.862
/** The orbit controls of the stage allow no more, in metres. Beyond it perspective hardly changes. */
const FARTHEST = 8.8

/** A photo that ends less than this share of the figure above its soles still shows all of it. */
const NEARLY = 0.12
/** Seen from closer than this many times its height, a whole figure has a huge head and tiny feet. */
const CLOSE = 1.5

/** Room for hair above the crown, in metres. From close by it matters. */
const HAIR = 0.04

/** Where in the photo a place on the figure is, in pixels. Places beside or behind the lens lie far outside. */
function onPhoto(camera: Scan['camera'], z: number) {
  const eye = new Vector3(...camera.position)
  const back = new Quaternion(...camera.rotation).invert()
  const p = new Vector3()
  return (x: number, y: number): [number, number] => {
    p.set(x, y, z).sub(eye).applyQuaternion(back)
    const away = Math.max(0.02, -p.z)
    return [camera.cx + (camera.focal * p.x) / away, camera.cy - (camera.focal * p.y) / away]
  }
}

/** The part of the figure that the photo shows, and whether that is nearly all of it. */
export function shownPart(camera: Scan['camera'], figure: Figure): { figure: Figure; whole: boolean } {
  const at = onPhoto(camera, figure.centre.z)
  const tall = figure.top - figure.floor
  let share = 0
  // from the feet upwards until the photo begins
  while (share < 0.8 && at(figure.centre.x, figure.floor + tall * share)[1] > camera.height) share += 0.005
  const whole = share <= NEARLY
  return { whole, figure: whole ? figure : { ...figure, floor: figure.floor + tall * share } }
}

/** Whether a whole figure looks natural from where the photographer stood. Portraits are taken from much closer. */
export function farEnough(camera: Scan['camera'], figure: Figure): boolean {
  const [x, y, z] = camera.position
  const middle = (figure.floor + figure.top) / 2
  return shownPart(camera, figure).whole || Math.hypot(x - figure.centre.x, y - middle, z - figure.centre.z) >= CLOSE * (figure.top - figure.floor)
}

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

/**
 * The camera of a portrait, turned towards the person in it and zoomed until everything between the hair and the lower
 * edge of the photo fills the picture. Shoulders may leave it at the sides, as they do in many photos.
 */
export function portraitView(camera: Scan['camera'], figure: Figure): Scan['camera'] {
  const { chin = figure.centre } = figure
  const [face, top] = onPhoto(camera, chin.z)(chin.x, figure.top + HAIR)
  const body = onPhoto(camera, figure.centre.z)(figure.centre.x, shownPart(camera, figure).figure.floor)[0]
  const u = (face + Math.min(camera.width, Math.max(0, body))) / 2
  const tall = Math.max(camera.height * 0.2, camera.height - Math.max(-camera.height * 0.2, top))
  const middle = new Vector3((u - camera.cx) / camera.focal, (camera.cy - camera.height + tall / 2) / camera.focal, -1).applyQuaternion(new Quaternion(...camera.rotation))
  const turn = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(new Vector3(), middle, new Vector3(0, 1, 0)))
  const half = tall / 2 / FILL / camera.focal / Math.hypot((u - camera.cx) / camera.focal, 1)
  const side = half * 0.75
  return { width: side * 2, height: half * 2, focal: 1, cx: side, cy: half, position: camera.position, rotation: [turn.x, turn.y, turn.z, turn.w] }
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
 * on top of each other. What lies outside the photo does not count: there is nothing to compare. `unit` is the size of a pixel of the photo on the canvas before that.
 */
export function fitPerson(camera: Scan['camera'], whole: Figure, canvas: { width: number; height: number }, unit: number): Fit {
  const { figure } = shownPart(camera, whole)
  const at = onPhoto(camera, figure.centre.z)
  const { x } = figure.centre
  const middle = (figure.floor + figure.top) / 2
  const across = (v: number) => Math.min(camera.width, Math.max(0, v))
  const down = (v: number) => Math.min(camera.height, Math.max(0, v))
  const [top, low, left, right] = [down(at(x, figure.top)[1]), down(at(x, figure.floor)[1]), across(at(x - figure.halfWidth, middle)[0]), across(at(x + figure.halfWidth, middle)[0])]
  const room = Math.max(80, canvas.height - BARS.top - BARS.bottom)
  const scale = Math.min(4, Math.max(0.5, Math.min(room / Math.max(1, (low - top) * unit), (canvas.width * 0.9) / Math.max(1, Math.abs(right - left) * unit))))
  return {
    scale,
    x: ((left + right) / 2 - camera.cx) * unit * scale,
    y: ((top + low) / 2 - camera.cy) * unit * scale + canvas.height / 2 - (BARS.top + room / 2),
  }
}
