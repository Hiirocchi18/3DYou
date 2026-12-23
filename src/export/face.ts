/** The face for a file: skin, eyes, teeth, lashes and brows, and how each of the 52 face units moves them. */
import { BufferAttribute, BufferGeometry, Mesh, type Object3D } from 'three/webgpu'
import type { AvatarSpec } from '@/avatar/spec'
import type { Scan } from '@/avatar/types'
import { averageShape, type BodyModel, type Expression } from '@/body/BodyModel'
import { sight } from '@/body/eyes'
import { BONE } from '@/body/skeleton'
import { FACE_UNITS, type FaceUnit } from '@/body/sliders'
import { BodySurface } from '@/render/BodySurface'
import { eyeGeometry } from '@/render/eyes'
import { HeadParts } from '@/render/HeadParts'
import type { Stage } from '@/render'
import type { ModelMesh, Morph } from './model'

/** Eye turn of a "look" unit at full strength, in radians. The stage moves the lids by the same measure. */
const LOOK = 0.62
/** Moves smaller than this many metres are left out. */
const STILL = 0.00004
/** Lashes on the stage are never thinner than a pixel. In a file they have to be a little thicker than in life. */
const LASHES = 1.35
/** Share of the picture of an eye given to a direction: the iris gets more than its part. */
const spread = (angle: number) => 0.49 * Math.min(1, angle / 1.93) ** 0.6

export type PartName = 'teeth' | 'tongue' | 'lashes' | 'eye shade' | 'brows'

/** One mesh of the head at rest with its movements. */
export interface HeadPart extends Omit<ModelMesh, 'material' | 'expression'> {
  /** The mesh that has the shader, for baking. */
  source: Mesh
}

export interface Look {
  face: Expression
  gaze: { yaw: number; pitch: number }
  blink: [number, number]
}

/** Gives other work a turn. */
export const breathe = () => new Promise<void>((resolve) => setTimeout(resolve))

const copy = (geometry: BufferGeometry, name: string) => (geometry.attributes[name].array as Float32Array).slice()

/** The stage's own face parts, set up once more beside the stage, so that trying out expressions shows nowhere. */
export class FaceRig {
  readonly surface: BodySurface
  private readonly head: HeadParts
  private readonly meshes = new Map<string, Mesh[]>()
  /** Eyeballs of radius 1 with texture coordinates; both mirror each other. */
  readonly ball: BufferGeometry
  /** What the face shows when no unit is tried out. */
  private still: Look = { face: {}, gaze: { yaw: 0, pitch: 0 }, blink: [0, 0] }

  constructor(stage: Stage, model: BodyModel, base: Float32Array, spec: AvatarSpec, scan: Scan | null, browShape: number | null, browTone: [number, number, number]) {
    this.surface = new BodySurface(model)
    // the body of the stage, whatever it was made from
    const plain = averageShape()
    const rest = model.shape(plain)
    const residual = base.map((x, i) => x - rest[i])
    this.surface.setShape(plain, residual, {})
    this.head = new HeadParts(model, this.surface, stage.assets.head, stage.light)
    this.head.setScan(scan)
    this.head.setLook(spec, browTone)
    this.head.setBrows(browShape)
    this.head.setBody(this.surface.rest)
    this.head.group.traverse((o: Object3D) => {
      if (o instanceof Mesh) this.meshes.set(o.name, [...(this.meshes.get(o.name) ?? []), o])
    })
    this.ball = this.makeBall()
    this.show(null)
  }

  private makeBall(): BufferGeometry {
    const geometry = eyeGeometry(28, 48)
    const p = geometry.attributes.position
    const uvs = new Float32Array(p.count * 2)
    for (let i = 0; i < p.count; i++) {
      const across = Math.hypot(p.getX(i), p.getY(i))
      const r = spread(Math.atan2(across, p.getZ(i))) / (across || 1)
      uvs[i * 2] = 0.5 + p.getX(i) * r
      uvs[i * 2 + 1] = 0.5 + p.getY(i) * r
    }
    geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
    return geometry
  }

  /** Shows one unit at full strength, or the resting face. */
  private show(unit: FaceUnit | null): void {
    if (!unit) {
      this.surface.express(this.still.face, sight(this.still.gaze.yaw, this.still.gaze.pitch))
      this.head.update(this.still.gaze, this.still.blink)
      return
    }
    const face: Expression = { [unit]: 1 }
    const gaze = { yaw: 0, pitch: 0 }
    if (unit.startsWith('eyeLook')) {
      const side = unit.endsWith('Left') ? 'Left' : 'Right'
      if (unit.startsWith('eyeLookUp')) {
        gaze.pitch = LOOK
        // the same help for the upper lid as on the stage
        face[`eyeWide${side}`] = LOOK * 1.3
      } else if (unit.startsWith('eyeLookDown')) gaze.pitch = -LOOK
      else gaze.yaw = (unit === 'eyeLookOutLeft' || unit === 'eyeLookInRight' ? 1 : -1) * LOOK
    }
    this.surface.express(face, sight(gaze.yaw, gaze.pitch))
    this.head.update(gaze, [face.eyeBlinkLeft ?? 0, face.eyeBlinkRight ?? 0])
  }

  source(name: string, index = 0): Mesh {
    const mesh = this.meshes.get(name)?.[index]
    if (!mesh) throw new Error(`The face has no part called "${name}"`)
    return mesh
  }

  /** Mouth open, so that the shaders of teeth and tongue show them as they are when one can see them. */
  async open<T>(work: () => Promise<T>): Promise<T> {
    this.show('jawOpen')
    try {
      return await work()
    } finally {
      this.show(null)
    }
  }

  /** Keeps an expression instead of the resting face, for files without movement. */
  hold(look: Look): void {
    this.still = look
    this.show(null)
  }

  /** Linear colour of the lashes. */
  get lashTone(): [number, number, number] {
    const { r, g, b } = this.head['lashes'].color.value
    return [r, g, b]
  }

  private eyePositions(side: number): { positions: Float32Array; normals: Float32Array } {
    const e = this.source('eye', side).matrix.elements
    const p = this.ball.attributes.position.array
    const n = this.ball.attributes.normal.array
    const positions = new Float32Array(p.length)
    const normals = new Float32Array(p.length)
    const size = Math.hypot(e[0], e[1], e[2])
    for (let i = 0; i < p.length; i += 3)
      for (let c = 0; c < 3; c++) {
        positions[i + c] = e[c] * p[i] + e[4 + c] * p[i + 1] + e[8 + c] * p[i + 2] + e[12 + c]
        normals[i + c] = (e[c] * n[i] + e[4 + c] * n[i + 1] + e[8 + c] * n[i + 2]) / size
      }
    return { positions, normals }
  }

  private lashPositions(): Float32Array {
    const { geometry } = this.source('lashes')
    const out = copy(geometry, 'position')
    const n = geometry.attributes.normal.array
    const radius = geometry.attributes.uv.array
    for (let i = 0; i < out.length; i++) out[i] += n[i] * radius[Math.floor(i / 3) * 2] * (LASHES - 1)
    return out
  }

  /** What can move, right now. */
  private state(brows: number | null) {
    const moving = this.surface.topology.movingCorners * 3
    const eyes = [this.eyePositions(0), this.eyePositions(1)]
    const bound = (name: string, index = 0) => {
      const { geometry } = this.source(name, index)
      return { positions: copy(geometry, 'position'), normals: copy(geometry, 'normal') }
    }
    return {
      skin: { positions: this.surface.positions.slice(0, moving), normals: this.surface.normals.slice(0, moving) },
      eyes: { positions: join(eyes.map((e) => e.positions)), normals: join(eyes.map((e) => e.normals)) },
      teeth: bound('teeth'),
      tongue: bound('tongue'),
      lashes: { positions: this.lashPositions(), normals: null },
      'eye shade': { positions: bound('eye shade').positions, normals: null },
      ...(brows === null ? {} : { brows: bound('brows', brows) }),
    } satisfies Record<string, { positions: Float32Array; normals: Float32Array | null }>
  }

  /**
   * Skin offsets and head parts with all their movements. The resting face is shown again at the end.
   * `units` may be empty for files without movement.
   */
  async collect(units: readonly FaceUnit[], brows: number | null, onStep: (share: number) => void, signal?: AbortSignal) {
    this.show(null)
    const rest = this.state(brows)
    const names = Object.keys(rest) as (keyof typeof rest)[]
    const morphs = Object.fromEntries(names.map((name) => [name, [] as Morph[]])) as Record<string, Morph[]>
    let turn = 0
    for (const unit of units) {
      this.show(unit)
      const now = this.state(brows)
      // a glance to one side belongs to one eye
      if (unit.startsWith('eyeLook')) {
        const half = now.eyes.positions.length / 2
        const other = unit.endsWith('Left') ? half : 0
        for (const key of ['positions', 'normals'] as const) now.eyes[key].set(rest.eyes[key].subarray(other, other + half), other)
      }
      for (const name of names) {
        const [before, after] = [rest[name], now[name]]
        if (before && after) morphs[name].push(difference(unit, before, after))
      }
      onStep(++turn / units.length)
      if (turn % 3 === 0) {
        await breathe()
        signal?.throwIfAborted()
      }
    }
    this.show(null)
    const part = (name: keyof typeof rest, source: Mesh, uvs: Float32Array | null, indices: Uint32Array): HeadPart => {
      const { positions, normals } = rest[name]!
      const n = positions.length / 3
      return {
        name, source, positions, normals: normals ?? copy(source.geometry, 'normal'), uvs, colors: null, indices,
        bones: Uint16Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : BONE.head)),
        weights: Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)),
        morphs: morphs[name].some((m) => m.index.length) ? morphs[name] : [],
      }
    }
    const simple = (name: 'teeth' | 'tongue' | 'lashes' | 'eye shade' | 'brows', index = 0) => {
      const source = this.source(name, index)
      return part(name, source, name === 'lashes' ? null : copy(source.geometry, 'uv'), Uint32Array.from(source.geometry.index!.array))
    }
    return { skin: morphs.skin, eyes: part('eyes', this.source('eye'), this.eyeUvs(), this.eyeIndices()), teeth: simple('teeth'), tongue: simple('tongue'), lashes: simple('lashes'), shade: simple('eye shade'), brows: brows === null ? null : simple('brows', brows) }
  }

  /** The right eye uses the picture of the left one, mirrored, so that the inner corners match. */
  private eyeUvs(): Float32Array {
    const left = this.ball.attributes.uv.array as Float32Array
    return join([left, left.map((x, i) => (i % 2 ? x : 1 - x))])
  }

  private eyeIndices(): Uint32Array {
    const one = this.ball.index!.array
    const n = this.ball.attributes.position.count
    return Uint32Array.from({ length: one.length * 2 }, (_, i) => (i < one.length ? one[i] : one[i - one.length] + n))
  }

  dispose(): void {
    this.ball.dispose()
    this.head.dispose()
  }
}

function join(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** Only the vertices that move, with how far they do. */
function difference(unit: string, before: { positions: Float32Array; normals: Float32Array | null }, after: { positions: Float32Array; normals: Float32Array | null }): Morph {
  const index: number[] = []
  const [p, q, n, m] = [before.positions, after.positions, before.normals, after.normals]
  for (let i = 0; i < p.length; i += 3) {
    const far = Math.max(Math.abs(q[i] - p[i]), Math.abs(q[i + 1] - p[i + 1]), Math.abs(q[i + 2] - p[i + 2]))
    // light changes with the normal even where the skin hardly moves
    const tilt = n && m ? Math.max(Math.abs(m[i] - n[i]), Math.abs(m[i + 1] - n[i + 1]), Math.abs(m[i + 2] - n[i + 2])) : 0
    if (far > STILL || tilt > 0.02) index.push(i / 3)
  }
  const pick = (a: Float32Array, b: Float32Array) => Float32Array.from({ length: index.length * 3 }, (_, k) => {
    const i = index[Math.floor(k / 3)] * 3 + (k % 3)
    return b[i] - a[i]
  })
  return { unit, index: Uint32Array.from(index), positions: pick(p, q), normals: n && m ? pick(n, m) : null }
}

/** Every unit of the face, in the order files list them. */
export const UNITS = FACE_UNITS
