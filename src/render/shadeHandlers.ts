/** Works out in the background which places of an avatar get how much light. */
import { BONE } from '@/body/skeleton'
import { skinPositions } from '@/core/mesh'
import { transfer } from '@/core/rpc'
import { reachOfLight, type Tresses } from './reach'

interface Limbs {
  /** Four bones and weights per vertex. */
  bones: Uint8Array | Uint16Array
  weights: Float32Array
  indices: Uint32Array
}

export interface Worn {
  /** Skin of the body: how it hangs on the bones, and its triangles. */
  body: Limbs
  /** Clothes at rest. Light goes through clear ones, like the lenses of glasses. */
  parts: (Limbs & { positions: Float32Array; clear?: boolean })[]
  /** The hair at rest. */
  strands: Tresses | null
}

/** What stands in the light of an avatar, joined to one mesh. */
interface Known extends Worn {
  triangles: Uint32Array
}

const avatars = new Map<number, Known>()

function join({ body, parts }: Worn): Uint32Array {
  const out = new Uint32Array(body.indices.length + parts.reduce((sum, p) => sum + (p.clear ? 0 : p.indices.length), 0))
  out.set(body.indices)
  let at = body.indices.length
  let first = body.bones.length / 4
  for (const { indices, positions, clear } of parts) {
    if (!clear) for (let i = 0; i < indices.length; i++) out[at++] = indices[i] + first
    first += positions.length / 3
  }
  return out
}

export const shadeHandlers = {
  /** Tells what an avatar is made of. Whatever is left out stays as it was. */
  wear({ avatar, ...news }: { avatar: number } & Partial<Worn>): void {
    const { body = avatars.get(avatar)?.body, parts = avatars.get(avatar)?.parts ?? [], strands = avatars.get(avatar)?.strands ?? null } = news
    if (!body) throw new Error('The body is missing')
    const old = avatars.get(avatar)
    const worn = { body, parts, strands }
    avatars.set(avatar, { ...worn, triangles: old && !news.parts && !news.body ? old.triangles : join(worn) })
  },

  /** Share of the light for each vertex of the skin and of the clothes, in the pose of the matrices. */
  reach({ avatar, rest, matrices, light, turn, quick }: { avatar: number; rest: Float32Array; matrices: Float32Array; light: Float32Array; turn: number; quick: boolean }): { skin: Float32Array; parts: Float32Array[] } {
    const known = avatars.get(avatar)
    if (!known) throw new Error('This avatar is not known')
    const { body, parts, strands, triangles } = known
    const count = rest.length / 3
    const points = new Float32Array(rest.length + parts.reduce((sum, p) => sum + p.positions.length, 0))
    skinPositions(rest, body.bones, body.weights, matrices, points.subarray(0, rest.length))
    let at = rest.length
    for (const { positions, bones, weights } of parts) {
      skinPositions(positions, bones, weights, matrices, points.subarray(at, at + positions.length))
      at += positions.length
    }
    // hair hangs from the head
    const m = matrices.subarray(BONE.head * 16)
    const hair = strands && { ...strands, points: strands.points.slice() }
    if (hair) {
      const { points: p } = hair
      for (let i = 0; i < p.length; i += 3) {
        const [x, y, z] = [p[i], p[i + 1], p[i + 2]]
        for (let c = 0; c < 3; c++) p[i + c] = m[c] * x + m[4 + c] * y + m[8 + c] * z + m[12 + c]
      }
    }
    const share = reachOfLight({ points, triangles, hair, light, turn, quick })
    const skin = share.slice(0, count)
    let first = count
    const cloth = parts.map(({ positions, clear }) => {
      const own = share.slice(first, (first += positions.length / 3))
      return clear ? own.fill(1) : own
    })
    return transfer({ skin, parts: cloth }, [skin.buffer, ...cloth.map((c) => c.buffer)])
  },

  forget({ avatar }: { avatar: number }): void {
    avatars.delete(avatar)
  },
}

export type ShadeHandlers = typeof shadeHandlers
