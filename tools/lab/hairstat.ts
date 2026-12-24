/** hairstat.ts packs...: how long and how low the hair of finished scans is. */
import { readFileSync } from 'node:fs'
import { unpackScan } from '@/project/scan'
for (const file of process.argv.slice(2)) {
  const scan: any = await unpackScan(new Uint8Array(readFileSync(file)))
  const hair = scan.hair?.positions ? scan.hair : scan.hair?.strands
  if (!hair) { console.log(file, 'no hair', Object.keys(scan).join(' ')); continue }
  const { positions, points, count } = hair, ys: number[] = [], lengths: number[] = []
  for (let s = 0; s < count; s += 7) {
    let length = 0
    for (let i = 0; i < points; i++) { const p = (s * points + i) * 3; ys.push(positions[p + 1]); if (i) length += Math.hypot(positions[p] - positions[p - 3], positions[p + 1] - positions[p - 2], positions[p + 2] - positions[p - 1]) }
    lengths.push(length)
  }
  const q = (list: number[], at: number) => list.sort((a, b) => a - b)[Math.floor(at * (list.length - 1))].toFixed(3)
  console.log(file.split('/').pop(), 'kind', scan.hair.kind, count, 'x', points, 'height', [0, 0.05, 0.25, 0.5, 1].map((a) => q(ys, a)).join(' '), 'length', [0.05, 0.25, 0.5, 0.75, 0.95, 1].map((a) => q(lengths, a)).join(' '))
}
