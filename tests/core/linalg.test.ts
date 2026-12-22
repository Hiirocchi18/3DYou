import { describe, expect, it } from 'vitest'
import { alignPoints, applySimilarity, levenbergMarquardt, solveBoxed, solveSPD } from '@/core/linalg'

describe('solveSPD', () => {
  it('solves a known system', () => {
    const x = solveSPD(Float64Array.of(4, 1, 1, 3), Float64Array.of(1, 2))
    expect(x?.[0]).toBeCloseTo(1 / 11, 10)
    expect(x?.[1]).toBeCloseTo(7 / 11, 10)
  })
  it('rejects an indefinite matrix', () => {
    expect(solveSPD(Float64Array.of(1, 2, 2, 1), Float64Array.of(1, 1))).toBeNull()
  })
})

describe('solveBoxed', () => {
  const a = Float64Array.of(1, 0, 0, 1, 1, 1)
  const free = { lower: Float64Array.of(-9, -9), upper: Float64Array.of(9, 9), ridge: Float64Array.of(0, 0) }
  it('matches unconstrained least squares', () => {
    const x = solveBoxed({ a, b: Float64Array.of(1, 2, 3), rows: 3, cols: 2, ...free })
    expect(x[0]).toBeCloseTo(1, 6)
    expect(x[1]).toBeCloseTo(2, 6)
  })
  it('re-optimises the other variables when one hits its limit', () => {
    const x = solveBoxed({ a, b: Float64Array.of(1, 2, 3), rows: 3, cols: 2, ...free, upper: Float64Array.of(9, 1) })
    expect(x[1]).toBe(1)
    expect(x[0]).toBeCloseTo(1.5, 6)
  })
  it('pulls unobserved variables to their prior', () => {
    const x = solveBoxed({ a: Float64Array.of(1, 0), b: Float64Array.of(2), rows: 1, cols: 2, ...free, ridge: Float64Array.of(0, 1), prior: Float64Array.of(0, 0.4) })
    expect(x[0]).toBeCloseTo(2, 6)
    expect(x[1]).toBeCloseTo(0.4, 6)
  })
})

describe('levenbergMarquardt', () => {
  it('fits an exponential', () => {
    const t = Array.from({ length: 20 }, (_, i) => i / 5)
    const y = t.map((v) => 2.5 * Math.exp(-0.7 * v) + 0.3)
    const fit = levenbergMarquardt((x, out) => t.forEach((v, i) => (out[i] = x[0] * Math.exp(x[1] * v) + x[2] - y[i])), [1, -0.1, 0], t.length)
    expect(fit.x[0]).toBeCloseTo(2.5, 3)
    expect(fit.x[1]).toBeCloseTo(-0.7, 3)
    expect(fit.x[2]).toBeCloseTo(0.3, 3)
    expect(fit.cost).toBeLessThan(1e-8)
  })
  it('respects limits', () => {
    const fit = levenbergMarquardt((x, out) => (out[0] = x[0] - 5), [0], 1, { upper: [2] })
    expect(fit.x[0]).toBe(2)
  })
})

describe('alignPoints', () => {
  const source = Float32Array.of(0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3, 1, 1, 1)
  it('recovers rotation, scale and translation', () => {
    const c = Math.cos(0.6)
    const s = Math.sin(0.6)
    const truth = { rotation: Float64Array.of(c, -s, 0, s, c, 0, 0, 0, 1), scale: 1.7, translation: [0.3, -2, 4] as [number, number, number] }
    const target = applySimilarity(truth, source)
    const found = alignPoints(source, target)
    expect(found.scale).toBeCloseTo(1.7, 5)
    found.rotation.forEach((v, i) => expect(v).toBeCloseTo(truth.rotation[i], 5))
    found.translation.forEach((v, i) => expect(v).toBeCloseTo(truth.translation[i], 5))
  })
  it('never returns a reflection', () => {
    const mirrored = source.map((v, i) => (i % 3 === 0 ? -v : v))
    const r = alignPoints(source, mirrored).rotation
    const det = r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6])
    expect(det).toBeCloseTo(1, 6)
  })
})
