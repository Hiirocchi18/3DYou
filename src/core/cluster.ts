/** Groups colours by similarity. `features` holds three numbers per item. Returns the group of every item. */
export function cluster(features: ArrayLike<number>, count: number, k: number, rounds = 12): { groups: Uint8Array; centres: Float64Array } {
  const centres = new Float64Array(k * 3)
  const groups = new Uint8Array(count)
  const away = new Float64Array(count).fill(Infinity)
  if (!count) return { groups, centres }
  let next = 0
  for (let g = 0; g < k; g++) {
    // each new centre is the item that is worst explained so far; the first is the middle item
    if (g === 0) next = count >> 1
    for (let c = 0; c < 3; c++) centres[g * 3 + c] = features[next * 3 + c]
    let far = -1
    for (let i = 0; i < count; i++) {
      let d = 0
      for (let c = 0; c < 3; c++) d += (features[i * 3 + c] - centres[g * 3 + c]) ** 2
      away[i] = Math.min(away[i], d)
      if (away[i] > far) [far, next] = [away[i], i]
    }
  }
  const sum = new Float64Array(k * 4)
  for (let round = 0; round < rounds; round++) {
    sum.fill(0)
    for (let i = 0; i < count; i++) {
      let best = Infinity
      for (let g = 0; g < k; g++) {
        let d = 0
        for (let c = 0; c < 3; c++) d += (features[i * 3 + c] - centres[g * 3 + c]) ** 2
        if (d < best) [best, groups[i]] = [d, g]
      }
      const o = groups[i] * 4
      for (let c = 0; c < 3; c++) sum[o + c] += features[i * 3 + c]
      sum[o + 3]++
    }
    for (let g = 0; g < k; g++) if (sum[g * 4 + 3]) for (let c = 0; c < 3; c++) centres[g * 3 + c] = sum[g * 4 + c] / sum[g * 4 + 3]
  }
  return { groups, centres }
}
