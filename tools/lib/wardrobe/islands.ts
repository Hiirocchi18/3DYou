import type { Obj } from '../makehuman'
import type { Island } from './pieces'

/** Splits a mesh into the connected patches of its texture layout. */
export function islandsOf(mesh: Obj, quads: number[], uvQuads: number[]): { islandOf: number[]; islands: Island[] } {
  const parent = Array.from({ length: mesh.uvs.length / 2 }, (_, i) => i)
  const find = (a: number): number => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]]
    return a
  }
  for (let i = 0; i < uvQuads.length; i += 4) for (let k = 1; k < 4; k++) parent[find(uvQuads[i + k])] = find(uvQuads[i])
  const index = new Map<number, number>()
  const islands: Island[] = []
  const islandOf: number[] = []
  const grow = (range: [number, number], x: number) => {
    range[0] = Math.min(range[0], x)
    range[1] = Math.max(range[1], x)
  }
  const empty = (): [number, number] => [Infinity, -Infinity]
  for (let f = 0; f < uvQuads.length / 4; f++) {
    const root = find(uvQuads[f * 4])
    if (!index.has(root)) {
      index.set(root, islands.length)
      islands.push({ faces: 0, u: empty(), v: empty(), x: empty(), y: empty() })
    }
    const at = index.get(root)!
    islandOf.push(at)
    islands[at].faces++
    for (let k = 0; k < 4; k++) {
      grow(islands[at].u, mesh.uvs[uvQuads[f * 4 + k] * 2])
      grow(islands[at].v, mesh.uvs[uvQuads[f * 4 + k] * 2 + 1])
      grow(islands[at].x, mesh.positions[quads[f * 4 + k] * 3])
      grow(islands[at].y, mesh.positions[quads[f * 4 + k] * 3 + 1])
    }
  }
  return { islandOf, islands }
}

/** Corner lists of positions and texture coordinates. A triangle repeats its last corner. */
islandsOf.corners = (mesh: Obj): { quads: number[]; uvQuads: number[] } => {
  const four = (face: number[]) => (face.length === 3 ? [...face, face[2]] : face.slice(0, 4))
  const groups = [...mesh.groups.values()]
  return { quads: groups.flatMap((g) => g.faces.flatMap(four)), uvQuads: groups.flatMap((g) => g.uvs.flatMap(four)) }
}
