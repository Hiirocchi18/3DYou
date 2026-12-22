/**
 * Reader for .mhclo files, which bind an accessory (teeth, brows, clothes) to the MakeHuman base mesh.
 * Written from the documented file format. Every vertex is a weighted sum of three base vertices plus an
 * offset, and each offset axis is scaled by the distance between two reference vertices of the body.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { readObj, type Obj } from './makehuman'

export interface AxisScale {
  a: number
  b: number
  /** Distance between the two vertices on the body the item was made for, in decimetres. */
  size: number
}

export interface Clo {
  path: string
  name: string
  /** Three base vertices and weights per vertex. */
  ids: number[]
  weights: number[]
  /** xyz per vertex in decimetres, before scaling. */
  offsets: number[]
  scale: [AxisScale | null, AxisScale | null, AxisScale | null]
  zDepth: number
  /** Base vertices the item hides. */
  hides: number[]
  tags: string[]
  object: string
  material: string | null
  /** Text of the header comment lines, which carry the licence. */
  notes: string[]
}

const AXES = ['x_scale', 'y_scale', 'z_scale']

export function readClo(path: string): Clo {
  const clo: Clo = { path, name: '', ids: [], weights: [], offsets: [], scale: [null, null, null], zDepth: 0, hides: [], tags: [], object: '', material: null, notes: [] }
  let mode: 'head' | 'verts' | 'delete' = 'head'
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (line[0] === '#') {
      clo.notes.push(line.slice(1).trim())
      continue
    }
    const p = line.split(/\s+/)
    const numeric = /^-?\d+$/.test(p[0])
    if (numeric && mode === 'verts') {
      if (p.length === 1) {
        clo.ids.push(+p[0], +p[0], +p[0])
        clo.weights.push(1, 0, 0)
        clo.offsets.push(0, 0, 0)
      } else {
        clo.ids.push(+p[0], +p[1], +p[2])
        clo.weights.push(+p[3], +p[4], +p[5])
        clo.offsets.push(+(p[6] ?? 0), +(p[7] ?? 0), +(p[8] ?? 0))
      }
      continue
    }
    if (numeric && mode === 'delete') {
      // single numbers and ranges written as "12 - 34"
      for (let i = 0; i < p.length; i++) {
        const from = +p[i]
        const to = p[i + 1] === '-' ? +p[(i += 2)] : from
        for (let v = from; v <= to; v++) clo.hides.push(v)
      }
      continue
    }
    mode = p[0] === 'verts' ? 'verts' : p[0] === 'delete_verts' ? 'delete' : 'head'
    const axis = AXES.indexOf(p[0])
    if (axis >= 0) clo.scale[axis] = { a: +p[1], b: +p[2], size: +p[3] }
    else if (p[0] === 'name') clo.name = p.slice(1).join(' ')
    else if (p[0] === 'obj_file') clo.object = p.slice(1).join(' ')
    else if (p[0] === 'material') clo.material = p.slice(1).join(' ')
    else if (p[0] === 'z_depth') clo.zDepth = +p[1]
    else if (p[0] === 'tag') clo.tags.push(p.slice(1).join(' '))
  }
  return clo
}

export const readCloMesh = (clo: Clo): Obj => readObj(join(dirname(clo.path), clo.object))

/** Values of the material file, with texture paths resolved. */
export function readCloMaterial(clo: Clo): Record<string, string> {
  const out: Record<string, string> = {}
  const file = clo.material ? normalize(join(dirname(clo.path), clo.material)) : ''
  if (!file || !existsSync(file)) return out
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const p = line.trim().split(/\s+/)
    if (p.length < 2 || p[0][0] === '#' || p[0].startsWith('//')) continue
    const value = p.slice(1).join(' ')
    out[p[0]] = p[0].endsWith('Texture') ? normalize(join(dirname(file), value.replace(/\\/g, '/'))) : value
  }
  return out
}

/**
 * Places the item on a body. `body` holds xyz of all base vertices, `identity` the same body without
 * expression, which alone decides the scale: an open jaw must not inflate the teeth. Both in the same
 * unit; `unit` is that unit in decimetres (0.1 for metres is 10).
 */
export function fitClo(clo: Clo, body: ArrayLike<number>, identity: ArrayLike<number> = body, unit = 1): Float64Array {
  const s = clo.scale.map((axis, c) => (axis ? Math.abs(identity[axis.a * 3 + c] - identity[axis.b * 3 + c]) / axis.size : 1 / unit))
  const out = new Float64Array(clo.offsets.length)
  for (let i = 0; i < out.length / 3; i++)
    for (let c = 0; c < 3; c++) {
      let x = clo.offsets[i * 3 + c] * s[c]
      for (let k = 0; k < 3; k++) x += clo.weights[i * 3 + k] * body[clo.ids[i * 3 + k] * 3 + c]
      out[i * 3 + c] = x
    }
  return out
}
