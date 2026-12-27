import { describe, expect, it } from 'vitest'
import { Color, type Node, type Texture } from 'three/webgpu'
import { float, vec3 } from 'three/tsl'
import type { HeadPackData } from '@/render/headPack'
import { createLightUniforms } from '@/render/lightUniforms'
import { SkinMaterial } from '@/render/SkinMaterial'
import { plainTexture } from '@/render/textures'

type Any = Node & Record<string, unknown>

/** What a formula of the material comes to, as plain numbers. Every texture has one value. */
function valueOf(node: Any, seen = new Map<unknown, number[]>()): number[] {
  const known = seen.get(node)
  if (known) return known
  const of = (n: unknown) => valueOf(n as Any, seen)
  const each = (lists: number[][], f: (...v: number[]) => number) => Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) => f(...lists.map((l) => l[l.length === 1 ? 0 : i])))
  const work = (): number[] => {
    if (node.isTextureNode) {
      const { data } = (node.value as Texture).image as { data: ArrayLike<number> }
      return Array.from({ length: 4 }, (_, c) => data[c] / 255)
    }
    if (node.isUniformNode || node.isConstNode) {
      const v = node.value as number | { toArray(): number[] }
      return typeof v === 'number' || typeof v === 'boolean' ? [Number(v)] : v.toArray()
    }
    if (node.type === 'SplitNode') {
      const from = of(node.node)
      return [...(node.components as string)].map((c) => from['xyzwrgba'.indexOf(c) % 4] ?? from[0])
    }
    if (node.type === 'JoinNode') return (node.nodes as unknown[]).flatMap(of)
    if (node.type === 'ConvertNode' || node.type === 'VarNode') {
      const from = of(node.node)
      return node.convertTo === 'vec3' && from.length === 1 ? [from[0], from[0], from[0]] : from
    }
    if (node.type === 'ConditionalNode') return of(of(node.condNode)[0] ? node.ifNode : node.elseNode)
    if (node.type === 'AttributeNode' || node.type === 'UVNode') return [0.5, 0.5]
    if (node.type === 'OperatorNode') {
      const f = { '+': (a: number, b: number) => a + b, '-': (a: number, b: number) => a - b, '*': (a: number, b: number) => a * b, '/': (a: number, b: number) => a / b, '>': (a: number, b: number) => Number(a > b), '<': (a: number, b: number) => Number(a < b), '&&': (a: number, b: number) => a && b }[node.op as string]
      if (f) return each([of(node.aNode), of(node.bNode)], f)
    }
    if (node.type === 'MathNode') {
      const v = [node.aNode, node.bNode, node.cNode].filter(Boolean).map(of)
      if (node.method === 'dot') return [v[0].reduce((sum, x, i) => sum + x * v[1][i], 0)]
      const clamped = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x))
      const f = { min: Math.min, max: Math.max, clamp: clamped, mix: (a: number, b: number, t: number) => a + (b - a) * t, smoothstep: (a: number, b: number, x: number) => ((t) => t * t * (3 - 2 * t))(clamped((x - a) / (b - a), 0, 1)) }[node.method as string]
      if (f) return each(v, f as (...n: number[]) => number)
    }
    throw new Error(`No rule for ${node.type} ${String(node.op ?? node.method ?? '')}`)
  }
  const out = work()
  seen.set(node, out)
  return out
}

/** How strongly the skin mirrors the lamps of the studio where the map has this colour and this alpha. */
function gloss(level: number, alpha: number, otherHair = false): number {
  const nothing = () => plainTexture(0, 0, 0)
  // in the middle of the face, where nobody wears make-up
  const marks = [plainTexture(120, 255, 255), nothing(), nothing()] as [Texture, Texture, Texture]
  for (const t of marks.slice(1)) (t.image as { data: Uint8Array }).data[3] = 0
  const head = { faceRect: [0, 0, 1, 1], uvScale: { head: 0.3, body: 1 } } as unknown as HeadPackData
  const material = new SkinMaterial({ masks: marks, relief: plainTexture(128, 128, 128), head }, createLightUniforms(), float(1), vec3(1) as unknown as Node<'color'>)
  const color = plainTexture(level, level, level)
  ;(color.image as { data: Uint8Array }).data[3] = alpha
  material.setMaps({ color, normal: plainTexture(128, 128, 255), extra: plainTexture(0, 0, 128) }, { light: new Float32Array(27).fill(1), tone: [0.5, 0.5, 0.5], hairline: true })
  material.setScalp(new Color(0.02, 0.02, 0.02), 0, !otherHair)
  return valueOf(material.specularIntensityNode as unknown as Any)[0]
}

describe('gloss of the skin', () => {
  it('does not lie on the hair that the photo has left on it', () => {
    const bare = gloss(130, 255)
    expect(bare).toBeGreaterThan(0.5)
    // behind the hairline, where the skin map shows the photo's hair, and below dense hair
    expect(gloss(130, 128)).toBeLessThan(bare * 0.25)
    expect(gloss(130, 0)).toBeLessThan(bare * 0.25)
    // less and less of it where the hair begins
    const half = gloss(130, 192)
    expect(half).toBeLessThan(bare * 0.8)
    expect(half).toBeGreaterThan(bare * 0.3)
  })

  it('does not make brows and beards grey', () => {
    expect(gloss(20, 255)).toBeLessThan(gloss(130, 255) * 0.25)
    expect(gloss(100, 255)).toBeCloseTo(gloss(130, 255), 5)
  })

  it('comes back when that hair is gone', () => {
    expect(gloss(130, 100, true)).toBeCloseTo(gloss(130, 255), 5)
  })
})
