/**
 * Tens of thousands of strands in one draw call. Every strand is an instance of the same ribbon; its points come
 * from textures, which WebGPU and WebGL 2 both read in the vertex shader. There the strand is carried by head, neck
 * and upper back, moved by its three guides and turned towards the camera.
 */
import { BufferAttribute, Color, DataTexture, FloatType, InstancedBufferGeometry, Matrix4, Mesh, RGBAFormat, Sphere, UnsignedByteType, Vector2, Vector3, type Camera, type Node, type PerspectiveCamera, type Renderer } from 'three/webgpu'
import { attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cross, dot, exp, float, floor, Fn, fract, If, instanceIndex, int, exp2, ivec2, length, log, max, min, mix, modelWorldMatrix, normalize, positionViewDirection, pow, screenCoordinate, screenSize, select, sin, smoothstep, textureLoad, uniform, varyingProperty, vec2, vec3, vec4 } from 'three/tsl'
import { grain } from '@/render/grain'
import type { LightUniforms } from '@/render/lightUniforms'
import { GUIDES, PER_ROW, dullness, type Groomed } from './groom'
import { HairMaterial } from './HairMaterial'
import { HAIR_BONES, LOOSE, ON_TOP } from './skin'
import { POINTS } from './strands'
import type { Tint } from './tint'

/** Strands that throw the shadow, drawn wider. */
const SHADOW = 7000
/**
 * Narrowest ribbon in pixels. The scene is drawn with four samples per pixel on a turned grid, so a ribbon a third of
 * a pixel wide still meets one sample in most rows. What is thinner in truth keeps this width and loses opacity.
 */
const THIN = 0.34
/** How much of the hair's own area is kept when thinner lines are not possible and strands are left out instead. */
const COVER = 1.7
/** Indices of a ribbon with one piece per pair of points, and of one with curved halves between them, stored after it. */
const PLAIN = { start: 0, count: (POINTS - 1) * 6 }
const CURVED = { start: PLAIN.count, count: PLAIN.count * 2 }
/** Metres per pixel below which the corners of a plain ribbon and its missing colours halfway would show, and the least quality that has them. */
const NEAR = 0.0024
const ROUNDED = 0.5

const dataTexture = (data: Float32Array<ArrayBuffer> | Uint8Array<ArrayBuffer>, width: number, height: number) => {
  const map = new DataTexture(data, width, height, RGBAFormat, data instanceof Float32Array ? FloatType : UnsignedByteType)
  map.needsUpdate = true
  return map
}

/** Sheen that tight coils and clipped hair lose, on the scale of `shine`. */
const DULL = 1.4

export class StrandMesh {
  readonly mesh: Mesh<InstancedBufferGeometry, HairMaterial>
  /** Offsets of the guides. Written by the simulation. */
  readonly offsets = dataTexture(new Float32Array(GUIDES * POINTS * 4), POINTS, GUIDES)
  count = 0
  private readonly maps = {
    points: dataTexture(new Float32Array(4), 1, 1),
    colors: dataTexture(new Uint8Array(4), 1, 1),
    before: dataTexture(new Uint8Array(4), 1, 1),
    behind: dataTexture(new Uint8Array(4), 1, 1),
    info: dataTexture(new Float32Array(4), 1, 1),
    links: dataTexture(new Float32Array(4), 1, 1),
  }
  private readonly u = {
    head: uniform(new Matrix4()),
    neck: uniform(new Matrix4()),
    back: uniform(new Matrix4()),
    /** Heights at rest: head, neck, back. */
    levels: uniform(new Vector3(1.6, 1.5, 1.4)),
    thick: uniform(1),
    /** Wider strands stand in for the ones that are left out. */
    widen: uniform(1),
    shine: uniform(0),
    /** 1 for tight coils and clipped hair, which have no sheen. */
    dull: uniform(0),
    moves: uniform(0),
    mean: uniform(0.1),
    hue: uniform(new Vector3(1, 1, 1)),
    cast: uniform(new Vector3(1, 1, 1)),
    even: uniform(0.75),
    paint: uniform(0),
    color: uniform(new Color()),
    tips: uniform(new Color()),
    tipped: uniform(0),
    light: uniform(0),
    grey: uniform(0),
    short: uniform(0),
  }
  private readonly shadowCount = { now: 0 }
  private readonly target = new Vector2()
  private keep = 1
  private part = 1
  private radius = 0.00004
  private readonly middle = new Vector3()
  private readonly eye = new Vector3()

  constructor(light: LightUniforms, name: string) {
    const geometry = new InstancedBufferGeometry()
    const corners: number[] = []
    const index: number[] = []
    for (const step of [1, 0.5]) {
      const first = corners.length / 3
      const last = (POINTS - 1) / step
      for (let j = 0; j <= last; j++) {
        corners.push(-1, j * step, 0, 1, j * step, 0)
        const v = first + j * 2
        if (j < last) index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2)
      }
    }
    geometry.setAttribute('position', new BufferAttribute(Float32Array.from(corners), 3))
    geometry.setIndex(new BufferAttribute(Uint16Array.from(index), 1))
    geometry.setDrawRange(PLAIN.start, PLAIN.count)
    geometry.instanceCount = 0
    geometry.boundingSphere = new Sphere(new Vector3(0, 1.5, 0), 1)
    this.mesh = new Mesh(geometry, this.build(light))
    this.mesh.name = name
    this.u.short.value = name === 'hair' ? 0 : 1
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    // three calls these around the shadow map, where few wide strands are enough
    this.mesh.onBeforeShadow = () => {
      this.shadowCount.now = geometry.instanceCount
      geometry.setDrawRange(PLAIN.start, PLAIN.count)
      geometry.instanceCount = Math.min(geometry.instanceCount, SHADOW)
    }
    this.mesh.onAfterShadow = () => {
      geometry.instanceCount = this.shadowCount.now
    }
    // a still picture is larger than the canvas on screen, so the number of strands is chosen for every drawing
    this.mesh.onBeforeRender = (renderer, _, camera) => {
      const { target } = this
      const into = (renderer as unknown as Renderer).getRenderTarget()
      if (into) target.set(into.width, into.height)
      else (renderer as unknown as Renderer).getDrawingBufferSize(target)
      this.choose(camera, target.y)
    }
  }

  private build(light: LightUniforms): HairMaterial {
    const { maps, u, offsets } = this
    const material = new HairMaterial()
    const vTangent = varyingProperty('vec3', 'hairTangent')
    const vOut = varyingProperty('vec3', 'hairOut')
    const vColor = varyingProperty('vec3', 'hairColor')
    const vBefore = varyingProperty('vec4', 'hairBefore')
    const vBehind = varyingProperty('vec4', 'hairBehind')
    const vLock = varyingProperty('float', 'hairLock')
    const vCover = varyingProperty('float', 'hairCover')
    const corner = attribute('position', 'vec3') as Node<'vec3'>

    // the types do not know that matrices have columns
    const focal = (cameraProjectionMatrix as unknown as { element: (i: number) => Node<'vec4'> }).element(1).y

    const place = (shadow: boolean) =>
      Fn(() => {
        const id = int(instanceIndex)
        const column = id.mod(PER_ROW).toVar()
        const row = id.div(PER_ROW).toVar()
        const j = int(corner.y).toVar()
        const half = corner.y.sub(float(j)).toVar()
        const spot = ivec2(column.mul(POINTS).add(j), row).toVar()
        const point = (by: Node<'int'>) => textureLoad(maps.points, spot.add(ivec2(by, 0)))
        const here = point(int(0)).toVar()
        const info = textureLoad(maps.info, ivec2(column, row)).toVar()
        const from = point(select(j.greaterThan(0), int(-1), int(0))).toVar()
        const to = point(select(j.lessThan(POINTS - 1), int(1), int(0))).toVar()
        const span = to.w.sub(from.w).toVar()
        const way = to.xyz.sub(from.xyz).toVar()
        // halfway between two points a strand follows the curve through its neighbours
        If(half.greaterThan(0), () => {
          const next = point(select(j.lessThan(POINTS - 2), int(2), int(1))).toVar()
          const mid = here.add(to).mul(0.5625).sub(from.add(next).mul(0.0625)).toVar()
          way.assign(to.xyz.sub(here.xyz).mul(2.75).sub(next.xyz.sub(from.xyz).mul(0.25)))
          span.assign(to.w.sub(here.w).mul(2))
          here.assign(vec4(mid.xyz, here.w.add(to.w).mul(0.5)))
        })
        const share = (map: DataTexture) => {
          const value = textureLoad(map, spot).toVar()
          If(half.greaterThan(0), () => {
            value.assign(value.add(textureLoad(map, spot.add(ivec2(1, 0)))).mul(0.5))
          })
          return value
        }
        const along = here.w

        // the rule of skin.ts
        const loose = smoothstep(LOOSE[0], LOOSE[1], along).toVar()
        const back = float(1).sub(smoothstep(u.levels.z, u.levels.y, here.y)).toVar()
        const low = float(1).sub(smoothstep(u.levels.y, u.levels.x, here.y)).toVar()
        const wBack = loose.mul(back).toVar()
        const wNeck = loose.mul(low).mul(float(1).sub(back)).toVar()
        const wHead = float(1).sub(wBack).sub(wNeck)
        const carry = (v: Node<'vec4'>) => u.head.mul(v).xyz.mul(wHead).add(u.neck.mul(v).xyz.mul(wNeck)).add(u.back.mul(v).xyz.mul(wBack))
        const p = carry(vec4(here.xyz, 1)).toVar()
        const axis = carry(vec4(way.add(vec3(0, 1e-7, 0)), 0)).toVar()

        const link = textureLoad(maps.links, ivec2(column, row)).toVar()
        const wa = floor(link.w).div(1000)
        const wb = fract(link.w).div(0.999)
        const wc = max(float(1).sub(wa).sub(wb), 0)
        const f = min(along.mul(info.w), float(POINTS - 1.001)).toVar()
        const k = int(f).toVar()
        const t = f.sub(float(k))
        const g = [int(link.x.add(0.5)), int(link.y.add(0.5)), int(link.z.add(0.5))]
        const at = (i: Node<'int'>) =>
          textureLoad(offsets, ivec2(i, g[0])).xyz.mul(wa).add(textureLoad(offsets, ivec2(i, g[1])).xyz.mul(wb)).add(textureLoad(offsets, ivec2(i, g[2])).xyz.mul(wc))
        const d0 = at(k).toVar()
        const d1 = at(k.add(1)).toVar()
        p.addAssign(mix(d0, d1, t).mul(u.moves))
        axis.addAssign(d1.sub(d0).mul(info.w).mul(span).mul(u.moves))

        const world = modelWorldMatrix.mul(vec4(p, 1)).xyz.toVar()
        const line = normalize(modelWorldMatrix.mul(vec4(axis, 0)).xyz).toVar()
        const left = info.y.sub(along)
        // ends taper to nothing, and hairs come out of the skin thinner than they are further on
        const taper = smoothstep(0, min(info.y.mul(0.35), 0.03).add(0.002), left).mul(smoothstep(-0.0015, 0.004, along.add(info.y.mul(0.02))).mul(0.5).add(0.5))
        const radius = info.x.mul(u.thick).mul(mix(float(0.75), float(1.25), info.z)).mul(taper).toVar()
        if (shadow) {
          const eye = cameraPosition.sub(world)
          return p.add(cross(line, normalize(eye)).mul(corner.x).mul(max(radius.mul(4), 0.0006)))
        }
        const eye = cameraPosition.sub(world).toVar()
        const distance = length(eye).toVar()
        const pixel = distance.mul(2).div(focal.mul(screenSize.y))
        const full = radius.mul(u.widen)
        const wide = max(full, pixel.mul(THIN / 2)).toVar()
        vLock.assign(fract(link.x.mul(0.618).add(link.y.mul(0.377))))
        vCover.assign(full.div(wide))

        const before = share(maps.before)
        const behind = share(maps.behind)
        vBefore.assign(before)
        vBehind.assign(vec4(behind.xyz, info.z))
        const open = before.xyz.sub(behind.xyz).add(vec3(0, 0.02, 0.0001))
        const outward = carry(vec4(open, 0))
        vOut.assign(cameraViewMatrix.mul(vec4(modelWorldMatrix.mul(vec4(outward, 0)).xyz, 0)).xyz)
        vTangent.assign(cameraViewMatrix.mul(vec4(line, 0)).xyz)

        // colour: the twin of tint.ts
        const raw = textureLoad(maps.colors, ivec2(spot.x.mul(2).add(int(half.mul(2))), row)).toVar()
        const measured = raw.xyz.mul(raw.xyz).toVar()
        // the photo has its own light in its colours; other light finds the hair as it is by itself, without the coloured patches
        // that come from dividing by a light which was measured without one of its colours on some side
        const plain = measured.mul(exp2(behind.w.mul(255).sub(128).div(32))).mul(u.cast).toVar()
        const base = mix(mix(plain, u.hue.mul(dot(plain, vec3(0.2126, 0.7152, 0.0722))), u.even), measured, light.photo).toVar()
        const lum = dot(base, vec3(0.2126, 0.7152, 0.0722))
        const vary = pow(max(lum.div(u.mean), 0.02), 0.75).clamp(0.25, 3)
        const end = smoothstep(0.35, 0.95, raw.w.add(info.z.sub(0.5).mul(0.25))).mul(u.tipped)
        const painted = mix(mix(base, u.color.rgb.mul(vary), u.paint), u.tips.rgb.mul(vary), end).toVar()
        const lock = fract(info.z.mul(57.31))
        const streak = select(lock.lessThan(u.light.mul(0.6)), smoothstep(0.02, 0.3, raw.w), 0)
        const bright = max(dot(painted, vec3(0.2126, 0.7152, 0.0722)), 0.004)
        const lifted = mix(painted, painted.div(bright).mul(vec3(1.05, 1, 0.86)).mul(min(bright.mul(3.2).add(0.07), 0.62)), streak.mul(0.85))
        const silver = select(fract(info.z.mul(91.17)).lessThan(u.grey), float(1), u.grey.mul(0.25))
        vColor.assign(mix(lifted, vec3(0.5, 0.5, 0.51).mul(mix(float(0.7), float(1.1), lock)), silver))
        // cloth creases and moves with the arms, hair does not. Below the chin hair is drawn a little nearer along its line of
        // sight, which changes nothing in the picture but lets it lie on top of cloth that it would sink into
        const nearer = loose.mul(low).mul(ON_TOP).toVar()
        const size = float(1).sub(nearer.div(distance))
        return p.add(eye.div(distance).mul(nearer)).add(cross(line, eye.div(distance)).mul(corner.x).mul(wide).mul(size))
      })()

    material.positionNode = place(false)
    material.castShadowPositionNode = place(true)
    material.colorNode = vec4(vColor, 1)
    // Which pixels a faint hair leaves out changes with every exposure, so that their mean is smooth
    const dice = fract(sin(dot(screenCoordinate.xy.add(vec2(grain.mul(5.31), grain.mul(3.17))), vec2(12.9898, 78.233)).add(vBehind.w.mul(37.7))).mul(43758.5453))
    material.maskNode = vCover.greaterThan(dice)
    material.maskShadowNode = float(1).greaterThan(0)
    // between two locks the inside of the hair behind them shows. It gets the light of the side it is seen from
    const outward = normalize(vOut).toVar()
    const seen = normalize(outward.sub(positionViewDirection.mul(min(dot(outward, positionViewDirection), 0).mul(1.6))))
    material.normalNode = seen
    const toRest = (d: Node<'vec3'>) => {
      // light is looked up as if the head were at rest
      const world = vec4(d, 0).mul(cameraViewMatrix).xyz
      return vec4(world, 0).mul(u.head).xyz
    }
    material.fibre = {
      tangent: vTangent,
      out: seen,
      open: (direction) => {
        const d = toRest(direction).toVar()
        const w = d.mul(d)
        // Depth of hair in front of a point along each axis. Light that comes at a slant leaves a hanging lock through its front and does
        // not have to follow it all the way up to the crown, so the shallow axis counts most
        const pick = (a: Node<'float'>, b: Node<'float'>, s: Node<'float'>) => max(log(max(select(s.greaterThan(0), a, b), 0.003)).negate(), 0.01)
        const ways = w.x.div(pick(vBefore.x, vBehind.x, d.x)).add(w.y.div(pick(vBefore.y, vBehind.y, d.y))).add(w.z.div(pick(vBefore.z, vBehind.z, d.z)))
        return exp(mix(float(-0.7), float(-1), u.short).div(max(ways, 0.0001)))
      },
      sky: smoothstep(0.02, 0.55, vBefore.w),
      shine: u.shine.sub(u.dull.mul(DULL)),
      own: vBehind.w,
      lock: vLock,
      short: u.short,
      photo: light.photo,
    }
    return material
  }

  /** Shows new hair, or a share of it. Buffers belong to the mesh from now on. */
  set(hair: Groomed, share = 1): void {
    this.part = share
    const { maps, mesh, u } = this
    const wide = PER_ROW * POINTS
    const put = (map: DataTexture, data: Float32Array<ArrayBuffer> | Uint8Array<ArrayBuffer>, width: number) => {
      // a texture keeps its size on the graphics card, so another size needs a fresh one
      if (map.image.width !== width || map.image.height !== hair.rows) map.dispose()
      map.image = { data, width, height: hair.rows }
      map.needsUpdate = true
    }
    put(maps.points, hair.points, wide)
    put(maps.colors, hair.colors, wide * 2)
    put(maps.before, hair.before, wide)
    put(maps.behind, hair.behind, wide)
    put(maps.info, hair.info, PER_ROW)
    put(maps.links, hair.links, PER_ROW)
    u.levels.value.set(hair.levels.head, hair.levels.neck, hair.levels.back)
    u.mean.value = Math.max(0.002, hair.mean)
    u.hue.value.set(...hair.hue)
    u.cast.value.set(...hair.cast)
    u.even.value = hair.even
    u.dull.value = dullness(hair.points, hair.count)
    this.count = hair.count
    let sum = 0
    for (let i = 0; i < hair.count; i++) sum += hair.info[i * 4]
    this.radius = sum / Math.max(1, hair.count)
    this.middle.set(...hair.center)
    mesh.geometry.boundingSphere!.set(this.middle, hair.reach + 0.1)
    mesh.visible = hair.count > 0
    ;(this.offsets.image.data as Float32Array).fill(0)
    this.offsets.needsUpdate = true
  }

  clear(): void {
    this.count = 0
    this.mesh.visible = false
  }

  setTint(tint: Tint, thickness: number, shine: number): void {
    const { u } = this
    u.paint.value = tint.color ? 1 : 0
    if (tint.color) u.color.value.setRGB(...tint.color)
    u.tipped.value = tint.tips ? 1 : 0
    if (tint.tips) u.tips.value.setRGB(...tint.tips)
    u.light.value = tint.highlights
    u.grey.value = tint.grey
    u.thick.value = 1.9 ** thickness
    u.shine.value = shine
  }

  /** `offsets` are null when the simulation is off. */
  setOffsets(offsets: Float32Array | null): void {
    this.u.moves.value = offsets ? 1 : 0
    if (!offsets) return
    ;(this.offsets.image.data as Float32Array).set(offsets)
    this.offsets.needsUpdate = true
  }

  /** Share of the strands that the quality level draws. */
  setKeep(keep: number): void {
    this.keep = keep
  }

  /** Follows the skeleton. */
  update(skin: Float32Array): void {
    const { u } = this
    if (!this.count) return
    const [head, neck, back] = HAIR_BONES
    u.head.value.fromArray(skin, head * 16)
    u.neck.value.fromArray(skin, neck * 16)
    u.back.value.fromArray(skin, back * 16)
  }

  /** Draws fewer strands when they would only cover each other's pixels. */
  private choose(camera: Camera, height: number): void {
    const { u, mesh, middle, eye } = this
    eye.copy(middle).applyMatrix4(u.head.value).applyMatrix4(mesh.matrixWorld)
    const lens = camera as PerspectiveCamera
    const pixel = (eye.distanceTo(lens.position) * 2) / (lens.projectionMatrix.elements[5] * Math.max(1, height))
    const thick = this.radius * u.thick.value
    const share = Math.min(1, Math.max(0.2, (COVER * thick) / Math.max(thick, (pixel * THIN) / 2)))
    mesh.geometry.instanceCount = Math.round(this.count * Math.min(1, (share * this.keep) / this.part))
    // the strands that are drawn stand for all of them
    const { start, count } = this.keep >= ROUNDED && pixel < NEAR ? CURVED : PLAIN
    mesh.geometry.setDrawRange(start, count)
    u.widen.value = Math.min(6, Math.max(1, this.count / this.part / Math.max(1, mesh.geometry.instanceCount)))
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.offsets.dispose()
    for (const map of Object.values(this.maps)) map.dispose()
  }
}
