import { CircleGeometry, Group, Mesh, MeshBasicNodeMaterial, ShadowNodeMaterial, Vector2, Vector3, Vector4, type Light, type Node } from 'three/webgpu'
import { clamp, dot, float, length, lights, max, mix, positionWorld, smoothstep, sqrt, uniform, uniformArray, vec3, vec4 } from 'three/tsl'

/** Limbs that can shade the floor: feet, calves, thighs, trunk, arms and head. */
export const CAPSULES = 16

/**
 * The floor is invisible except for what the avatar does to it: the shadow of the main light, and the soft
 * darkness where feet touch the ground, which is worked out from capsules instead of an extra render pass.
 */
export class Floor {
  readonly group = new Group()
  private readonly ends = Array.from({ length: CAPSULES * 2 }, () => new Vector4(0, 10, 0, 0.001))
  private readonly strength = uniform(0.85)
  private readonly cast: ShadowNodeMaterial
  private readonly castStrength = uniform(0.4)
  /** Where the avatar stands, for shadows that get weaker with the height of what casts them. */
  private readonly feet = uniform(new Vector2())
  private readonly geometry = new CircleGeometry(3, 64).rotateX(-Math.PI / 2)
  private readonly contact: MeshBasicNodeMaterial
  private readonly mapCentre = uniform(new Vector3())
  private readonly mapAxis = uniform(new Vector3(0, 1, 0))
  private readonly mapRadius = uniform(1)

  /** `key` is the only light whose shadow the floor shows; more than one looks like a stadium. */
  constructor(shade: Node<'vec3'>, key: Light) {
    const p = positionWorld
    const near = float(1).sub(smoothstep(1.5, 2.9, length(p.xz)))
    const data = uniformArray(this.ends, 'vec4')
    let open: Node<'float'> = float(1)
    for (let i = 0; i < CAPSULES; i++) {
      const a = data.element(i * 2) as unknown as Node<'vec4'>
      const b = data.element(i * 2 + 1) as unknown as Node<'vec4'>
      const ab = b.xyz.sub(a.xyz)
      // nearest point of the limb seen from the floor, a little towards its lower end
      const t = clamp(dot(p.sub(a.xyz), ab).div(max(dot(ab, ab), float(1e-6))), 0, 1)
      const c = a.xyz.add(ab.mul(t))
      const r = mix(a.w, b.w, t)
      const d = c.sub(p)
      const l2 = max(dot(d, d), float(1e-6))
      const l = sqrt(l2)
      // share of the sky that a ball of this size hides from a horizontal surface
      const hidden = clamp(d.y.div(l), 0, 1).mul(clamp(r.mul(r).div(l2), 0, 1))
      open = open.mul(float(1).sub(clamp(hidden, 0, 0.96)))
    }
    this.contact = new MeshBasicNodeMaterial({ name: 'Contact shadow', transparent: true, depthWrite: false })
    this.contact.colorNode = vec4(vec3(shade), 1)
    this.contact.opacityNode = float(1).sub(open).mul(this.strength).mul(near)
    this.cast = new ShadowNodeMaterial({ name: 'Cast shadow', transparent: true, depthWrite: false })
    this.cast.colorNode = vec4(vec3(shade), 1)
    // what lies above the shadow map casts nothing: fade out before that shows as a straight cut
    const off = p.sub(this.mapCentre)
    const inMap = float(1).sub(smoothstep(0.55, 0.95, length(off.sub(this.mapAxis.mul(dot(off, this.mapAxis)))).div(this.mapRadius)))
    this.cast.opacityNode = this.castStrength.mul(float(1).sub(smoothstep(0.1, 1.45, length(p.xz.sub(this.feet))))).mul(inMap)
    this.cast.lightsNode = lights([key])
    const low = new Mesh(this.geometry, this.contact)
    const high = new Mesh(this.geometry, this.cast)
    low.renderOrder = -2
    high.renderOrder = -1
    high.receiveShadow = true
    for (const mesh of [low, high]) mesh.frustumCulled = false
    high.position.y = 0.0004
    this.group.add(low, high)
    this.group.name = 'Floor'
  }

  /** Eight numbers per limb: two ends (xyz, metres) with their radii. Missing limbs go far away. */
  setCapsules(values: Float32Array): void {
    for (let i = 0; i < this.ends.length; i++) {
      if (i * 4 + 3 < values.length) this.ends[i].fromArray(values, i * 4)
      else this.ends[i].set(0, 10, 0, 0.001)
    }
    // the first two limbs are the feet
    this.feet.value.set((values[0] + values[8]) / 2, (values[2] + values[10]) / 2)
  }

  /** The part of the room that the shadow map covers. */
  setMap(centre: Vector3, axis: Vector3, radius: number): void {
    this.mapCentre.value.copy(centre)
    this.mapAxis.value.copy(axis)
    this.mapRadius.value = radius
  }

  setLight(cast: number, contact: number): void {
    this.castStrength.value = cast
    this.strength.value = contact
  }

  dispose(): void {
    this.geometry.dispose()
    this.contact.dispose()
    this.cast.dispose()
  }
}
