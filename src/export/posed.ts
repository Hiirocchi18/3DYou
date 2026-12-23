/** The avatar frozen in the pose of the stage, for formats without a skeleton. */
import type { Model, ModelMesh } from './model'

/** Positions and normals after skinning, standing on the ground. */
export function posed({ matrices, lift }: Pick<Model, 'matrices' | 'lift'>, mesh: ModelMesh): { positions: Float32Array; normals: Float32Array } {
  const { positions: p, normals: n, bones, weights } = mesh
  const positions = new Float32Array(p.length)
  const normals = new Float32Array(p.length)
  const m = new Float64Array(12)
  for (let v = 0; v < p.length / 3; v++) {
    m.fill(0)
    for (let k = 0; k < 4; k++) {
      const w = weights[v * 4 + k]
      const o = bones[v * 4 + k] * 16
      if (w > 0) for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[c * 3 + r] += w * matrices[o + c * 4 + r]
    }
    const i = v * 3
    let l = 0
    for (let r = 0; r < 3; r++) {
      positions[i + r] = m[r] * p[i] + m[3 + r] * p[i + 1] + m[6 + r] * p[i + 2] + m[9 + r]
      normals[i + r] = m[r] * n[i] + m[3 + r] * n[i + 1] + m[6 + r] * n[i + 2]
      l += normals[i + r] ** 2
    }
    positions[i + 1] += lift
    l = Math.sqrt(l)
    if (l > 1e-6) for (let r = 0; r < 3; r++) normals[i + r] /= l
    else normals[i + 1] = 1
  }
  return { positions, normals }
}

/** Mean of the vertex colours, for formats that do not have them. */
export function meanTone({ colors }: ModelMesh): [number, number, number] {
  if (!colors) return [1, 1, 1]
  const sum = [0, 0, 0]
  for (let i = 0; i < colors.length; i++) if (i % 4 < 3) sum[i % 4] += colors[i]
  return sum.map((x) => x / (colors.length / 4) / 255) as [number, number, number]
}

/** Text in pieces, because one string of a whole figure is slow to grow. */
export class Lines {
  private readonly pieces: BlobPart[] = []
  private rows: string[] = []

  add(row: string): void {
    this.rows.push(row)
    if (this.rows.length >= 20_000) this.flush()
  }

  private flush(): void {
    this.pieces.push(new TextEncoder().encode(this.rows.join('\n') + '\n'))
    this.rows = []
  }

  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    if (this.rows.length) this.flush()
    return new Uint8Array(await new Blob(this.pieces).arrayBuffer())
  }
}

export const srgb = (x: number) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055)
/** Short enough for small files: a hundredth of a millimetre. */
export const metre = (x: number) => String(Math.round(x * 1e5) / 1e5)
export const unit = (x: number) => String(Math.round(x * 1e4) / 1e4)
/** Safe in every format and on every file system. */
export const plainName = (name: string) => name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^(\d)/, '_$1') || 'part'
