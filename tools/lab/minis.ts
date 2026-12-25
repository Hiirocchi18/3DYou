/** minis.ts keys…: keeps only the pixels of a reading that `lightOn` looks at (mini/<key>.bin), so that rules can be tried on everybody in seconds */
import { existsSync, writeFileSync } from 'node:fs'
import { serialize } from 'node:v8'
import { loadReading, S } from './lib'
for (const key of process.argv.slice(2)) {
  const to = `${S}/lab/mini2/${key}.bin`
  if (existsSync(to)) continue
  try {
    const { body: view } = await loadReading(key), { size, image, normals, classes, matte } = view
    const at: number[] = [], rgb: number[] = [], n: number[] = [], m: number[] = [], c: number[] = []
    for (let y = 0; y < size; y += 4) for (let x = 0; x < size; x += 4) {
      const i = y * size + x
      if (!image.data[i * 4 + 3]) continue
      at.push(i); rgb.push(image.data[i * 4], image.data[i * 4 + 1], image.data[i * 4 + 2]); n.push(normals.data[i * 3], normals.data[i * 3 + 1], normals.data[i * 3 + 2]); m.push(matte.data[i])
      c.push(classes.bodySkin.data[i], classes.faceSkin.data[i], classes.clothes.data[i], classes.hair.data[i])
    }
    writeFileSync(to, serialize({ size, at: Uint32Array.from(at), rgb: Uint8Array.from(rgb), n: Float32Array.from(n), m: Float32Array.from(m), c: Float32Array.from(c) }))
    console.log(key, at.length)
  } catch (e) { console.log(key, String(e).slice(0, 120)) }
}
