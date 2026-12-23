/**
 * Hair as files for other programs, written by Mesh2Hair's exporters (MIT, vendor/mesh2hair). Take the strands
 * from HairView.strands(). Loaded on demand, because the exporters are large.
 */
import type { Strands } from '@/avatar/types'
import type { SourceMeshFrame, TracedStrandCloud } from './mesh2hair.js'

export interface HairExport {
  id: 'abc' | 'curves' | 'json' | 'cards'
  label: string
  hint: string
  extension: string
  kind: 'hair'
  run(from: Strands | HairSource): Promise<Blob>
}

/** An avatar on the stage: its hair is taken as it looks now, at rest. */
export interface HairSource {
  hair: { strands(): Strands | null } | null
}

function strandsOf(from: Strands | HairSource): Strands {
  const strands = 'positions' in from ? from : from.hair?.strands()
  if (!strands?.count) throw new Error('This avatar wears no hair that could be exported.')
  return strands
}

/** Strands are already in metres where the body stands, so nothing has to be undone. */
const FRAME: SourceMeshFrame = { normalizationScale: 1, normalizationOffset: [0, 0, 0] }

export const HAIR_EXPORTS: HairExport[] = [
  {
    id: 'abc',
    label: 'Alembic groom',
    hint: 'Strands for Unreal Engine and Blender, in centimetres with Z up.',
    extension: 'abc',
    kind: 'hair',
    async run(from) {
      const { serializeStrandCloudToAlembicBytes } = await import('./mesh2hair.js')
      return new Blob([serializeStrandCloudToAlembicBytes(toCloud(strandsOf(from), 40000), { coordinateSpace: 'ue5MetaHumanCentimeters', sourceMeshFrame: FRAME, sourceName: 'hair' })], { type: 'application/octet-stream' })
    },
  },
  {
    id: 'curves',
    label: 'Curves as OBJ',
    hint: 'Plain lines that Blender turns into hair curves, in metres with Z up.',
    extension: 'obj',
    kind: 'hair',
    async run(from) {
      const { serializeStrandCloudToBlenderOBJ } = await import('./mesh2hair.js')
      return new Blob([serializeStrandCloudToBlenderOBJ(toCloud(strandsOf(from), 20000), null, 'blenderZUpMeters', 'hair', null, null, null, undefined, null, FRAME)], { type: 'text/plain' })
    },
  },
  {
    id: 'json',
    label: 'Curves as JSON',
    hint: 'Points, colours and widths for your own scripts, in metres with Z up.',
    extension: 'json',
    kind: 'hair',
    async run(from) {
      const { serializeStrandCloudToJSON } = await import('./mesh2hair.js')
      return new Blob([JSON.stringify(serializeStrandCloudToJSON(toCloud(strandsOf(from), 12000), null, 12000, null, 'blenderZUpMeters', 0.0165, null, null, { sourceMeshFrame: FRAME }))], { type: 'application/json' })
    },
  },
  {
    id: 'cards',
    label: 'Hair cards',
    hint: 'A light GLB of textured ribbons for games.',
    extension: 'glb',
    kind: 'hair',
    async run(from) {
      const { buildUnifiedGroomExportPayload, exportHairCardsGlb } = await import('./mesh2hair.js')
      const cloud = toCloud(strandsOf(from), 12000)
      const payload = buildUnifiedGroomExportPayload(cloud, { sourceMeshFrame: FRAME })
      return new Blob([exportHairCardsGlb(cloud, payload, { sourceName: 'hair', sourceMeshFrame: FRAME, config: { targetCardCount: 480, atlasSize: 1024 } }).glbBytes], { type: 'model/gltf-binary' })
    },
  },
]

/** Strands in the form Mesh2Hair works with. More than `most` are thinned out evenly. */
export function toCloud(strands: Strands, most: number): TracedStrandCloud {
  const { points } = strands
  const count = Math.min(most, strands.count)
  const total = count * points
  const row = points * 3
  const cloud: TracedStrandCloud = {
    strandCount: count,
    pointsPerStrand: points,
    resolvedGenerationMethod: 'macroLocks',
    positions: new Float32Array(total * 3),
    tangents: new Float32Array(total * 3),
    sideVectors: new Float32Array(total * 3),
    fiberNormals: new Float32Array(total * 3),
    proxyNormals: new Float32Array(total * 3),
    colors: new Float32Array(total * 3),
    pointMeta: new Float32Array(total * 3),
    strandGroupIds: new Uint8Array(count),
    strandGuideFlags: new Uint8Array(count),
  }
  const { positions, tangents, sideVectors, fiberNormals, proxyNormals, colors, pointMeta } = cloud
  // outwards is away from the middle of the hair, which the exporters use to face the ribbons
  const middle = [0, 0, 0]
  for (let i = 0; i < strands.count; i++) for (let c = 0; c < 3; c++) middle[c] += strands.positions[i * row + c] / strands.count
  for (let s = 0; s < count; s++) {
    const from = Math.floor((s * strands.count) / count)
    positions.set(strands.positions.subarray(from * row, (from + 1) * row), s * row)
    // simulation guides for the program that opens the file
    cloud.strandGuideFlags[s] = s % 100 === 0 ? 1 : 0
    for (let i = 0; i < points; i++) {
      const o = (s * points + i) * 3
      const a = i ? o - 3 : o
      const b = i < points - 1 ? o + 3 : o
      const t = [0, 1, 2].map((c) => positions[b + c] - positions[a + c])
      const l = Math.hypot(...t) || 1
      const n = [0, 1, 2].map((c) => positions[o + c] - middle[c])
      const along = (n[0] * t[0] + n[1] * t[1] + n[2] * t[2]) / (l * l)
      for (let c = 0; c < 3; c++) n[c] -= t[c] * along
      const m = Math.hypot(...n) || 1
      for (let c = 0; c < 3; c++) {
        tangents[o + c] = t[c] / l
        fiberNormals[o + c] = proxyNormals[o + c] = n[c] / m
        colors[o + c] = strands.colors[(from * points + i) * 3 + c] / 255
      }
      for (let c = 0; c < 3; c++) sideVectors[o + c] = (t[(c + 1) % 3] * n[(c + 2) % 3] - t[(c + 2) % 3] * n[(c + 1) % 3]) / (l * m)
      pointMeta[o] = (s % 997) / 997
      pointMeta[o + 1] = (Math.floor(s / 40) % 97) / 97
      pointMeta[o + 2] = 1
    }
  }
  return cloud
}
