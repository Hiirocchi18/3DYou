/** facemap.ts name keys...: the face region of the colour, extra and normal maps at full size, as raw BGR files with their size printed */
import { readFileSync, writeFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
const [name, ...keys] = process.argv.slice(2)
const box = (process.env.BOX ?? '0.06,0.02,0.44,0.40').split(',').map(Number)
for (const key of keys) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)) as any
  for (const part of ['color', 'extra', 'normal']) { const m = scan.body[part]; const [x0, y0, x1, y1] = [box[0] * m.width, box[1] * m.height, box[2] * m.width, box[3] * m.height].map(Math.round); const w = x1 - x0, h = y1 - y0, out = Buffer.alloc(w * h * 3)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) out[(y * w + x) * 3 + 2 - c] = m.data[((y + y0) * m.width + x + x0) * 4 + c]
    writeFileSync(`${S}/lab/fm_${key}_${part}_${w}x${h}.raw`, out); console.log(key, part, m.width, w, h) }
}
