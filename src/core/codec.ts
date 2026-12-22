/**
 * Prepares integer arrays for gzip: neighbouring values are subtracted, signs move to the lowest bit, and
 * the three bytes of each value are stored apart. Smooth data such as morph targets shrinks to about a third of what
 * gzip reaches on its own.
 */

/** `stride` interleaved channels (3 for xyz) are coded separately. Differences must fit 24 bits. */
export function packInts(values: ArrayLike<number>, stride = 1): Uint8Array<ArrayBuffer> {
  const n = values.length
  const count = n / stride
  if (!Number.isInteger(count)) throw new Error('Length is not a multiple of the stride')
  const out = new Uint8Array(n * 3)
  for (let c = 0; c < stride; c++) {
    let last = 0
    for (let i = 0; i < count; i++) {
      const value = values[i * stride + c]
      const d = value - last
      if (Math.abs(d) > 0x7fffff || !Number.isInteger(d)) throw new Error(`Value ${value} at ${i} does not fit`)
      last = value
      const z = (d << 1) ^ (d >> 31)
      const at = c * count + i
      out[at] = z & 255
      out[n + at] = (z >> 8) & 255
      out[2 * n + at] = (z >> 16) & 255
    }
  }
  return out
}

/** Reverses packInts and multiplies by a scale. */
export function unpackInts(bytes: Uint8Array, stride = 1, scale = 1): Float32Array<ArrayBuffer> {
  const n = bytes.length / 3
  const count = n / stride
  const out = new Float32Array(n)
  for (let c = 0; c < stride; c++) {
    let last = 0
    for (let i = 0; i < count; i++) {
      const at = c * count + i
      const z = bytes[at] | (bytes[n + at] << 8) | (bytes[2 * n + at] << 16)
      last += (z >>> 1) ^ -(z & 1)
      out[i * stride + c] = last * scale
    }
  }
  return out
}
