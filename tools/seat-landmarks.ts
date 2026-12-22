/**
 * Corrects tools/data/mediapipe-to-hm08.json: some landmarks of lids and lips had been matched with the inside
 * of the eye sockets or the throat, because seen from the front both lie at the same place. Lid points move to
 * the edge of the lids, inner lip points to the line where the lips meet, on the lip they belong to.
 * Needs public/assets/body.pack; run `npm run assets:body` afterwards. Safe to run again.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { averageShape, BodyModel } from '@/body/BodyModel'
import { triangulate } from '@/core/mesh'
import { readPack } from '@/core/pack'
import { rasterTriangles } from '@/core/raster'

const FILE = 'tools/data/mediapipe-to-hm08.json'
const model = new BodyModel(await readPack(new Uint8Array(readFileSync('public/assets/body.pack')).buffer))
const rest = model.shape(averageShape())
const open = model.express(rest.slice(), { jawOpen: 1 })
const marks = JSON.parse(readFileSync(FILE, 'utf8')) as ({ ids: number[]; w: number[] } | null)[]
const at = (id: number) => [0, 1, 2].map((c) => marks[id]!.ids.reduce((s, v, k) => s + marks[id]!.w[k] * rest[v * 3 + c], 0))

// the face from the front, a tenth of a millimetre per pixel
const STEP = 0.0001
const [left, top, width, height] = [-0.055, at(10)[1], 1100, 1500]
const px = (x: number) => Math.round((x - left) / STEP - 0.5)
const py = (y: number) => Math.round((top - y) / STEP - 0.5)
const flat = new Float32Array(rest.length)
for (let i = 0; i < rest.length; i += 3) {
  flat[i] = (rest[i] - left) / STEP
  flat[i + 1] = (top - rest[i + 1]) / STEP
}
const triangles = triangulate(model.quads).filter((_, i, all) => {
  const t = i - (i % 3)
  return [0, 1, 2].every((k) => rest[all[t + k] * 3 + 2] > 0)
})
const depth = new Float32Array(width * height).fill(-1)
const owner = new Int32Array(width * height)
const share = new Float32Array(width * height * 3)
rasterTriangles(flat, 3, triangles, width, height, (i, t, b0, b1, b2) => {
  const z = b0 * rest[triangles[t * 3] * 3 + 2] + b1 * rest[triangles[t * 3 + 1] * 3 + 2] + b2 * rest[triangles[t * 3 + 2] * 3 + 2]
  if (z <= depth[i]) return
  depth[i] = z
  owner[i] = t
  share.set([b0, b1, b2], i * 3)
})
const place = (id: number, i: number) => {
  marks[id] = { ids: [0, 1, 2].map((k) => triangles[owner[i] * 3 + k]), w: [0, 1, 2].map((k) => +share[i * 3 + k].toFixed(4)) }
}
/** How far a pixel follows the jaw. */
const drop = (i: number) => [0, 1, 2].reduce((s, k) => {
  const v = triangles[owner[i] * 3 + k]
  return s + share[i * 3 + k] * (rest[v * 3 + 1] - open[v * 3 + 1])
}, 0)

// how far forward lids and lips lie at least on the average head
const LID = 0.118
const LIP = 0.13
const lids: [ids: number[], side: number][] = [
  [[33, 246, 161, 263, 466, 388], -1],
  [[7, 163, 249, 390], 1],
]
for (const [ids, side] of lids)
  for (const id of ids) {
    const [x, y] = at(id)
    let row = py(y)
    while (depth[row * width + px(x)] < LID) row += side
    place(id, row * width + px(x))
  }

const upper = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308]
const lower = [95, 88, 178, 87, 14, 317, 402, 318, 324]
const corner = at(61)[1]
for (const id of [...upper, ...lower]) {
  const column = px(at(id)[0])
  let line = 0
  let most = 0
  for (let row = py(corner + 0.008); row < py(corner - 0.012); row++) {
    const jump = drop((row + 1) * width + column) - drop(row * width + column)
    if (jump > most) [line, most] = [row, jump]
  }
  // the closed lips leave a hair's breadth open: step onto the lip itself
  const side = upper.includes(id) ? -1 : 1
  let row = side < 0 ? line - 1 : line + 2
  while (depth[row * width + column] < LIP) row += side
  place(id, (row + 2 * side) * width + column)
}
writeFileSync(FILE, `[\n${marks.map((m) => JSON.stringify(m)).join(',\n')}\n]\n`)
for (const id of [...lids.flatMap(([ids]) => ids), ...upper, ...lower]) {
  const p = at(id)
  const j = marks[id]!.ids.reduce((s, v, k) => s + marks[id]!.w[k] * (open[v * 3 + 1] - rest[v * 3 + 1]), 0)
  console.log(String(id).padStart(4), p.map((v) => (v * 1000).toFixed(1).padStart(7)).join(' '), ' jaw', (j * 1000).toFixed(1))
}
