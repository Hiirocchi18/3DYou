/** Readers for the CC0 MakeHuman data that ships with MPFB2. Written from the file formats, not from its code. */
import { existsSync, readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

export const SOURCES = process.env.SOURCES ?? '.sources'
export const MPFB = `${SOURCES}/mpfb2/src/mpfb/data`
export const VERTS = 19158
export const BODY_VERTS = 13380

export interface Obj {
  /** xyz per vertex, in file units (decimetres for MakeHuman files). */
  positions: Float64Array
  uvs: Float32Array
  groups: Map<string, { faces: number[][]; uvs: number[][] }>
}

export function readObj(path: string): Obj {
  const positions: number[] = []
  const uvs: number[] = []
  const groups: Obj['groups'] = new Map()
  let group = ''
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const p = line.trim().split(/\s+/)
    if (p[0] === 'v') positions.push(+p[1], +p[2], +p[3])
    else if (p[0] === 'vt') uvs.push(+p[1], +p[2])
    else if (p[0] === 'g') group = p[1] ?? ''
    else if (p[0] === 'f') {
      const corners = p.slice(1).map((c) => c.split('/'))
      const g = groups.get(group) ?? { faces: [], uvs: [] }
      groups.set(group, g)
      g.faces.push(corners.map((c) => +c[0] - 1))
      g.uvs.push(corners.map((c) => (c[1] ? +c[1] - 1 : -1)))
    }
  }
  return { positions: Float64Array.from(positions), uvs: Float32Array.from(uvs), groups }
}

export interface Target {
  index: number[]
  /** xyz per entry in decimetres. */
  delta: number[]
}

export function readTarget(file: string): Target | null {
  const path = [file, `${file}.target.gz`, `${file}.target`].find((f) => existsSync(f))
  if (!path) return null
  const raw = readFileSync(path)
  const rows: [number, number, number, number][] = []
  for (const line of (path.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8').split('\n')) {
    if (!line || line[0] === '#' || line[0] === '"') continue
    const p = line.trim().split(/\s+/)
    if (p.length >= 4) rows.push([+p[0], +p[1], +p[2], +p[3]])
  }
  rows.sort((a, b) => a[0] - b[0])
  return { index: rows.map((r) => r[0]), delta: rows.flatMap((r) => r.slice(1)) }
}

export const readShapeTarget = (name: string) => readTarget(`${MPFB}/targets/${name}`)

/** Named vertex groups as flat vertex lists. */
export function readVertexGroups(): Record<string, number[]> {
  const ranges = JSON.parse(readFileSync(`${MPFB}/mesh_metadata/basemesh_vertex_groups.json`, 'utf8')) as Record<string, [number, number][]>
  return Object.fromEntries(Object.entries(ranges).map(([name, list]) => [name, list.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i))]))
}

interface Endpoint {
  strategy: string
  cube_name?: string
  vertex_index?: number
  vertex_indices?: number[]
}

export function readRig(): { joints: Record<string, { head: number[]; tail: number[] }>; weights: Record<string, [number, number][]> } {
  const groups = readVertexGroups()
  const rig = JSON.parse(readFileSync(`${MPFB}/rigs/standard/rig.game_engine.json`, 'utf8')) as Record<string, { head: Endpoint; tail: Endpoint }>
  const verts = (e: Endpoint) => {
    if (e.strategy === 'CUBE') return groups[e.cube_name!]
    if (e.strategy === 'MEAN') return e.vertex_indices!
    if (e.strategy === 'VERTEX') return [e.vertex_index!]
    throw new Error(`Unknown joint rule ${e.strategy}`)
  }
  const joints = Object.fromEntries(Object.entries(rig).filter(([, b]) => b && typeof b === 'object' && 'head' in b).map(([name, b]) => [name, { head: verts(b.head), tail: verts(b.tail) }]))
  const { weights } = JSON.parse(readFileSync(`${MPFB}/rigs/standard/weights.game_engine.json`, 'utf8')) as { weights: Record<string, [number, number][]> }
  return { joints, weights }
}
