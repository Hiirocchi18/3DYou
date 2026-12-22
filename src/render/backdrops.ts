import { Color, Vector2, Vector3, type Node } from 'three/webgpu'
import { clamp, dot, float, floor, fract, length, max, mix, pow, screenUV, sin, smoothstep, uniform, vec2, vec3, vec4 } from 'three/tsl'

export interface Backdrop {
  id: string
  label: string
  /** Wall colour, sRGB hex. Null shows what is behind the canvas. */
  color: string | null
  /** Second colour at the bottom of a gradient. */
  low?: string
  /** Brightness of the pool of light behind the avatar, 0 to 1. */
  glow: number
  /** How much the floor differs from the wall. */
  floor: number
  /** Out-of-focus lights in the distance. */
  lights?: [string, string, string]
}

export const BACKDROPS: Backdrop[] = [
  { id: 'wall', label: 'Pale blue wall', color: '#c9dff2', glow: 0.28, floor: 0.1 },
  { id: 'white', label: 'White paper', color: '#f1f2f3', glow: 0.2, floor: 0.06 },
  { id: 'grey', label: 'Grey paper', color: '#9ba1a7', glow: 0.35, floor: 0.12 },
  { id: 'sand', label: 'Sand paper', color: '#dccbb4', glow: 0.3, floor: 0.12 },
  { id: 'rose', label: 'Rose paper', color: '#e3b9b0', glow: 0.3, floor: 0.12 },
  { id: 'sage', label: 'Sage paper', color: '#a9b8a1', glow: 0.32, floor: 0.12 },
  { id: 'ochre', label: 'Ochre paper', color: '#d29a3c', glow: 0.3, floor: 0.14 },
  { id: 'dawn', label: 'Dawn', color: '#8fb4d9', low: '#f6c9a4', glow: 0.15, floor: 0 },
  { id: 'dusk', label: 'Dusk', color: '#2c3558', low: '#c86f63', glow: 0.1, floor: 0 },
  { id: 'dark', label: 'Dark studio', color: '#24272b', glow: 0.9, floor: 0.25 },
  { id: 'black', label: 'Black', color: '#0b0c0e', glow: 0.35, floor: 0.2 },
  { id: 'garden', label: 'Garden', color: '#8fa77c', low: '#5d6f45', glow: 0.35, floor: 0, lights: ['#f3f0c2', '#b9d08a', '#4e6a3b'] },
  { id: 'city', label: 'City at night', color: '#0f1524', low: '#1c1420', glow: 0.1, floor: 0, lights: ['#ffb454', '#ff4d6d', '#4db5ff'] },
  { id: 'none', label: 'Transparent', color: null, glow: 0, floor: 0 },
]

const hash = (p: Node<'vec2'>, seed: number) => fract(sin(dot(p, vec2(127.1 + seed, 311.7 - seed))).mul(43758.5453))

/**
 * The wall and floor behind the avatar, computed per pixel after tone mapping so that the chosen colour is the
 * colour on screen. It follows the camera's height and turn just enough to feel like a place.
 */
export class BackdropNode {
  private readonly u = {
    color: uniform(new Color('#c9dff2')),
    low: uniform(new Color('#c9dff2')),
    gradient: uniform(0),
    glow: uniform(0.3),
    floor: uniform(0.1),
    alpha: uniform(1),
    lit: uniform(new Vector3(1, 1, 1)),
    lights: uniform(0),
    lightA: uniform(new Color()),
    lightB: uniform(new Color()),
    lightC: uniform(new Color()),
    blur: uniform(0.3),
    /** Screen height (0 top, 1 bottom) where the floor starts. */
    horizon: uniform(0.7),
    /** Centre of the pool of light, and aspect ratio. */
    centre: uniform(new Vector2(0.5, 0.42)),
    aspect: uniform(1),
    pan: uniform(new Vector2()),
    zoom: uniform(1),
  }
  /** Linear display colour, premultiplied by its alpha. */
  readonly node: Node<'vec4'>
  /** Colour of a shadow on this backdrop, for the floor. */
  readonly shade = uniform(new Vector3())

  constructor() {
    const { u } = this
    const at = screenUV
    const p = at.sub(u.centre).mul(vec2(u.aspect, 1)).mul(u.zoom)
    const pool = float(1).div(dot(p, p).mul(3.2).add(1))
    const below = smoothstep(u.horizon.sub(u.blur.mul(0.22).add(0.05)), u.horizon.add(u.blur.mul(0.22).add(0.05)), at.y)
    let wall: Node<'vec3'> = mix(u.color, u.low, smoothstep(0.1, 0.95, at.y.add(u.pan.y.mul(0.3))).mul(u.gradient))
    wall = wall.mul(pool.sub(0.62).mul(u.glow).add(1))
    // the floor is seen at a flat angle and falls off towards the camera
    wall = wall.mul(float(1).sub(below.mul(u.floor).mul(at.y.mul(0.8).add(0.35))))
    // discs of light: three layers of a jittered grid
    const field = (scale: number, seed: number): Node<'vec3'> => {
      const q = at.mul(vec2(u.aspect, 1)).add(u.pan).mul(scale)
      const cell = floor(q)
      const x = hash(cell, seed)
      const y = hash(cell, seed + 3)
      const pick = hash(cell, seed + 7)
      const size = mix(float(0.1), float(0.42), u.blur).mul(pick.mul(0.5).add(0.6))
      const centre = vec2(x, y).mul(float(1).sub(size.mul(2))).add(size)
      const d = length(fract(q).sub(centre)).div(size)
      const disc = float(1).sub(smoothstep(0.7, 1.05, d)).mul(mix(float(0.72), float(1), smoothstep(0.4, 0.95, d)))
      const tint = mix(mix(u.lightA, u.lightB, smoothstep(0.3, 0.4, pick)), u.lightC, smoothstep(0.66, 0.76, pick))
      return tint.mul(disc).mul(smoothstep(0.35, 0.8, hash(cell, seed + 11))).mul(mix(float(1.2), float(0.35), u.blur))
    }
    wall = wall.mul(u.lit)
    const height = float(1).sub(smoothstep(0.35, 0.78, at.y))
    const glows = field(2.6, 1).mul(0.7).add(field(4.3, 5).mul(0.7)).add(field(7.5, 9).mul(0.6)).mul(height).mul(u.lights)
    this.node = vec4(clamp(max(wall, vec3(0)).add(glows), 0, 1).mul(u.alpha), u.alpha)
  }

  /** A backdrop id or a plain colour. `depth` is the lens blur, 0 to 1, `lit` the light on the wall. */
  set(id: string, depth: number, lit: readonly [number, number, number]): Backdrop {
    const { u } = this
    const found: Backdrop = BACKDROPS.find((b) => b.id === id) ?? (/^#[0-9a-f]{6}$/i.test(id) ? { id, label: id, color: id, glow: 0.25, floor: 0.1 } : BACKDROPS[0])
    u.alpha.value = found.color ? 1 : 0
    u.color.value.set(found.color ?? '#000000')
    u.low.value.set(found.low ?? found.color ?? '#000000')
    u.gradient.value = found.low ? 1 : 0
    u.glow.value = found.glow
    u.floor.value = found.floor
    u.lights.value = found.lights ? 1 : 0
    if (found.lights) {
      u.lightA.value.set(found.lights[0])
      u.lightB.value.set(found.lights[1])
      u.lightC.value.set(found.lights[2])
    }
    u.blur.value = depth
    // painted scenes such as dusk or a city bring their own light
    if (found.low) u.lit.value.set(1, 1, 1)
    else u.lit.value.set(...lit)
    // shadows keep a little of the wall's colour, as bounced light does
    const c = new Color(found.low ?? found.color ?? '#000000')
    this.shade.value.set(c.r, c.g, c.b).multiply(u.lit.value).multiplyScalar(0.16)
    return found
  }

  /** Follows the camera: where the horizon lies on screen and how far the camera has turned. */
  follow(horizon: number, aspect: number, forward: Vector3, zoom: number): void {
    const { u } = this
    u.horizon.value = horizon
    u.aspect.value = aspect
    u.zoom.value = zoom
    u.pan.value.set(Math.atan2(forward.x, -forward.z) * 1.4, -forward.y * 0.6)
  }
}

/** Colour space of the screen: linear light to sRGB. */
export const toScreen = (c: Node<'vec3'>): Node<'vec3'> => mix(c.mul(12.92), pow(max(c, vec3(0.00001)), vec3(1 / 2.4)).mul(1.055).sub(0.055), smoothstep(0.0031307, 0.0031309, c))
