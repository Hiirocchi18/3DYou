import { MathUtils, PerspectiveCamera, Quaternion, Vector3 } from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Scan } from '@/avatar/types'

export type Shot = 'full' | 'bust' | 'face' | 'hands' | 'feet' | 'back' | 'photo'

/** Places on the posed avatar that shots are framed from, in world space. */
export interface Landmarks {
  /** Lowest and highest point of the figure, and its half width as seen from the front. */
  floor: number
  top: number
  halfWidth: number
  centre: Vector3
  chin: Vector3
  crown: Vector3
  eyes: Vector3
  chest: Vector3
  hands: [Vector3, Vector3]
  feet: [Vector3, Vector3]
  /** Direction the head and the hips look in, on the ground. */
  headTurn: number
  bodyTurn: number
}

interface Placing {
  target: Vector3
  /** Around the avatar and above the horizon, radians. */
  around: number
  above: number
  distance: number
  fov: number
  /** Tilt around the view direction. Only photos have one, because hardly anyone holds a camera level. */
  roll: number
}

/** A portrait lens: features keep their proportions, unlike with the wide lens of a phone held close. */
const LENS = 22
const MOVE_SECONDS = 0.9
/** Where the camera may go: metres from its target, and radians above and below the horizon. */
const FAR = 9
const ABOVE = Math.PI / 2 - 0.25
// a little below the horizon, but never under the floor
const BELOW = 0.22
/** How far the target may leave the middle, metres. */
const ASIDE = 1.2
const UP = new Vector3(0, 1, 0)

/** Orbit, zoom and pan with mouse, pen, touch and keys, and smooth moves between shots. */
export class CameraRig {
  readonly camera = new PerspectiveCamera(LENS, 1, 0.05, 40)
  readonly controls: OrbitControls
  private from: Placing | null = null
  private to: Placing | null = null
  private at = 1
  private figure = { low: 0, high: 1.7 }
  /** Room for the target beyond the usual, because a photo is not always centred on the person. */
  private room = { aside: ASIDE, low: 0, high: 1.7, floor: 0.03 }
  private roll = 0
  private turned = false
  private readonly swing = new Vector3()
  private readonly side = new Vector3()

  constructor(element: HTMLElement) {
    const controls = new OrbitControls(this.camera, element)
    controls.enableDamping = true
    controls.dampingFactor = 0.09
    controls.rotateSpeed = 0.65
    controls.zoomSpeed = 0.9
    controls.minDistance = 0.28
    controls.zoomToCursor = true
    controls.addEventListener('start', () => {
      this.to = null
      this.turned = true
    })
    this.controls = controls
    this.go({ target: new Vector3(0, 0.88, 0), around: 0, above: 0.03, distance: 5, fov: LENS, roll: 0 }, false)
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect
    this.camera.updateProjectionMatrix()
  }

  /** Distance at which a height and a half width fit in the picture. */
  private distance(height: number, halfWidth: number, fov = LENS): number {
    const t = Math.tan(MathUtils.degToRad(fov / 2))
    return Math.max(height / 2 / t, halfWidth / (t * this.camera.aspect))
  }

  shot(name: Shot, l: Landmarks, photo: Scan['camera'] | null, animate: boolean): void {
    this.figure = { low: l.floor, high: l.top }
    if (name === 'photo' && photo) {
      this.photo(photo, l, animate)
      return
    }
    const tall = l.top - l.floor
    const head = l.crown.distanceTo(l.chin)
    let to: Placing
    switch (name) {
      case 'face':
        to = { target: l.eyes.clone().lerp(l.chin, 0.32), around: l.headTurn, above: 0.02, distance: this.distance(head * 1.55, head * 0.52), fov: LENS, roll: 0 }
        break
      case 'bust':
        to = { target: l.chin.clone().lerp(l.chest, 0.12), around: l.bodyTurn * 0.5 + l.headTurn * 0.5, above: 0.03, distance: this.distance(head * 2.9, head * 1.05), fov: LENS, roll: 0 }
        break
      case 'hands': {
        const apart = l.hands[0].distanceTo(l.hands[1])
        if (apart < 0.36) to = { target: l.hands[0].clone().add(l.hands[1]).multiplyScalar(0.5), around: l.bodyTurn, above: 0.12, distance: this.distance(0.3, apart / 2 + 0.1), fov: LENS, roll: 0 }
        // hands far apart: the avatar's left one, seen from its side
        else to = { target: l.hands[0].clone(), around: l.bodyTurn + 0.75, above: 0.1, distance: this.distance(0.36, 0.13), fov: LENS, roll: 0 }
        break
      }
      case 'feet': {
        const mid = l.feet[0].clone().add(l.feet[1]).multiplyScalar(0.5)
        const apart = l.feet[0].distanceTo(l.feet[1]) / 2 + 0.13
        to = { target: mid.setY(l.floor + 0.1), around: l.bodyTurn + 0.45, above: 0.32, distance: this.distance(0.42, apart), fov: LENS, roll: 0 }
        break
      }
      default:
        to = { target: new Vector3(l.centre.x, l.floor + tall * 0.49, l.centre.z), around: l.bodyTurn + (name === 'back' ? Math.PI : 0), above: 0.04, distance: this.distance(tall * 1.16, l.halfWidth * 1.12), fov: LENS, roll: 0 }
    }
    this.go(to, animate)
  }

  /** Stands where the photographer stood. */
  private photo(c: Scan['camera'], l: Landmarks, animate: boolean): void {
    const eye = new Vector3(...c.position)
    const turn = new Quaternion(...c.rotation)
    const forward = new Vector3(0, 0, -1).applyQuaternion(turn)
    const top = new Vector3(0, 1, 0).applyQuaternion(turn)
    const right = new Vector3().crossVectors(forward, UP).normalize()
    const depth = Math.max(0.3, l.centre.clone().sub(eye).dot(forward))
    const back = forward.clone().negate()
    // the whole photo has to fit, whatever shape the canvas has
    const up = MathUtils.radToDeg(2 * Math.atan(c.height / 2 / c.focal))
    const across = MathUtils.radToDeg(2 * Math.atan(c.width / 2 / c.focal / this.camera.aspect))
    this.go({ target: eye.clone().addScaledVector(forward, depth), around: Math.atan2(back.x, back.z), above: Math.asin(MathUtils.clamp(back.y, -1, 1)), distance: depth, fov: Math.max(up, across), roll: Math.atan2(top.dot(right), top.dot(right.clone().cross(forward))) }, animate)
  }

  private current(): Placing {
    const { target } = this.controls
    const d = this.swing.copy(this.camera.position).sub(target)
    const distance = d.length() || 1
    return { target: target.clone(), around: Math.atan2(d.x, d.z), above: Math.asin(MathUtils.clamp(d.y / distance, -1, 1)), distance, fov: this.camera.fov, roll: this.roll }
  }

  /** Lets the camera stand at all of these places, however unusual, and otherwise only where it makes sense. */
  private allow(...places: Placing[]): void {
    const { controls, figure } = this
    const most = (of: (p: Placing) => number, usual: number) => Math.max(usual, ...places.map(of))
    controls.maxDistance = most((p) => p.distance * 1.001, FAR)
    controls.minPolarAngle = Math.PI / 2 - most((p) => p.above, ABOVE)
    controls.maxPolarAngle = Math.PI / 2 + most((p) => -p.above, BELOW)
    this.room = {
      aside: most((p) => Math.max(Math.abs(p.target.x), Math.abs(p.target.z)), ASIDE),
      low: -most((p) => -p.target.y, -figure.low),
      high: most((p) => p.target.y, figure.high + 0.15),
      floor: -most((p) => -(p.target.y + Math.sin(p.above) * p.distance), -0.03),
    }
  }

  private go(to: Placing, animate: boolean): void {
    if (!animate) {
      this.to = null
      this.allow(to)
      this.place(to)
      return
    }
    this.from = this.current()
    this.allow(this.from, to)
    // the short way round
    to.around = this.from.around + Math.atan2(Math.sin(to.around - this.from.around), Math.cos(to.around - this.from.around))
    this.to = to
    this.at = 0
  }

  /** Leans the camera by the roll. The controls look at their target with whatever "up" the camera has. */
  private lean(): void {
    const { camera, side } = this
    camera.up.copy(UP)
    if (!this.roll) return
    side.copy(this.controls.target).sub(camera.position).normalize()
    // level up and right of this view direction
    side.cross(UP).normalize()
    camera.up.multiplyScalar(Math.cos(this.roll)).addScaledVector(side, Math.sin(this.roll))
  }

  private place(p: Placing): void {
    const { camera, controls } = this
    this.roll = p.roll
    this.turned = false
    controls.target.copy(p.target)
    camera.position.set(Math.sin(p.around) * Math.cos(p.above), Math.sin(p.above), Math.cos(p.around) * Math.cos(p.above)).multiplyScalar(p.distance).add(p.target)
    if (camera.fov !== p.fov) {
      camera.fov = p.fov
      camera.updateProjectionMatrix()
    }
    this.lean()
    camera.lookAt(p.target)
    controls.update(0)
  }

  update(dt: number): void {
    if (this.to && this.from) {
      this.at = Math.min(1, this.at + dt / MOVE_SECONDS)
      const t = this.at * this.at * this.at * (this.at * (this.at * 6 - 15) + 10)
      const { from: a, to: b } = this
      this.place({
        target: a.target.clone().lerp(b.target, t),
        around: MathUtils.lerp(a.around, b.around, t),
        above: MathUtils.lerp(a.above, b.above, t),
        // distances multiply, so the middle of the move is the geometric mean
        distance: Math.exp(MathUtils.lerp(Math.log(a.distance), Math.log(b.distance), t)),
        fov: MathUtils.lerp(a.fov, b.fov, t),
        roll: MathUtils.lerp(a.roll, b.roll, t),
      })
      if (this.at >= 1) {
        this.to = null
        this.allow(b)
      }
      return
    }
    // panning stays near the figure
    const { target } = this.controls
    const { aside, low, high, floor } = this.room
    target.set(MathUtils.clamp(target.x, -aside, aside), MathUtils.clamp(target.y, low, high), MathUtils.clamp(target.z, -aside, aside))
    // whoever starts to turn the avatar gets a level floor back
    if (this.turned && this.roll) this.roll = Math.abs(this.roll) < 1e-4 ? 0 : this.roll * Math.exp(-7 * dt)
    this.lean()
    this.controls.update(dt)
    if (this.camera.position.y < floor) this.camera.position.y = floor
  }

  dispose(): void {
    this.controls.dispose()
  }
}
