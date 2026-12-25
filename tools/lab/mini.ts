import { readFileSync, readdirSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
export const minis = () => readdirSync(`${S}/lab/${process.env.MINI ?? 'mini'}`).map((f) => f.slice(0, 3)).sort()
/** A view with only the pixels that were kept. */
export function mini(key: string) {
  const { size, at, rgb, n, m, c } = deserialize(readFileSync(`${S}/lab/${process.env.MINI ?? 'mini'}/${key}.bin`)) as any
  const plane = () => ({ width: size, height: size, data: new Float32Array(size * size) })
  const view = { size, image: { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) }, matte: plane(), normals: { width: size, height: size, data: new Float32Array(size * size * 3) }, classes: { bodySkin: plane(), faceSkin: plane(), clothes: plane(), hair: plane() } }
  at.forEach((i: number, k: number) => {
    for (let j = 0; j < 3; j++) { view.image.data[i * 4 + j] = rgb[k * 3 + j]; view.normals.data[i * 3 + j] = n[k * 3 + j] }
    view.image.data[i * 4 + 3] = 255; view.matte.data[i] = m[k]
    ;['bodySkin', 'faceSkin', 'clothes', 'hair'].forEach((name, j) => ((view.classes as any)[name].data[i] = c[k * 4 + j]))
  })
  return view as any
}
