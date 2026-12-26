/**
 * Light on hair fibres. A hair mirrors light in a cone around itself: once at its surface (white, moved towards the
 * root by the scales), once from its far wall (coloured, moved towards the tip), and it lets light through when it
 * is lit from behind. On top of that, strands light each other, which reads as soft shading of the whole hair.
 */
import { DoubleSide, LightingModel, MeshStandardNodeMaterial, type PhysicalLightingModel, type LightingModelDirectInput, type Node, type NodeBuilder } from 'three/webgpu'
import { clamp, diffuseColor, dot, exp, float, max, mix, normalize, pow, positionViewDirection, smoothstep, sqrt, vec3 } from 'three/tsl'

export interface FibreInputs {
  /** Direction of the strand and direction out of the hair, in view space. */
  tangent: Node<'vec3'>
  out: Node<'vec3'>
  /** Light arriving from a view direction, 0 to 1, and the mean over all directions. */
  open: (direction: Node<'vec3'>) => Node<'float'>
  sky: Node<'float'>
  shine: Node<'float'>
  /** Random numbers of the strand and of the lock it hangs in. */
  own: Node<'float'>
  lock: Node<'float'>
  /** 1 for beards and brows: hairs as short as that hardly shade each other. */
  short: Node<'float'>
  /** 1 when only the light measured in the photo is shown. */
  photo: Node<'float'>
}

/**
 * Strength of the white reflection on the surface of a hair. It lies over the own colour, so with more of it black hair looks
 * grey, red beards lose their red and blond hair its gold.
 */
const WHITE = 0.05

const lobe = (x: Node<'float'>, width: Node<'float'>) => exp(x.mul(x).div(width.mul(width).mul(-2)))

class FibreModel extends LightingModel {
  constructor(private readonly f: FibreInputs) {
    super()
  }

  override direct(input: LightingModelDirectInput): void {
    const reflectedLight = input.reflectedLight
    const lightDirection = input.lightDirection as Node<'vec3'>
    const lightColor = input.lightColor as Node<'vec3'>
    const { tangent, out, open, shine, own, lock, short } = this.f
    const color = diffuseColor.rgb as Node<'vec3'>
    const view = positionViewDirection
    const sinL = clamp(dot(tangent, lightDirection), -1, 1)
    const sinV = clamp(dot(tangent, view), -1, 1)
    const cosL = sqrt(max(float(1).sub(sinL.mul(sinL)), 0.0001))
    const cosV = sqrt(max(float(1).sub(sinV.mul(sinV)), 0.0001))
    // angle between light and view around the fibre: 1 on the same side, -1 through the hair
    const around = clamp(dot(lightDirection, view).sub(sinL.mul(sinV)).div(max(cosL.mul(cosV), 0.05)), -1, 1)
    const same = around.mul(0.5).add(0.5)
    const half = sinL.add(sinV).mul(0.5)
    // locks lie a little differently, which breaks the highlight that would run around the head as a ring
    const jitter = own.sub(0.5).mul(0.07).add(lock.sub(0.5).mul(0.2))
    // blond hair passes light on from strand to strand, dark hair swallows it
    const free = max(open(lightDirection), 0.001)
    // thick and thin places differ less for that reason, and none gets all the light
    const arrives = mix(free, pow(free, 0.35).mul(0.62), paleness(color))
    // light that has passed through hair takes on its colour
    const tint = mix(vec3(1), pow(max(color, vec3(0.002)), vec3(0.35)), float(1).sub(arrives))
    const lit = vec3(arrives).mul(tint)
    const facing = dot(out, lightDirection)
    const body = color.mul(clamp(facing.mul(0.62).add(0.48), 0.05, 1.1)).mul(cosL.mul(0.75).add(0.25)).mul(lit).mul(1.12)
    const wide = mix(float(1.45), float(0.75), shine.mul(0.5).add(0.5))
    const strength = mix(float(0.25), float(1.75), shine.mul(0.5).add(0.5))
    const surface = lobe(half.add(0.055).add(jitter), wide.mul(0.085)).mul(same.mul(0.75).add(0.25)).mul(mix(float(WHITE), float(WHITE * 0.1), short))
    const inner = lobe(half.sub(0.085).add(jitter), wide.mul(0.17)).mul(same.mul(same)).mul(0.55)
    const through = lobe(half.sub(0.03), float(0.16)).mul(pow(float(1).sub(same), 2.5)).mul(1.5)
    // the cone of light only shows where the hair faces the lamp, else it would glow through the head
    const side = clamp(facing.mul(1.1).add(0.35), 0, 1)
    const gloss = vec3(surface.mul(lock.mul(1.1).add(0.3))).add(color.mul(inner)).mul(side).mul(strength).add(pow(max(color, vec3(0.001)), vec3(0.65)).mul(through))
    const power = lightColor.mul(1 / Math.PI)
    ;(reflectedLight.directDiffuse as Node<'vec3'>).addAssign(power.mul(body))
    ;(reflectedLight.directSpecular as Node<'vec3'>).addAssign(power.mul(gloss).mul(arrives.mul(arrives)).mul(cosL).mul(2.2))
  }

  override indirect(builder: NodeBuilder): void {
    const { sky, shine, short, photo } = this.f
    const { irradiance, iblIrradiance, radiance, reflectedLight } = builder.context as unknown as Record<'irradiance' | 'iblIrradiance' | 'radiance', Node<'vec3'>> & { reflectedLight: { indirectDiffuse: Node<'vec3'> } }
    const color = diffuseColor.rgb as Node<'vec3'>
    // in the light of the photo a visible strand has to look as it was photographed
    const shade = mix(pow(max(sky, 0.001), mix(mix(float(1.15), float(0.75), short), float(0.95), paleness(color))).mul(1.3).add(0.05), smoothSky(sky), photo)
    const gleam = float(1).sub(photo).mul(shine.mul(0.003).add(0.004)).mul(mix(float(1), float(0.4), short)).mul(sky)
    reflectedLight.indirectDiffuse.addAssign(irradiance.add(iblIrradiance).mul(1 / Math.PI).mul(color.mul(clamp(shade, 0, 1))).add(radiance.mul(gleam)))
  }
}

const paleness = (color: Node<'vec3'>) => smoothstep(0.03, 0.3, dot(color, vec3(0.2126, 0.7152, 0.0722)))
const smoothSky = (sky: Node<'float'>) => clamp(sky.mul(1.8).add(0.36), 0, 1)

export class HairMaterial extends MeshStandardNodeMaterial {
  static override get type() {
    return 'HairMaterial'
  }
  fibre: FibreInputs | null = null

  constructor() {
    // surroundings reach a material through this base class; its own shading is replaced below
    super({ roughness: 0.55, metalness: 0 })
    this.side = DoubleSide
  }

  override setupLightingModel(): PhysicalLightingModel {
    if (!this.fibre) throw new Error('HairMaterial needs its fibre inputs')
    // the base class declares its own model as the result, though any lighting model works
    return new FibreModel({ ...this.fibre, tangent: normalize(this.fibre.tangent), out: normalize(this.fibre.out) }) as unknown as PhysicalLightingModel
  }
}
