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
}

/** A portrait lens: features keep their proportions, unlike with the wide lens of a phone held close. */
const LENS = 22
const MOVE_SECONDS = 0.9

/** Orbit, zoom and pan with mouse, pen, touch and keys, and smooth moves between shots. */
export class CameraRig {
  readonly camera = new PerspectiveCamera(LENS, 1, 0.05, 40)
  readonly controls: OrbitControls
  private from: Placing | null = null
  private to: Placing | null = null
  private at = 1
  private figure = { low: 0, high: 1.7 }
  private readonly swing = new Vector3()

  constructor(element: HTMLElement) {
    const controls = new OrbitControls(this.camera, element)
    controls.enableDamping = true
    controls.dampingFactor = 0.09
    controls.rotateSpeed = 0.65
    controls.zoomSpeed = 0.9
    controls.minDistance = 0.28
    controls.maxDistance = 9
    // a little below the horizon, but never under the floor
    controls.minPolarAngle = 0.25
    controls.maxPolarAngle = Math.PI / 2 + 0.22
    controls.zoomToCursor = true
    controls.addEventListener('start', () => (this.to = null))
    this.controls = controls
    this.place({ target: new Vector3(0, 0.88, 0), around: 0, above: 0.03, distance: 5, fov: LENS })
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
        to = { target: l.eyes.clone().lerp(l.chin, 0.32), around: l.headTurn, above: 0.02, distance: this.distance(head * 1.55, head * 0.52), fov: LENS }
        break
      case 'bust':
        to = { target: l.chin.clone().lerp(l.chest, 0.12), around: l.bodyTurn * 0.5 + l.headTurn * 0.5, above: 0.03, distance: this.distance(head * 2.9, head * 1.05), fov: LENS }
        break
      case 'hands': {
        const apart = l.hands[0].distanceTo(l.hands[1])
        if (apart < 0.36) to = { target: l.hands[0].clone().add(l.hands[1]).multiplyScalar(0.5), around: l.bodyTurn, above: 0.12, distance: this.distance(0.3, apart / 2 + 0.1), fov: LENS }
        // hands far apart: the avatar's left one, seen from its side
        else to = { target: l.hands[0].clone(), around: l.bodyTurn + 0.75, above: 0.1, distance: this.distance(0.36, 0.13), fov: LENS }
        break
      }
      case 'feet': {
        const mid = l.feet[0].clone().add(l.feet[1]).multiplyScalar(0.5)
        const apart = l.feet[0].distanceTo(l.feet[1]) / 2 + 0.13
        to = { target: mid.setY(l.floor + 0.1), around: l.bodyTurn + 0.45, above: 0.32, distance: this.distance(0.42, apart), fov: LENS }
        break
      }
      default:
        to = { target: new Vector3(l.centre.x, l.floor + tall * 0.49, l.centre.z), around: l.bodyTurn + (name === 'back' ? Math.PI : 0), above: 0.04, distance: this.distance(tall * 1.16, l.halfWidth * 1.12), fov: LENS }
    }
    this.go(to, animate)
  }

  /** Stands where the photographer stood. */
  private photo(c: Scan['camera'], l: Landmarks, animate: boolean): void {
    const eye = new Vector3(...c.position)
    const forward = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...c.rotation))
    const depth = Math.max(0.3, l.centre.clone().sub(eye).dot(forward))
    const back = forward.clone().negate()
    // the whole photo has to fit, whatever shape the canvas has
    const up = MathUtils.radToDeg(2 * Math.atan(c.height / 2 / c.focal))
    const across = MathUtils.radToDeg(2 * Math.atan(c.width / 2 / c.focal / this.camera.aspect))
    this.go({ target: eye.clone().addScaledVector(forward, depth), around: Math.atan2(back.x, back.z), above: Math.asin(MathUtils.clamp(back.y, -1, 1)), distance: depth, fov: Math.max(up, across) }, animate)
  }

  private current(): Placing {
    const { target } = this.controls
    const d = this.swing.copy(this.camera.position).sub(target)
    const distance = d.length() || 1
    return { target: target.clone(), around: Math.atan2(d.x, d.z), above: Math.asin(MathUtils.clamp(d.y / distance, -1, 1)), distance, fov: this.camera.fov }
  }

  private go(to: Placing, animate: boolean): void {
    if (!animate) {
      this.to = null
      this.place(to)
      return
    }
    this.from = this.current()
    // the short way round
    to.around = this.from.around + Math.atan2(Math.sin(to.around - this.from.around), Math.cos(to.around - this.from.around))
    this.to = to
    this.at = 0
  }

  private place(p: Placing): void {
    const { camera, controls } = this
    controls.target.copy(p.target)
    camera.position.set(Math.sin(p.around) * Math.cos(p.above), Math.sin(p.above), Math.cos(p.around) * Math.cos(p.above)).multiplyScalar(p.distance).add(p.target)
    if (camera.fov !== p.fov) {
      camera.fov = p.fov
      camera.updateProjectionMatrix()
    }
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
      })
      if (this.at >= 1) this.to = null
      return
    }
    // panning stays near the figure
    const { target } = this.controls
    target.x = MathUtils.clamp(target.x, -1.2, 1.2)
    target.z = MathUtils.clamp(target.z, -1.2, 1.2)
    target.y = MathUtils.clamp(target.y, this.figure.low, this.figure.high + 0.15)
    this.controls.update(dt)
    if (this.camera.position.y < 0.03) this.camera.position.y = 0.03
  }

  dispose(): void {
    this.controls.dispose()
  }
}
