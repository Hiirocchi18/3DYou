import { BufferAttribute, BufferGeometry, Color, MeshPhysicalNodeMaterial, Vector3, type Node, type Texture } from 'three/webgpu'
import { atan, cameraPosition, clamp, dot, float, fwidth, length, log2, max, mix, modelWorldMatrixInverse, normalize, normalLocal, positionLocal, reflect, refract, smoothstep, texture, transformNormalToView, uniform, varying, vec2, vec3, vec4 } from 'three/tsl'
import type { EyeSpec } from '@/avatar/spec'
import type { Glint, Scan } from '@/avatar/types'
import { DOME, DOME_AT, DOME_EDGE, IRIS, PUPIL } from '@/body/eyes'
import type { Vec3 } from '@/core/vec'
import type { LightUniforms } from './lightUniforms'
import { ScatterModel, warmShadow } from './ScatterModel'

/** Depth of the iris plane, seen from the centre of the ball. */
const IRIS_DEPTH = 0.862

/** Distance from the centre of the ball to its surface along the axis, at a given distance from the axis. */
function profile(r: number): number {
  const ball = Math.sqrt(Math.max(0, 1 - r * r))
  if (r >= DOME_EDGE + 0.05) return ball
  const dome = DOME_AT + Math.sqrt(Math.max(0, DOME * DOME - r * r))
  const t = Math.min(1, Math.max(0, (r - (DOME_EDGE - 0.05)) / 0.1))
  return dome + (ball - dome) * t * t * (3 - 2 * t)
}

/** An eyeball of radius 1 looking along +Z, dense over the iris and open at the back. */
export function eyeGeometry(rings = 40, segments = 64): BufferGeometry {
  const positions: number[] = [0, 0, profile(0)]
  const normals: number[] = [0, 0, 1]
  const index: number[] = []
  for (let i = 1; i <= rings; i++) {
    // two thirds of the rings cover the dome, the rest goes back to 110 degrees
    const s = i / rings
    const angle = s < 0.66 ? (s / 0.66) * 0.5 : 0.5 + ((s - 0.66) / 0.34) * 1.42
    const r = Math.sin(angle)
    const front = angle <= Math.PI / 2
    const z = front ? profile(r) : Math.cos(angle)
    const h = 1e-3
    const slope = front && r < 0.6 ? (profile(r + h) - profile(Math.max(0, r - h))) / (r - h > 0 ? 2 * h : r + h) : null
    for (let k = 0; k < segments; k++) {
      const a = (k / segments) * Math.PI * 2
      positions.push(Math.cos(a) * r, Math.sin(a) * r, z)
      const n: Vec3 = slope === null ? [Math.cos(a) * r, Math.sin(a) * r, Math.cos(angle)] : [-slope * Math.cos(a), -slope * Math.sin(a), 1]
      const l = Math.hypot(...n)
      normals.push(n[0] / l, n[1] / l, n[2] / l)
      const at = 1 + (i - 1) * segments + k
      const next = 1 + (i - 1) * segments + ((k + 1) % segments)
      if (i === 1) index.push(0, at, next)
      else index.push(at - segments, at, next, at - segments, next, next - segments)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array((positions.length / 3) * 2), 2))
  geometry.setIndex(index)
  return geometry
}

const DEFAULT_IRIS = new Color('#5b3d26')
/** Radius of an eyeball, and the smallest and largest reflection on it, in millimetres and square millimetres. */
const BALL = 15
const SPOTS = [0.5, 9]
/** The cornea is a magnifying glass: pupils are smaller than they look. And the widest one. */
const SHRUNK = 0.914
const WIDEST = 0.62
/** The sparkle that shows reflections as they were in the photo. */
const NATURAL = 0.7

/**
 * One surface that draws the whole eye: the view ray is bent at the cornea and carried on to the iris, which
 * lies behind it, so the iris shifts and swells as in life without any transparent layer. A wet coat on the
 * outer surface carries the reflections. Limbus, pupil and caustic follow charbaby's iris shader.
 */
export class EyeMaterial extends MeshPhysicalNodeMaterial {
  private readonly u = {
    iris: uniform(DEFAULT_IRIS.clone()),
    rim: uniform(new Color('#2a1a10')),
    white: uniform(new Color(0.56, 0.52, 0.49)),
    brightness: uniform(0.5),
    pupil: uniform(PUPIL),
    catchlight: uniform(0.7),
    /** 1 for the left eye, -1 for the right: where the inner corner is. */
    side: uniform(1),
    /** Eye turn, to keep the corners of the eye in place while the ball rotates. */
    turn: uniform(new Vector3(0, 0, 0)),
    /** In the light of the photo: how much of it reaches the eye, and what shines on the cornea: where from, how large, in which colour. */
    shade: uniform(new Color(0.52, 0.46, 0.42)),
    lamp: uniform(new Vector3(0, 0.45, 0.9)),
    lampSize: uniform(0.985),
    lampColor: uniform(new Color(0, 0, 0)),
  }
  private readonly iris: { color: Color; rim: Color; pupil: number } = { color: DEFAULT_IRIS.clone(), rim: new Color('#2a1a10'), pupil: PUPIL }

  constructor(detail: Texture, light: LightUniforms, side: 1 | -1) {
    super()
    this.name = 'Eye'
    const { u } = this
    u.side.value = side
    const p = varying(positionLocal)
    const n = normalize(varying(normalLocal))
    const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz
    const v = normalize(eye.sub(p))
    const ray = refract(v.negate(), n, float(1 / 1.336))
    const travel = max(p.z.sub(IRIS_DEPTH), 0).div(max(ray.z.negate(), 0.2))
    const hit = p.xy.add(ray.xy.mul(travel))
    const r = length(hit).div(IRIS)
    const surface = length(p.xy).div(IRIS)
    const inIris = float(1).sub(smoothstep(0.955, 1.06, surface)).mul(smoothstep(0, 0.2, p.z))

    // --- iris ---
    const pupil = u.pupil.mul(SHRUNK)
    const along = clamp(r.sub(pupil).div(float(1).sub(pupil)), 0, 1)
    const around = atan(hit.y, hit.x).div(Math.PI * 2).add(0.5)
    // the seam of the polar map would confuse the choice of mip level, so it is worked out from the plane
    const pixel = length(fwidth(p.xy))
    const d = texture(detail, vec2(around, along.mul(0.94).add(0.03))).level(log2(max(pixel.mul(330), 1)))
    const fibre = d.r
    const body = mix(u.iris, u.rim, smoothstep(0.55, 1, along).mul(0.75))
    // lighter and warmer around the pupil, streaked by fibres
    const inner = mix(body, body.mul(vec3(1.35, 1.12, 0.85)), float(1).sub(smoothstep(0.05, 0.42, along)).mul(0.55))
    const fibres = inner.mul(fibre.mul(1.25).add(0.3)).mul(d.g.mul(0.5).add(0.62))
    const limbus = smoothstep(0.8, 1.02, r)
    const irisColor = fibres.mul(float(1).sub(limbus.mul(0.72))).mul(u.brightness.mul(0.8).add(0.3))
    const hole = smoothstep(pupil.sub(0.035), pupil.add(0.045), r.add(fibre.sub(0.5).mul(0.03)))
    const irisLit = mix(vec3(0.004, 0.0035, 0.003), irisColor, hole)

    // --- white ---
    // fixed to the head: distance to the inner corner
    const headX = p.x.add(u.turn.x).mul(u.side)
    const corner = smoothstep(0.5, 0.8, headX.negate())
    const outerCorner = smoothstep(0.55, 0.95, headX)
    const veins = texture(detail, clamp(p.xy.mul(0.5).add(0.5), 0.01, 0.99)).level(log2(max(pixel.mul(256), 1))).a
    const blue = float(1).sub(smoothstep(1, 1.5, surface))
    const flesh = vec3(0.62, 0.27, 0.23)
    let white: Node<'vec3'> = u.white.mul(u.brightness.mul(0.36).add(0.78))
    white = mix(white, white.mul(vec3(0.86, 0.93, 1.02)), blue.mul(0.6))
    white = mix(white, vec3(0.6, 0.16, 0.12), veins.mul(0.34).mul(smoothstep(0.9, 1.9, surface)))
    white = mix(white, white.mul(vec3(1.02, 0.84, 0.76)), outerCorner.mul(0.55))
    white = mix(white, flesh, corner.mul(0.75))
    this.colorNode = vec4(mix(white, irisLit, inIris).mul(mix(vec3(1), u.shade, light.photo)), 1)

    // --- shape and gloss ---
    // the iris is a shallow bowl, so its far side catches the light that the cornea focuses
    const bowl = normalize(vec3(hit.div(IRIS).mul(-0.62).add(vec2(d.b.sub(0.5).mul(0.25))), 1))
    this.normalNode = transformNormalToView(normalize(mix(n, bowl, inIris)))
    this.clearcoatNormalNode = transformNormalToView(n)
    this.roughnessNode = mix(float(0.42), float(0.55), inIris)
    this.specularIntensityNode = mix(float(0.35), float(0.1), inIris).mul(float(1).sub(light.photo))
    // colours measured in the photo hold what the wet eye mirrors, except for the lamps
    this.clearcoatNode = u.catchlight.mul(1.1).clamp(0, 1).mul(float(1).sub(light.photo))
    this.clearcoatRoughnessNode = mix(float(0.09), float(0.025), smoothstep(1.35, 0.95, surface))
    // light scatters in the eyeball and glows a little through the iris
    const glow = irisLit.mul(inIris).mul(light.keyStrength.min(1.5)).mul(0.05).mul(float(1).sub(light.photo))
    // the light of the photo has no lamps to be mirrored, so their reflection in the cornea is drawn
    const lamp = normalize(modelWorldMatrixInverse.mul(vec4(u.lamp, 0)).xyz)
    const mirrored = clamp(dot(reflect(v.negate(), n), lamp), 0, 1)
    const soft = float(1).sub(u.lampSize).mul(0.45)
    const reflex = smoothstep(u.lampSize.sub(soft), u.lampSize.add(soft), mirrored).mul(smoothstep(1.5, 1.05, surface))
    this.emissiveNode = glow.add(u.lampColor.mul(reflex).mul(u.catchlight.div(NATURAL)).mul(light.photo))
    this.receivedShadowNode = warmShadow(float(0.5)) as unknown as typeof this.receivedShadowNode
  }

  override setupLightingModel() {
    return new ScatterModel(vec3(0.34, 0.24, 0.2), { clearcoat: true, sheen: false })
  }

  /** The light of the photo: how much of it gets to the eye, before the shade of the lids, and what shines on it. */
  setPhoto(shade: Vec3, glint: Glint | null): void {
    const { u } = this
    u.shade.value.setRGB(...shade)
    if (!glint) return void u.lampColor.value.setRGB(0, 0, 0)
    // no brighter than white if it can be larger instead, so that nothing of it is lost
    const area = Math.min(SPOTS[1], Math.max(SPOTS[0], ...glint.power))
    u.lamp.value.set(...glint.towards)
    // the reflected direction turns twice as fast as the surface
    u.lampSize.value = Math.cos(2 * Math.asin(Math.sqrt(area / Math.PI) / (DOME * BALL)))
    u.lampColor.value.setRGB(...glint.power).multiplyScalar(1 / area)
  }

  /** Colours measured in the photo, or null for an avatar without one. */
  setMeasured(eyes: Scan['eyes'] | null): void {
    this.iris.pupil = eyes?.pupil ?? PUPIL
    if (eyes) {
      this.iris.color.setRGB(...eyes.iris)
      this.iris.rim.setRGB(...eyes.rim)
      this.u.white.value.setRGB(...eyes.white)
    } else {
      this.iris.color.copy(DEFAULT_IRIS)
      this.iris.rim.set('#2a1a10')
      this.u.white.value.setRGB(0.56, 0.52, 0.49)
    }
  }

  setLook(spec: EyeSpec): void {
    const { u, iris } = this
    if (spec.color) {
      u.iris.value.set(spec.color)
      u.rim.value.set(spec.color).multiplyScalar(0.32)
    } else {
      u.iris.value.copy(iris.color)
      u.rim.value.copy(iris.rim)
    }
    u.brightness.value = spec.brightness
    // a half leaves the pupils as they are in the photo
    u.pupil.value = Math.min(WIDEST, iris.pupil * 4 ** (spec.pupil - 0.5))
    u.catchlight.value = spec.catchlight
  }

  setTurn(yaw: number, pitch: number): void {
    this.u.turn.value.set(Math.sin(yaw), Math.sin(pitch), 0)
  }
}
