import { BackSide, Color, DirectionalLight, Group, LightProbe, Mesh, MeshBasicNodeMaterial, Object3D, PMREMGenerator, Scene, SphereGeometry, Vector3, type DirectionalLightShadow, type Node, type RenderTarget, type Texture, type WebGPURenderer } from 'three/webgpu'
import { clamp, dot, exp, float, Fn, interleavedGradientNoise, mix, normalize, positionLocal, reference, screenCoordinate, smoothstep, texture, uniform, uniformArray, vec2, vec3, vogelDiskSample } from 'three/tsl'
import { halton } from './film'
import type { LightUniforms } from './lightUniforms'

/** Kelvin-free colours: linear RGB, about 1 in the brightest channel. */
type Rgb = [number, number, number]

interface Beam {
  /** Degrees around the avatar from its front towards its left, and above the horizon. */
  around: number
  above: number
  color: Rgb
  strength: number
}

/** A glowing rectangle in the surroundings. It lights softly and is what shines in the eyes. */
interface Panel extends Beam {
  /** Half width and half height in degrees, and softness of its border (0 to 1). */
  size: [number, number]
  soft: number
}

export interface LightSet {
  id: string
  label: string
  key: Beam & { shadow: number; softness: number }
  /** Light from behind that draws the outline. */
  rim: Beam | null
  fill: Beam | null
  /** Surroundings: overhead, at eye level and from the floor. */
  sky: Rgb
  horizon: Rgb
  ground: Rgb
  ambient: number
  panels: Panel[]
  exposure: number
  /** Light that reaches the wall behind the avatar: 1 shows a backdrop in the colour that was chosen. */
  wall: Rgb
  /** Two colours for a swatch in the interface, sRGB hex. */
  swatch: [string, string]
}

const WHITE: Rgb = [1, 0.985, 0.96]

export const LIGHTS: LightSet[] = [
  {
    id: 'studio',
    label: 'Studio',
    key: { around: 38, above: 36, color: WHITE, strength: 2.35, shadow: 0.95, softness: 1 },
    rim: { around: -145, above: 38, color: [0.94, 0.97, 1], strength: 1.05 },
    fill: { around: -48, above: 8, color: [0.95, 0.97, 1], strength: 0.2 },
    sky: [0.3, 0.31, 0.33],
    horizon: [0.17, 0.17, 0.175],
    ground: [0.13, 0.12, 0.115],
    ambient: 0.95,
    panels: [
      { around: 38, above: 32, color: WHITE, strength: 5, size: [17, 22], soft: 0.12 },
      { around: -58, above: 14, color: [0.95, 0.97, 1], strength: 1.3, size: [14, 34], soft: 0.3 },
    ],
    exposure: 1,
    wall: [1, 1, 1],
    swatch: ['#ffffff', '#aeb6bf'],
  },
  {
    id: 'beauty',
    label: 'Beauty',
    key: { around: 4, above: 38, color: [1, 0.975, 0.95], strength: 1.75, shadow: 0.8, softness: 1.5 },
    rim: { around: 160, above: 45, color: [1, 0.96, 0.92], strength: 0.9 },
    fill: { around: 0, above: -28, color: [1, 0.95, 0.92], strength: 0.5 },
    sky: [0.36, 0.355, 0.35],
    horizon: [0.27, 0.26, 0.255],
    ground: [0.27, 0.25, 0.235],
    ambient: 0.95,
    panels: [
      { around: 0, above: 38, color: WHITE, strength: 4.6, size: [30, 13], soft: 0.15 },
      { around: 0, above: -34, color: [1, 0.95, 0.92], strength: 2, size: [32, 9], soft: 0.3 },
    ],
    exposure: 1,
    wall: [1, 1, 1],
    swatch: ['#fff3e9', '#e7c9bb'],
  },
  {
    id: 'window',
    label: 'Window',
    key: { around: 68, above: 24, color: [0.93, 0.97, 1], strength: 1.9, shadow: 0.9, softness: 1.7 },
    rim: null,
    fill: { around: -70, above: 5, color: [1, 0.92, 0.83], strength: 0.25 },
    sky: [0.27, 0.265, 0.26],
    horizon: [0.2, 0.19, 0.175],
    ground: [0.15, 0.13, 0.11],
    ambient: 0.9,
    panels: [
      { around: 60, above: 20, color: [0.92, 0.97, 1], strength: 5, size: [11, 27], soft: 0.05 },
      { around: 85, above: 20, color: [0.92, 0.97, 1], strength: 5, size: [11, 27], soft: 0.05 },
    ],
    exposure: 1.05,
    wall: [0.93, 0.93, 0.92],
    swatch: ['#e9f3ff', '#c9b59f'],
  },
  {
    id: 'golden',
    label: 'Golden evening',
    key: { around: 62, above: 17, color: [1, 0.68, 0.36], strength: 3.3, shadow: 0.95, softness: 0.45 },
    rim: { around: 148, above: 16, color: [1, 0.62, 0.3], strength: 2.4 },
    fill: null,
    sky: [0.34, 0.45, 0.68],
    horizon: [0.62, 0.48, 0.38],
    ground: [0.28, 0.21, 0.15],
    ambient: 0.85,
    panels: [{ around: 62, above: 13, color: [1, 0.7, 0.4], strength: 20, size: [7, 7], soft: 0.9 }],
    exposure: 1.05,
    wall: [0.98, 0.84, 0.68],
    swatch: ['#ffc37a', '#7f93b8'],
  },
  {
    id: 'overcast',
    label: 'Overcast',
    key: { around: 20, above: 66, color: [0.95, 0.98, 1], strength: 0.95, shadow: 0.7, softness: 3 },
    rim: null,
    fill: null,
    sky: [1.4, 1.45, 1.52],
    horizon: [0.7, 0.72, 0.745],
    ground: [0.32, 0.31, 0.29],
    ambient: 1,
    panels: [],
    exposure: 1,
    wall: [0.95, 0.97, 1],
    swatch: ['#e6ebf0', '#b9c2ca'],
  },
  {
    id: 'side',
    label: 'Side light',
    key: { around: 82, above: 26, color: [1, 0.96, 0.9], strength: 4, shadow: 1, softness: 0.7 },
    rim: { around: -128, above: 22, color: [0.62, 0.78, 1], strength: 1.1 },
    fill: null,
    sky: [0.06, 0.065, 0.075],
    horizon: [0.05, 0.05, 0.055],
    ground: [0.045, 0.04, 0.04],
    ambient: 1,
    panels: [
      { around: 74, above: 24, color: [1, 0.96, 0.9], strength: 12, size: [12, 26], soft: 0.1 },
      { around: -120, above: 15, color: [0.62, 0.78, 1], strength: 3, size: [8, 34], soft: 0.2 },
    ],
    exposure: 1.05,
    wall: [0.22, 0.225, 0.235],
    swatch: ['#fff1de', '#23262b'],
  },
  {
    id: 'neon',
    label: 'Night neon',
    key: { around: 58, above: 14, color: [1, 0.16, 0.42], strength: 3.1, shadow: 0.95, softness: 1 },
    rim: { around: -140, above: 20, color: [0.12, 0.62, 1], strength: 3 },
    fill: { around: -62, above: 8, color: [0.1, 0.5, 1], strength: 1.7 },
    sky: [0.05, 0.045, 0.1],
    horizon: [0.11, 0.06, 0.16],
    ground: [0.05, 0.03, 0.07],
    ambient: 1,
    panels: [
      { around: 52, above: 12, color: [1, 0.2, 0.5], strength: 11, size: [4, 30], soft: 0.15 },
      { around: -56, above: 10, color: [0.15, 0.6, 1], strength: 10, size: [4, 30], soft: 0.15 },
      { around: 0, above: 48, color: [0.8, 0.75, 1], strength: 2.2, size: [30, 3], soft: 0.3 },
    ],
    exposure: 1.1,
    wall: [0.2, 0.12, 0.3],
    swatch: ['#ff3d7f', '#2aa4ff'],
  },
  {
    id: 'photo',
    label: 'Light of the photo',
    key: { around: 30, above: 35, color: WHITE, strength: 0, shadow: 0, softness: 1 },
    rim: null,
    fill: null,
    sky: [0.8, 0.8, 0.82],
    horizon: [0.55, 0.55, 0.55],
    ground: [0.35, 0.34, 0.32],
    ambient: 0,
    panels: [{ around: 20, above: 35, color: WHITE, strength: 6, size: [14, 14], soft: 0.2 }],
    exposure: 1,
    wall: [1, 1, 1],
    swatch: ['#f2ede4', '#9aa7b3'],
  },
]

const toDirection = (around: number, above: number, turn: number, out = new Vector3()) => {
  const a = (around * Math.PI) / 180 + turn
  const e = (above * Math.PI) / 180
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e))
}

/** Constants of the nine real spherical harmonics, in the order three.js uses. */
const SH = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274]
const basis = (x: number, y: number, z: number) => [SH[0], SH[1] * y, SH[2] * z, SH[3] * x, SH[4] * x * y, SH[5] * y * z, SH[6] * (3 * z * z - 1), SH[7] * x * z, SH[8] * (x * x - y * y)]
/** What a white matte surface keeps of each band when it averages the light over its hemisphere. */
const BAND = [1, 2 / 3, 2 / 3, 2 / 3, 0.25, 0.25, 0.25, 0.25, 0.25]

/**
 * Light that a matte surface receives, as a factor on its colour: photo colour = albedo x this.
 * `light` holds incoming radiance as 9 coefficients x RGB (coefficient first, colour second) in the order
 * 1, y, z, x, xy, yz, 3zz-1, xz, xx-yy, the convention of three.js. This function defines what Scan.light means.
 */
export function shadeWith(light: ArrayLike<number>, x: number, y: number, z: number, out: number[] | Float32Array = [0, 0, 0]): number[] | Float32Array {
  const b = basis(x, y, z)
  for (let c = 0; c < 3; c++) {
    let s = 0
    for (let i = 0; i < 9; i++) s += light[i * 3 + c] * b[i] * BAND[i]
    out[c] = Math.max(0, s)
  }
  return out
}

/** The surroundings of a set as nine coefficients x RGB, in the frame of the world. */
function around({ sky, horizon, ground, panels }: LightSet, turn: number): Float32Array {
  const out = new Float32Array(27)
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  const count = 800
  const aims = panels.map(({ around: a, above }) => toDirection(a, above, turn))
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * i + 1) / count
    const r = Math.sqrt(1 - y * y)
    const [x, z] = [r * Math.cos(i * 2.39996), r * Math.sin(i * 2.39996)]
    const b = basis(x, y, z)
    for (let c = 0; c < 3; c++) {
      const low = horizon[c] + (sky[c] - horizon[c]) * smooth(0, 0.75, y)
      let bright = low + (ground[c] - low) * smooth(0.02, -0.35, y)
      panels.forEach(({ color, strength, size }, k) => {
        // a panel is as good as round from far away
        const reach = Math.sqrt(size[0] * size[1] * (4 / Math.PI))
        const away = (Math.acos(Math.min(1, aims[k].x * x + aims[k].y * y + aims[k].z * z)) * 180) / Math.PI
        bright += color[c] * strength * smooth(reach + 3, reach - 3, away)
      })
      for (let j = 0; j < 9; j++) out[j * 3 + c] += (bright * b[j] * 4 * Math.PI) / count
    }
  }
  return out
}

const MAX_PANELS = 4
/** Radius of a usual lamp, seen from the avatar: a softbox at two metres. As a share of its distance. */
const LAMP = 0.11
/** Samples of the soft shadow. */
const SAMPLES = { low: 8, medium: 14, high: 22 } as const

/** Wide percentage-closer filter: many taps on a turned disc, as wide as a softbox would blur the shadow. */
function softShadow(samples: number) {
  return Fn(({ depthTexture, shadowCoord, shadow }: { depthTexture: Texture; shadowCoord: Node<'vec3'>; shadow: DirectionalLightShadow }) => {
    const radius = reference('radius', 'float', shadow)
    const size = reference('mapSize', 'vec2', shadow)
    const spread = vec2(radius).div(size as unknown as Node<'vec2'>)
    const phi = interleavedGradientNoise(screenCoordinate.xy).mul(Math.PI * 2)
    let sum: Node<'float'> = float(0)
    for (let i = 0; i < samples; i++) sum = sum.add(texture(depthTexture, shadowCoord.xy.add(vogelDiskSample(float(i), float(samples), phi).mul(spread))).compare(shadowCoord.z) as unknown as Node<'float'>)
    return sum.div(samples)
  })
}

/** Builds and moves the lights of a set, and paints the surroundings that reflections and soft light come from. */
export class LightRig {
  readonly group = new Group()
  readonly key = new DirectionalLight()
  private readonly rim = new DirectionalLight()
  private readonly fill = new DirectionalLight()
  private readonly probe = new LightProbe()
  private readonly target = new Object3D()
  private readonly surroundings = new Scene()
  private readonly pmrem: PMREMGenerator
  private env: RenderTarget | null = null
  private softness = 1
  private mapRadius = 0
  private quality = ''
  current: LightSet = LIGHTS[0]
  /** Light from all around as nine coefficients x RGB, without the beams that throw shadows of their own. */
  soft: Float32Array = new Float32Array(27)
  private turn = 0
  private readonly paint = {
    sky: uniform(new Color()),
    horizon: uniform(new Color()),
    ground: uniform(new Color()),
    directions: Array.from({ length: MAX_PANELS }, () => new Vector3(0, 1, 0)),
    colors: Array.from({ length: MAX_PANELS }, () => new Vector3()),
    shapes: Array.from({ length: MAX_PANELS }, () => new Vector3(0.1, 0.1, 0.1)),
    sh: Array.from({ length: 9 }, () => new Vector3()),
    measured: uniform(0),
  }

  constructor(
    renderer: WebGPURenderer,
    private readonly uniforms: LightUniforms,
    private readonly scene: Scene,
  ) {
    this.pmrem = new PMREMGenerator(renderer)
    this.group.name = 'Lights'
    this.group.add(this.key, this.rim, this.fill, this.probe, this.target)
    for (const light of [this.key, this.rim, this.fill]) {
      light.target = this.target
      light.userData.towards = new Vector3(0, 1, 0)
    }
    for (const light of [this.key, this.rim]) {
      light.castShadow = true
      light.shadow.camera.near = 0.1
      light.shadow.camera.far = 12
    }
    this.surroundings.add(this.buildSky())
  }

  private buildSky(): Mesh {
    const { sky, horizon, ground, directions, colors, shapes, sh, measured } = this.paint
    const d = normalize(positionLocal)
    const up = d.y
    const dome = mix(mix(horizon, sky, smoothstep(0, 0.75, up)), ground, smoothstep(0.02, -0.35, up))
    const aim = uniformArray(directions, 'vec3')
    const tint = uniformArray(colors, 'vec3')
    const shape = uniformArray(shapes, 'vec3')
    let light: Node<'vec3'> = vec3(dome)
    for (let i = 0; i < MAX_PANELS; i++) {
      const n = aim.element(i) as unknown as Node<'vec3'>
      const s = shape.element(i) as unknown as Node<'vec3'>
      const side = normalize(vec3(n.z, 0, n.x.negate()))
      const top = vec3(n.y.negate().mul(side.z), n.z.mul(side.x).sub(n.x.mul(side.z)).negate(), n.y.mul(side.x))
      const front = dot(d, n)
      const x = dot(d, side).div(front.max(0.05)).abs().div(s.x)
      const y = dot(d, top).div(front.max(0.05)).abs().div(s.y)
      const edge = smoothstep(float(1).add(s.z), float(1).sub(s.z), x).mul(smoothstep(float(1).add(s.z), float(1).sub(s.z), y))
      light = light.add((tint.element(i) as unknown as Node<'vec3'>).mul(edge).mul(smoothstep(0, 0.1, front)))
    }
    const c = uniformArray(sh, 'vec3')
    const k = (i: number) => c.element(i) as unknown as Node<'vec3'>
    const { x, y, z } = d
    const fromPhoto = k(0).mul(SH[0]).add(k(1).mul(y.mul(SH[1]))).add(k(2).mul(z.mul(SH[2]))).add(k(3).mul(x.mul(SH[3]))).add(k(4).mul(x.mul(y).mul(SH[4]))).add(k(5).mul(y.mul(z).mul(SH[5]))).add(k(6).mul(z.mul(z).mul(3).sub(1).mul(SH[6]))).add(k(7).mul(x.mul(z).mul(SH[7]))).add(k(8).mul(x.mul(x).sub(y.mul(y)).mul(SH[8])))
    const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false })
    // measured light has no sharp source, so the first panel stands in for the window or lamp in the eyes
    const lamp = (aim.element(0) as unknown as Node<'vec3'>)
    const spark = exp(dot(d, lamp).sub(1).mul(70)).mul(4)
    material.colorNode = clamp(mix(light, fromPhoto.max(0).mul(spark.add(1)), measured), 0, 60)
    return new Mesh(new SphereGeometry(10, 48, 32), material)
  }

  setQuality(quality: keyof typeof SAMPLES): void {
    if (quality === this.quality) return
    this.quality = quality
    const filter = softShadow(SAMPLES[quality])
    const size = quality === 'high' ? 2048 : quality === 'medium' ? 1536 : 1024
    for (const light of [this.key, this.rim]) {
      const shadow = light.shadow as DirectionalLightShadow & { filterNode?: unknown }
      shadow.mapSize.setScalar(light === this.key ? size : size / 2)
      shadow.filterNode = filter
    }
    // without it, light from behind shines through into mouth and nostrils
    this.rim.castShadow = quality !== 'low'
    this.mapRadius = 0
  }

  /** `photoLight` is needed for the set "photo"; without it that set falls back to the studio. */
  set(id: string, turn: number, photoLight?: Float32Array): LightSet {
    let set = LIGHTS.find((l) => l.id === id) ?? LIGHTS[0]
    if (set.id === 'photo' && !photoLight) set = LIGHTS[0]
    this.current = set
    this.turn = turn
    this.softness = set.key.softness
    this.mapRadius = 0
    const measured = set.id === 'photo' && photoLight ? photoLight : null
    this.soft = measured ?? around(set, turn)
    const { key, rim, fill, uniforms, paint, scene, probe } = this

    const aim = (light: DirectionalLight, beam: Beam | null) => {
      light.visible = !!beam && beam.strength > 0
      if (!beam) return
      light.color.setRGB(...beam.color)
      light.intensity = beam.strength
      light.userData.towards = toDirection(beam.around, beam.above, turn)
      light.position.copy(light.userData.towards as Vector3)
    }
    aim(key, set.key)
    aim(rim, set.rim)
    aim(fill, set.fill)
    key.shadow.intensity = set.key.shadow
    uniforms.photo.value = measured ? 1 : 0
    uniforms.keyDir.value.copy(key.position).normalize()
    uniforms.keyColor.value.copy(key.color)
    uniforms.keyStrength.value = measured ? 0 : key.intensity * 0.5
    const back = set.rim
    uniforms.backStrength.value = back ? back.strength * 0.55 : 0
    if (back) {
      uniforms.backDir.value.copy(rim.position).normalize()
      uniforms.backColor.value.copy(rim.color)
    }

    paint.sky.value.setRGB(...set.sky)
    paint.horizon.value.setRGB(...set.horizon)
    paint.ground.value.setRGB(...set.ground)
    for (let i = 0; i < MAX_PANELS; i++) {
      const panel = set.panels[i]
      paint.colors[i].set(0, 0, 0)
      if (!panel) continue
      toDirection(panel.around, panel.above, 0, paint.directions[i])
      paint.colors[i].set(...panel.color).multiplyScalar(panel.strength)
      paint.shapes[i].set(Math.tan((panel.size[0] * Math.PI) / 180), Math.tan((panel.size[1] * Math.PI) / 180), panel.soft)
    }
    paint.measured.value = measured ? 1 : 0
    probe.visible = !!measured
    if (measured) {
      for (let i = 0; i < 9; i++) {
        paint.sh[i].set(measured[i * 3], measured[i * 3 + 1], measured[i * 3 + 2])
        probe.sh.coefficients[i].copy(paint.sh[i])
      }
      // where most of the light comes from: the linear band
      const strongest = new Vector3(measured[9] + measured[10] + measured[11], measured[3] + measured[4] + measured[5], measured[6] + measured[7] + measured[8])
      if (strongest.lengthSq() > 1e-6) paint.directions[0].copy(strongest).normalize()
    }
    const old = this.env
    this.env = this.pmrem.fromScene(this.surroundings, 0, 0.1, 20, { size: 128 }) as RenderTarget
    old?.dispose()
    // the probe already carries all light of the photo
    scene.environment = measured ? null : this.env.texture
    scene.environmentIntensity = set.ambient
    scene.environmentRotation.set(0, measured ? 0 : turn, 0)
    return set
  }

  get environment(): Texture | null {
    return this.env?.texture ?? null
  }

  get environmentTurn(): number {
    return this.current.id === 'photo' ? 0 : this.turn
  }

  /**
   * Spends the shadow map on what the camera sees: `radius` metres around `centre`. Returns the radius it covers. Lamps have
   * a size: when several exposures are averaged, each `exposure` gets its light from another place of the lamp.
   */
  frame(centre: Vector3, radius: number, exposure = 0): number {
    const { key, target } = this
    target.position.copy(centre)
    for (const light of [key, this.rim, this.fill]) {
      const { x, y, z } = light.position.copy(light.userData.towards as Vector3)
      if (exposure > 1 && light !== this.fill) {
        const away = LAMP * this.softness * Math.sqrt(halton(exposure - 1, 5))
        const around = halton(exposure - 1, 7) * 2 * Math.PI
        // two directions across the light
        const side = Math.hypot(x, z) || 1
        const [a, b] = [(Math.cos(around) * away) / side, Math.sin(around) * away]
        light.position.set(x + z * a - (x * y * b) / side, y + side * b, z - x * a - (z * y * b) / side)
      }
      light.position.multiplyScalar(5).add(centre)
    }
    // steps of a tenth keep the shadow from swimming while the camera moves
    const r = Math.exp(Math.ceil(Math.log(radius) * 6) / 6)
    if (r !== this.mapRadius) {
      this.mapRadius = r
      for (const { shadow } of [key, this.rim]) {
        const c = shadow.camera
        c.left = c.bottom = -r
        c.right = c.top = r
        c.updateProjectionMatrix()
        const texel = (2 * r) / shadow.mapSize.x
        shadow.radius = Math.min(26, ((0.0045 + 0.0035 * r) * this.softness) / texel)
        shadow.normalBias = texel * 1.4 + 0.0006 + shadow.radius * texel * 0.22
        shadow.bias = -0.00002
      }
    }
    return r
  }

  dispose(): void {
    this.env?.dispose()
    this.pmrem.dispose()
    for (const light of [this.key, this.rim, this.fill]) light.dispose()
    this.surroundings.traverse((o) => {
      if (o instanceof Mesh) {
        o.geometry.dispose()
        ;(o.material as MeshBasicNodeMaterial).dispose()
      }
    })
  }
}
