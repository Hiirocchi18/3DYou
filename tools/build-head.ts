/**
 * Builds public/assets/head/: teeth, tongue and brow cards bound to the base mesh, the eyelid loops, and
 * masks in texture space (thickness, occlusion, lips, lids, scalp and more) that drive the skin shader.
 * All sources are CC0 MakeHuman system assets. Run: npx tsx --tsconfig tsconfig.test.json tools/build-head.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from 'three/webgpu'
import { MeshBVH } from 'three-mesh-bvh'
import { averageShape, BodyModel, SKIN_VERTS } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { BONE, makeRig, SIDES } from '@/body/skeleton'
import { RenderSurface } from '@/body/surface'
import { buildAdjacency, smoothValues, vertexNormals } from '@/core/mesh'
import { smoothstep } from '@/core/linalg'
import { readPack, writePack, type PackArray } from '@/core/pack'
import { rasterUv } from '@/core/raster'
import { len, rotate, sub, type Vec3 } from '@/core/vec'
import { MASK_PLANES, MASK_SIZE, type HeadPackData, type MaskPlane } from '@/render/headPack'
import { ImageCoder, type Pixels } from './lib/browser'
import { SOURCES } from './lib/makehuman'
import { fitClo, readClo, readCloMesh } from './lib/mhclo'

const OUT = 'public/assets/head'
const ASSETS = `${SOURCES}/makehuman-assets`
mkdirSync(OUT, { recursive: true })
const model = new BodyModel(await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))))
const base = model.shape(averageShape())
const joints = model.joints(base)
const surface = new RenderSurface(model.quads, SKIN_VERTS, { bones: model.skinBones, weights: model.skinWeights }, { quads: model.uvQuads, uvs: model.uvs })
const fine = surface.points(base)
const normals = vertexNormals(fine, surface.pointTris)
const arrays: Record<string, PackArray> = {}
const coder = await ImageCoder.open()
/** Texture position of each base vertex on the face island (a vertex on a seam has several). */
const faceUv = new Map<number, [number, number]>()
model.uvQuads.forEach((t, i) => {
  const u = model.uvs[t * 2]
  const v = model.uvs[t * 2 + 1]
  if (u > 0.64 && v > 0.149 && v < 0.82) faceUv.set(model.quads[i], [u, v])
})

// --- accessories ---
const parts: HeadPackData['parts'] = {}
function addPart(id: string, path: string, reshape?: (points: Float64Array, faces: number[][]) => void) {
  const clo = readClo(path)
  if (!clo.notes.some((n) => /CC0/i.test(n))) throw new Error(`${path} does not state its licence`)
  const mesh = readCloMesh(clo)
  if (reshape) {
    const before = fitClo(clo, base, base, 10)
    const after = before.slice()
    reshape(after, [...mesh.groups.values()].flatMap((g) => g.faces))
    // offsets count in decimetres of the body the part was made for
    clo.scale.forEach((axis, c) => {
      const k = axis ? Math.abs(base[axis.a * 3 + c] - base[axis.b * 3 + c]) / axis.size : 0.1
      for (let i = c; i < after.length; i += 3) clo.offsets[i] += (after[i] - before[i]) / k
    })
  }
  const wedge = new Map<string, number>()
  const vertex: number[] = []
  const uvs: number[] = []
  const tris: number[] = []
  for (const group of mesh.groups.values())
    group.faces.forEach((face, f) => {
      const corner = face.map((v, k) => {
        const key = `${v}/${group.uvs[f][k]}`
        let i = wedge.get(key)
        if (i === undefined) {
          i = vertex.length
          wedge.set(key, i)
          vertex.push(v)
          uvs.push(mesh.uvs[group.uvs[f][k] * 2], mesh.uvs[group.uvs[f][k] * 2 + 1])
        }
        return i
      })
      for (let k = 2; k < corner.length; k++) tris.push(corner[0], corner[k - 1], corner[k])
    })
  const pick = (list: number[]) => vertex.flatMap((v) => [list[v * 3], list[v * 3 + 1], list[v * 3 + 2]])
  parts[id] = { scale: clo.scale.map((s) => s && { a: s.a, b: s.b, size: s.size / 10 }) as HeadPackData['parts'][string]['scale'] }
  arrays[`${id}.ids`] = Uint16Array.from(pick(clo.ids))
  arrays[`${id}.weights`] = Float32Array.from(pick(clo.weights))
  arrays[`${id}.offsets`] = Float32Array.from(pick(clo.offsets), (x) => x / 10)
  arrays[`${id}.uvs`] = Float32Array.from(uvs)
  arrays[`${id}.tris`] = Uint16Array.from(tris)
  console.log(id, vertex.length, 'vertices', tris.length / 3, 'triangles')
}

/**
 * The library's front teeth show 6 mm of crown, real ones about 10. Teeth grow from their roots, further at the
 * front, and the edge of the gum steps back a little. Both rows move down until the upper one ends below the lip.
 */
function naturalTeeth(points: Float64Array, faces: number[][]): void {
  const piece = Array.from({ length: points.length / 3 }, (_, i) => i)
  const root = (i: number): number => (piece[i] === i ? i : (piece[i] = root(piece[i])))
  for (const face of faces) for (const v of face) piece[root(v)] = root(face[0])
  const pieces = new Map<number, number[]>()
  piece.forEach((_, v) => pieces.set(root(v), [...(pieces.get(root(v)) ?? []), v]))
  const ordered = [...pieces.values()].sort((a, b) => b.length - a.length)
  const y = (v: number) => points[v * 3 + 1]
  const z = (v: number) => points[v * 3 + 2]
  const teeth = ordered.slice(1).map((list) => {
    const high = Math.max(...list.map(y))
    const low = Math.min(...list.map(y))
    return { list, high, low, front: Math.max(...list.map(z)), x: list.reduce((s, v) => s + points[v * 3], 0) / list.length, upper: false }
  })
  // teeth of both jaws stand in pairs one above the other
  for (const t of teeth) {
    const partner = teeth.filter((o) => Math.abs(o.x - t.x) < 0.006 && Math.abs(o.front - t.front) < 0.006 && o !== t).sort((a, b) => Math.abs(b.high - t.high) - Math.abs(a.high - t.high))[0]
    t.upper = !partner || t.high > partner.high
  }
  if (teeth.length !== 32 || teeth.filter((t) => t.upper).length !== 16) throw new Error('The teeth are not what they were')
  const foremost = Math.max(...teeth.map((t) => t.front))
  const share = (front: number) => 1 - smoothstep(0.004, 0.028, foremost - front)
  for (const v of ordered[0]) {
    let near = teeth[0]
    let least = Infinity
    for (const t of teeth) for (const o of t.list) {
      const d = Math.hypot(points[v * 3] - points[o * 3], y(v) - y(o), z(v) - z(o))
      if (d < least) [least, near] = [d, t]
    }
    // only the edge that lies on a crown
    points[v * 3 + 1] += (near.upper ? 0.0016 : -0.0013) * share(near.front) * (1 - smoothstep(0.0015, 0.006, least))
  }
  for (const t of teeth) {
    const longer = 1 + (t.upper ? 0.25 : 0.06) * share(t.front)
    const from = t.upper ? t.high : t.low
    for (const v of t.list) points[v * 3 + 1] = from + (y(v) - from) * longer
  }
  for (let v = 0; v < points.length / 3; v++) points[v * 3 + 1] -= 0.0028
}
addPart('teeth', `${ASSETS}/teeth/teeth_base/teeth_base.mhclo`, naturalTeeth)
addPart('tongue', `${ASSETS}/tongue/tongue01/tongue01.mhclo`)
const BROWS: [string, string][] = [
  ['001', 'Soft arch'],
  ['002', 'Defined arch'],
  ['004', 'Straight'],
  ['008', 'Full'],
  ['010', 'Curved'],
  ['012', 'Natural'],
]
const brows = BROWS.map(([n, label], i) => {
  addPart(`brow-${i + 1}`, `${ASSETS}/eyebrows/eyebrow${n}/eyebrow${n}.mhclo`)
  return { id: `brow-${i + 1}`, label }
})

// opaque pictures only: brows become a grey atlas of their coverage
const CELL = 512
const atlas: Pixels = { width: CELL * 3, height: CELL * 2, data: new Uint8ClampedArray(CELL * CELL * 6 * 4).fill(255) }
for (let i = 0; i < BROWS.length; i++) {
  const image = await coder.read(`${ASSETS}/eyebrows/eyebrow${BROWS[i][0]}/eyebrow${BROWS[i][0]}.png`)
  for (let y = 0; y < CELL; y++)
    for (let x = 0; x < CELL; x++) {
      const at = ((Math.floor(i / 3) * CELL + y) * atlas.width + (i % 3) * CELL + x) * 4
      atlas.data.fill(image.data[(y * CELL + x) * 4 + 3], at, at + 3)
    }
}
writeFileSync(`${OUT}/brows.webp`, await coder.webp(atlas, 0.9))
const opaque = (image: Pixels, r: number, g: number, b: number) => {
  for (let i = 0; i < image.data.length; i += 4) {
    if (image.data[i + 3] < 128) image.data.set([r, g, b], i)
    image.data[i + 3] = 255
  }
  return image
}
writeFileSync(`${OUT}/teeth.webp`, await coder.webp(opaque(await coder.read(`${ASSETS}/teeth/teeth_base/teeth.png`, 1024), 190, 180, 165), 0.86))
writeFileSync(`${OUT}/tongue.webp`, await coder.webp(opaque(await coder.read(`${ASSETS}/tongue/tongue01/tongue01_diffuse.png`, 512), 190, 100, 100), 0.86))

// --- eyelid loops: the texture seam inside the socket, then the edge loops outside of it ---
const EYE_RINGS = 6
const Q = model.quads
const inSocket = (q: number) => {
  const u = model.uvs[model.uvQuads[q * 4] * 2]
  const v = model.uvs[model.uvQuads[q * 4] * 2 + 1]
  return u < 0.155 && v > 0.54 && v < 0.64
}
const edgeQuad = new Map<number, number>()
const key = (a: number, b: number) => a * SKIN_VERTS + b
for (let q = 0; q < Q.length / 4; q++) for (let k = 0; k < 4; k++) edgeQuad.set(key(Q[q * 4 + k], Q[q * 4 + ((k + 1) % 4)]), q)
function lidLoops(eye: Vec3): number[][] {
  const next = new Map<number, number>()
  for (let q = 0; q < Q.length / 4; q++)
    if (!inSocket(q))
      for (let k = 0; k < 4; k++) {
        const a = Q[q * 4 + k]
        const b = Q[q * 4 + ((k + 1) % 4)]
        const other = edgeQuad.get(key(b, a))
        if (other !== undefined && inSocket(other) && len(sub([base[a * 3], base[a * 3 + 1], base[a * 3 + 2]], eye)) < 0.02) next.set(a, b)
      }
  // start at the inner corner, the vertex nearest to the nose
  const start = [...next.keys()].reduce((a, b) => (Math.abs(base[b * 3]) < Math.abs(base[a * 3]) ? b : a))
  let loop: number[] = []
  let v = start
  do {
    loop.push(v)
    v = next.get(v)!
  } while (v !== start)
  const loops = [loop]
  while (loops.length < EYE_RINGS) {
    loop = loop.map((a, i) => {
      const q = edgeQuad.get(key(a, loop[(i + 1) % loop.length]))!
      const k = [0, 1, 2, 3].find((k) => Q[q * 4 + k] === a)!
      return Q[q * 4 + ((k + 3) % 4)]
    })
    if (new Set(loop).size !== loop.length) throw new Error('The eyelid loops are irregular')
    loops.push(loop)
  }
  return loops
}
const left = lidLoops(joints.eye_l)
// the right eye mirrors the left, so that both loops run in the same order
const right = left.map((loop) => loop.map((v) => model.mirror[v]))
arrays.lids = Uint16Array.from([...left.flat(), ...right.flat()])
const lidLoop = left[0].length
const outer = left[3].reduce((best, v, i) => (base[v * 3] > base[left[3][best] * 3] ? i : best), 0)
console.log('eyelid loop', lidLoop, 'outer corner', outer)

// --- masks ---
const N = MASK_SIZE
const planes = Object.fromEntries(MASK_PLANES.map((name) => [name, new Float32Array(N * N)])) as Record<MaskPlane, Float32Array>
const point = (v: number): Vec3 => [fine[v * 3], fine[v * 3 + 1], fine[v * 3 + 2]]
const P = surface.pointCount

// texture scale of head and body
const area = (head: boolean) => {
  let world = 0
  let flat = 0
  for (let t = 0; t < surface.tris.length; t += 3) {
    const [a, b, c] = [surface.tris[t], surface.tris[t + 1], surface.tris[t + 2]]
    const u = (i: number) => surface.uvs[i * 2]
    const v = (i: number) => surface.uvs[i * 2 + 1]
    const isHead = u(a) > 0.755 || (u(a) > 0.64 && v(a) > 0.2 && v(a) < 0.82 && point(surface.pointOf[a])[1] > joints.neck_01[1])
    if (v(a) < 0.2 || isHead !== head) continue
    const p = [a, b, c].map((i) => point(surface.pointOf[i]))
    const e = sub(p[1], p[0])
    const f = sub(p[2], p[0])
    world += Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0])
    flat += Math.abs((u(b) - u(a)) * (v(c) - v(a)) - (u(c) - u(a)) * (v(b) - v(a)))
  }
  return Math.sqrt(world / flat)
}
const uvScale = { head: area(true), body: area(false) }
console.log('metres per texture unit', uvScale)

// light that reaches each point, and how thin the tissue is behind it
const geometry = new BufferGeometry()
geometry.setAttribute('position', new BufferAttribute(fine, 3))
geometry.setIndex(new BufferAttribute(surface.pointTris, 1))
const bvh = new MeshBVH(geometry)
const DIRS: Vec3[] = Array.from({ length: 72 }, (_, i) => {
  const y = Math.sqrt(1 - (i + 0.5) / 72)
  const r = Math.sqrt(1 - y * y)
  const a = i * 2.399963
  return [r * Math.cos(a), y, r * Math.sin(a)]
})
const ray = new Ray()
const origin = new Vector3()
const direction = new Vector3()
const shoot = (p: Vec3, d: Vec3, far: number): number => {
  ray.set(origin.set(...p), direction.set(...d))
  return bvh.raycastFirst(ray, DoubleSide, 0, far)?.distance ?? Infinity
}
const open = new Float32Array(P)
const thin = new Float32Array(P)
console.time('rays')
for (let v = 0; v < P; v++) {
  if (v >= SKIN_VERTS) continue // vertex points only; the rest is interpolated below
  const n: Vec3 = [normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]]
  const t: Vec3 = Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [0, -n[2], n[1]]
  const tl = len(t)
  const x: Vec3 = [t[0] / tl, t[1] / tl, t[2] / tl]
  const z: Vec3 = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]]
  const turn = (d: Vec3, s: number): Vec3 => [0, 1, 2].map((c) => (x[c] * d[0] + n[c] * d[1] + z[c] * d[2]) * s) as Vec3
  const p = point(v)
  const above: Vec3 = [p[0] + n[0] * 5e-4, p[1] + n[1] * 5e-4, p[2] + n[2] * 5e-4]
  const below: Vec3 = [p[0] - n[0] * 5e-4, p[1] - n[1] * 5e-4, p[2] - n[2] * 5e-4]
  let light = 0
  for (const d of DIRS) {
    const hit = shoot(above, turn(d, 1), 0.22)
    light += hit === Infinity ? 1 : Math.min(1, (hit / 0.22) ** 0.7)
  }
  let depth = 0
  for (let i = 0; i < DIRS.length; i += 4) depth += Math.exp(-Math.min(0.1, shoot(below, turn([DIRS[i][0], DIRS[i][1], DIRS[i][2]], -1), 0.1)) / 0.006)
  open[v] = light / DIRS.length
  thin[v] = Math.min(1, (depth / (DIRS.length / 4)) * 2.4)
}
console.timeEnd('rays')
// rows of the stencil after the vertex points are edge and face centres: average their base vertices
for (let v = SKIN_VERTS; v < P; v++) {
  for (let k = surface.stencil.start[v]; k < surface.stencil.start[v + 1]; k++) {
    open[v] += open[surface.stencil.index[k]] * surface.stencil.weight[k]
    thin[v] += thin[surface.stencil.index[k]] * surface.stencil.weight[k]
  }
}
const adjacency = buildAdjacency(surface.quads, P, 4)
smoothValues(open, 1, adjacency, 2)
smoothValues(thin, 1, adjacency, 3)

// how strongly light wraps: scattering distance over the radius of curvature
const scatter = new Float32Array(P)
const smoothNormals = normals.slice()
smoothValues(smoothNormals, 3, adjacency, 4)
for (let v = 0; v < P; v++) {
  let bend = 0
  let count = 0
  for (let k = adjacency.start[v]; k < adjacency.start[v + 1]; k++) {
    const w = adjacency.list[k]
    const d = sub(point(w), point(v))
    const l2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2]
    if (l2 < 1e-10) continue
    bend += Math.abs(((smoothNormals[w * 3] - smoothNormals[v * 3]) * d[0] + (smoothNormals[w * 3 + 1] - smoothNormals[v * 3 + 1]) * d[1] + (smoothNormals[w * 3 + 2] - smoothNormals[v * 3 + 2]) * d[2]) / l2)
    count++
  }
  scatter[v] = Math.min(1, Math.sqrt((bend / Math.max(1, count)) * 0.012))
}
smoothValues(scatter, 1, adjacency, 4)

// regions on the surface, in metres
const landmarks = model.faceLandmarks(fine)
const mark = (i: number): Vec3 => [landmarks[i * 3], landmarks[i * 3 + 1], landmarks[i * 3 + 2]]
const blob = (centre: Vec3, radius: Vec3) => (p: Vec3) => Math.exp(-(((p[0] - centre[0]) / radius[0]) ** 2 + ((p[1] - centre[1]) / radius[1]) ** 2 + ((p[2] - centre[2]) / radius[2]) ** 2))
const both = (i: number, radius: Vec3) => {
  const c = mark(i)
  const l = blob([Math.abs(c[0]), c[1], c[2]], radius)
  return (p: Vec3) => l([Math.abs(p[0]), p[1], p[2]])
}
const nose = blob(mark(4), [0.013, 0.013, 0.02])
const bridge = blob(mark(6), [0.01, 0.03, 0.02])
const forehead = blob(mark(151), [0.032, 0.022, 0.03])
const chin = blob(mark(199), [0.017, 0.013, 0.02])
const cheek = both(280, [0.021, 0.015, 0.03])
const lidZone = blob([joints.eye_l[0], joints.eye_l[1] + 0.004, joints.eye_l[2] + 0.014], [0.017, 0.012, 0.012])
const rig = makeRig(joints)
const nail = new Float32Array(P)
for (const s of SIDES)
  for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
    const bone = BONE[`${f}_03_${s}`]
    const dorsal = rotate(rig.rest[bone], [0, 0, -1])
    const along = rotate(rig.rest[bone], [0, 1, 0])
    const side = rotate(rig.rest[bone], [1, 0, 0])
    const a = joints[`${f}_03_${s}`]
    const tip = joints[`${f}_tip_${s}`]
    const size = len(sub(tip, a)) * (f === 'thumb' ? 0.36 : 0.32)
    const centre: Vec3 = [0, 1, 2].map((c) => a[c] + (tip[c] - a[c]) * 0.72 + dorsal[c] * size * 0.7) as Vec3
    for (let v = 0; v < P; v++) {
      const d = sub(point(v), centre)
      const facing = normals[v * 3] * dorsal[0] + normals[v * 3 + 1] * dorsal[1] + normals[v * 3 + 2] * dorsal[2]
      const y = (d[0] * along[0] + d[1] * along[1] + d[2] * along[2]) / size
      const x = (d[0] * side[0] + d[1] * side[1] + d[2] * side[2]) / (size * 0.75)
      if (len(d) < size * 1.6 && facing > 0.45 && x * x + y * y < 1) nail[v] = 1
    }
  }
const rough = new Float32Array(P)
const blush = new Float32Array(P)
const freckles = new Float32Array(P)
for (let v = 0; v < P; v++) {
  const p = point(v)
  const m: Vec3 = [Math.abs(p[0]), p[1], p[2]]
  const oily = Math.min(1, nose(p) + bridge(p) * 0.6 + forehead(p) * 0.7 + chin(p) * 0.5 + lidZone(m) * 0.8 + cheek(p) * 0.35)
  const head = p[1] > joints.neck_01[1] + 0.02
  rough[v] = (head ? 1.02 : 1.12) - 0.3 * oily - 0.35 * nail[v]
  blush[v] = Math.min(1, cheek(p) + nose(p) * 0.25)
  const shoulder = blob([joints.upperarm_l[0], joints.upperarm_l[1] + 0.03, joints.upperarm_l[2]], [0.07, 0.08, 0.09])(m)
  freckles[v] = Math.min(1, both(425, [0.024, 0.018, 0.03])(p) + bridge(p) * 0.7 + nose(p) * 0.6 + forehead(p) * 0.25 + shoulder * 0.45)
}

// per point values to texture space
const raster = rasterUv(surface.uvs, surface.tris, N)
const paint = (plane: Float32Array, values: Float32Array) => {
  for (let i = 0; i < N * N; i++) {
    const t = raster.triangle[i]
    if (t < 0) continue
    const [a, b, c] = [0, 1, 2].map((k) => values[surface.pointOf[surface.tris[t * 3 + k]]])
    plane[i] = a * raster.b0[i] + b * raster.b1[i] + c * (1 - raster.b0[i] - raster.b1[i])
  }
}
paint(planes.thin, thin)
paint(planes.open, open)
paint(planes.rough, rough.map((x) => x * 0.5))
paint(planes.scatter, scatter)
paint(planes.blush, blush)
paint(planes.freckles, freckles)
paint(planes.nails, nail)

// scalp: where the CC0 skins paint short hair, darker than the forehead
{
  let shade = new Float32Array(N * N)
  for (const file of ['young_caucasian_male/young_lightskinned_male_diffuse.png', 'young_asian_male/young_lightskinned_male_diffuse3.png', 'young_caucasian_female/young_lightskinned_female_diffuse.png']) {
    const { data } = await coder.read(`${ASSETS}/skins/${file}`, N)
    const [fu, fv] = uvOf(151)
    const at = (Math.floor((1 - fv) * N) * N + Math.floor(fu * N)) * 4
    const tone = data[at] + data[at + 1] + data[at + 2]
    shade = shade.map((s, i) => s + Math.min(1, Math.max(0, (1 - (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / tone - 0.1) / 0.16)) / 3)
  }
  const crown = joints.head_top
  const soft = new Float32Array(P)
  const weight = new Float32Array(P)
  for (let i = 0; i < surface.pointOf.length; i++) {
    const v = surface.pointOf[i]
    const x = Math.min(N - 1, Math.floor(surface.uvs[i * 2] * N))
    const y = Math.min(N - 1, Math.floor((1 - surface.uvs[i * 2 + 1]) * N))
    const p = point(v)
    // only the back and top of the head can carry it: not lips, brows, nostrils or ears
    const face = surface.uvs[i * 2] > 0.64 && surface.uvs[i * 2 + 1] > 0.149
    const high = face && (p[1] > joints.eye_l[1] + 0.055 || (p[2] < joints.eye_l[2] - 0.055 && p[1] > joints.head[1] - 0.035))
    const ear = Math.abs(p[0]) > 0.068 && p[1] < joints.eye_l[1] + 0.03 && p[1] > joints.eye_l[1] - 0.055 && p[2] > joints.head[2] - 0.02
    soft[v] += high && !ear && p[1] > joints.head[1] - 0.04 && p[1] <= crown[1] + 0.05 ? shade[y * N + x] : 0
    weight[v]++
  }
  for (let v = 0; v < P; v++) soft[v] /= weight[v] || 1
  smoothValues(soft, 1, adjacency, 5)
  paint(planes.scalp, soft)
}

/** Texture position of a face landmark. The three corners always lie on the face, not in the socket. */
function uvOf(i: number): [number, number] {
  let u = 0
  let v = 0
  let total = 0
  for (let k = 0; k < 3; k++) {
    const [x, y] = faceUv.get(model.faceIds[i * 3 + k]) ?? [0, 0]
    if (!x) continue
    const w = model.faceWeights[i * 3 + k]
    u += x * w
    v += y * w
    total += w
  }
  return [u / total, v / total]
}

// --- drawn masks on the face, in a window of texture space ---
const loops = left.map((loop, r) => [loop, right[r]])
const faceRect: HeadPackData['faceRect'] = [0, 0, 0, 0]
{
  const oval = [10, 152, 234, 454, 4, 0, 109, 338].map(uvOf)
  const us = oval.map((p) => p[0])
  const vs = oval.map((p) => p[1])
  const size = Math.max(Math.max(...us) - Math.min(...us), Math.max(...vs) - Math.min(...vs)) * 1.04
  faceRect.splice(0, 4, (Math.max(...us) + Math.min(...us) - size) / 2, (Math.max(...vs) + Math.min(...vs) - size) / 2, size, size)
}
console.log('face window', faceRect)
const MM = 0.001 / uvScale.head
type Path = [number, number][]
const segment = (px: number, py: number, [ax, ay]: number[], [bx, by]: number[]) => {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(px - ax - dx * t, py - ay - dy * t)
}
const toPath = (px: number, py: number, path: Path, closed: boolean) => {
  let d = Infinity
  for (let i = closed ? 0 : 1; i < path.length; i++) d = Math.min(d, segment(px, py, path[(i + path.length - 1) % path.length], path[i]))
  return d / MM
}
const inside = (px: number, py: number, path: Path) => {
  let hit = false
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) if (path[i][1] > py !== path[j][1] > py && px < ((path[j][0] - path[i][0]) * (py - path[i][1])) / (path[j][1] - path[i][1]) + path[i][0]) hit = !hit
  return hit
}
/** Rounds a closed path so that the few landmarks do not show as corners. */
const round = (path: Path): Path =>
  path.flatMap((p1, i) => {
    const p0 = path[(i + path.length - 1) % path.length]
    const p2 = path[(i + 1) % path.length]
    const p3 = path[(i + 2) % path.length]
    return [0, 0.25, 0.5, 0.75].map((t) => [0, 1].map((c) => 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t * t * t)) as [number, number])
  })
const step = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const lips = round([61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185].map(uvOf))
const browPaths = [
  [276, 283, 282, 295, 285, 336, 296, 334, 293, 300],
  [46, 53, 52, 65, 55, 107, 66, 105, 63, 70],
].map((list) => round(list.map(uvOf)))
const rim = (r: number, side: number, from: number, to: number): Path => {
  const out: Path = []
  for (let i = from; i <= to; i++) out.push(faceUv.get(loops[r][side][i % lidLoop])!)
  return out
}
const upper = [0, 1].map((s) => rim(3, s, outer, lidLoop))
const lower = [0, 1].map((s) => rim(3, s, 0, outer))
const eyeCentre = [0, 1].map((s) => {
  const path = rim(3, s, 0, lidLoop - 1)
  return path.reduce((a, p) => [a[0] + p[0] / path.length, a[1] + p[1] / path.length], [0, 0])
})
const browCentre = browPaths.map((path) => path.reduce((a, p) => [a[0] + p[0] / path.length, a[1] + p[1] / path.length], [0, 0]))
for (let y = 0; y < N; y++)
  for (let x = 0; x < N; x++) {
    const u = faceRect[0] + ((x + 0.5) / N) * faceRect[2]
    const v = faceRect[1] + (1 - (y + 0.5) / N) * faceRect[3]
    const i = y * N + x
    const lip = toPath(u, v, lips, true) * (inside(u, v, lips) ? 1 : -1)
    planes.lips[i] = step(-0.9, 0.9, lip)
    for (let s = 0; s < 2; s++) {
      const b = toPath(u, v, browPaths[s], true) * (inside(u, v, browPaths[s]) ? 1 : -1)
      planes.brow[i] = Math.max(planes.brow[i], step(-2.5, 1.2, b))
      const up = toPath(u, v, upper[s], false)
      const down = toPath(u, v, lower[s], false)
      // which side of the eye: towards the brow is up
      const ex = browCentre[s][0] - eyeCentre[s][0]
      const ey = browCentre[s][1] - eyeCentre[s][1]
      const height = ((u - eyeCentre[s][0]) * ex + (v - eyeCentre[s][1]) * ey) / Math.hypot(ex, ey) / MM
      planes.shadow[i] = Math.max(planes.shadow[i], Math.exp(-((up / 7.5) ** 2)) * step(-2, 3, height) * (1 - 0.6 * planes.brow[i]))
      planes.liner[i] = Math.max(planes.liner[i], 1 - step(0.5, 1.7, up), (1 - step(0.3, 1.2, down)) * 0.55)
    }
  }

// grow every plane over the borders of its texture islands, so that filtering finds sensible values
const covered = Uint8Array.from(raster.triangle, (t) => (t >= 0 ? 1 : 0))
let front = covered
for (let pass = 0; pass < 10; pass++) {
  const grown = front.slice()
  for (let i = N + 1; i < N * N - N - 1; i++) {
    if (front[i]) continue
    const near = [i - 1, i + 1, i - N, i + N].filter((j) => front[j])
    if (!near.length) continue
    grown[i] = 1
    for (const name of ['thin', 'open', 'rough', 'scatter', 'scalp', 'blush', 'freckles', 'nails'] as const) planes[name][i] = near.reduce((s, j) => s + planes[name][j], 0) / near.length
  }
  front = grown
}
for (let i = 0; i < N * N; i++) if (!front[i]) planes.rough[i] = planes.open[i] = i >= 0 ? 0.5 : 0

const sheet: Pixels = { width: N * 4, height: N * Math.ceil(MASK_PLANES.length / 4), data: new Uint8ClampedArray(N * 4 * N * Math.ceil(MASK_PLANES.length / 4) * 4).fill(255) }
MASK_PLANES.forEach((name, p) => {
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const at = ((Math.floor(p / 4) * N + y) * sheet.width + (p % 4) * N + x) * 4
      sheet.data.fill(Math.round(planes[name][y * N + x] * 255), at, at + 3)
    }
})
writeFileSync(`${OUT}/masks.webp`, await coder.webp(sheet, 0.88))
await coder.close()

const data: HeadPackData = { parts, brows, lidLoop, corners: { inner: 0, outer }, faceRect, uvScale }
const packed = gzipSync(writePack(data, arrays), { level: 9 })
writeFileSync(`${OUT}/head.pack`, packed)
console.log('head.pack', packed.length)
