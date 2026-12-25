/** imagined.ts: hands that the pose network sees but the hand network does not: how much skin, cloth and other things are where they should be, and how plain the colours are there */
import { readFileSync, readdirSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
import { byteToLinear, linearToLab } from '@/core/image'
for (const f of readdirSync(`${S}/lab/arms`).sort()) {
  const r = deserialize(readFileSync(`${S}/lab/arms/${f}`)) as any, len = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  const mid = (a: number, c: 'x' | 'y') => (r.pose[a][c] + r.pose[a + 1][c]) / 2, wm = (a: number) => [0, 1, 2].map((k) => (r.pose[a].world[k] + r.pose[a + 1].world[k]) / 2)
  const ppm = Math.hypot(mid(11, 'x') - mid(23, 'x'), mid(11, 'y') - mid(23, 'y')) / Math.max(0.2, len(wm(11), wm(23)))
  const { crop, size, classes, image } = r.body, scale = size / (2 * crop.half)
  for (const side of ['l', 'r'] as const) {
    const k = side === 'l' ? 0 : 1, marks = [15, 17, 19, 21].map((i) => r.pose[i + k]), wrist = marks[0], elbow = r.pose[13 + k]
    if (r.hands[side] || wrist.visibility < 0.3) continue
    const x = marks.reduce((s, p) => s + p.x, 0) / 4, y = marks.reduce((s, p) => s + p.y, 0) / 4, u = (x - crop.cx + crop.half) * scale, v = (y - crop.cy + crop.half) * scale, R = Math.max(2, 0.05 * ppm * scale)
    const sum: any = { bodySkin: 0, clothes: 0, other: 0, background: 0, faceSkin: 0, hair: 0 }; let n = 0; const lab: number[][] = []
    for (let j = Math.ceil(v - R); j <= v + R; j++) for (let i = Math.ceil(u - R); i <= u + R; i++) { if ((i - u) ** 2 + (j - v) ** 2 > R * R) continue; n++; if (i < 0 || j < 0 || i >= size || j >= size) continue; const o = j * size + i; for (const c in sum) sum[c] += classes[c].data[o]
      if (image) lab.push(linearToLab(...([0, 1, 2].map((c) => byteToLinear(image.data[o * 4 + c])) as [number, number, number]))) }
    const spread = [0, 1, 2].map((c) => { const l = lab.map((p) => p[c]).sort((a, b) => a - b); return l.length ? (l[Math.floor(l.length * 0.9)] - l[Math.floor(l.length * 0.1)]).toFixed(0) : '-' })
    const inside = x > 0 && y > 0 && x < (r.photo?.width ?? r.width ?? 1e9) && y < (r.photo?.height ?? r.height ?? 1e9)
    console.log(f.slice(0, 3), side, 'elbow', elbow.visibility.toFixed(2), 'wrist', wrist.visibility.toFixed(2), inside ? 'in ' : 'OUT', Object.entries(sum).map(([c, s]: any) => `${c} ${(s / n).toFixed(2)}`).join(' '), 'Lab spread', spread.join(' '))
  }
}
