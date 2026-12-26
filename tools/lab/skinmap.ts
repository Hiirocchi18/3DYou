/** skinmap.ts packs...: the own colour of the skin as it is stored (map_<name>.bin: width, height, rgba), for skinmap.py */
import { readFileSync, writeFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
for (const n of process.argv.slice(2)) {
  const { color } = deserialize(readFileSync(`${S}/lab/${n}.bin`)).scan.body
  writeFileSync(`${S}/lab/map_${n}.bin`, Buffer.concat([Buffer.from(new Uint32Array([color.width, color.height]).buffer), Buffer.from(color.data.buffer, color.data.byteOffset, color.data.byteLength)]))
}
