import { describe, expect, it } from 'vitest'
import { BufferAttribute, BufferGeometry, Group, Mesh } from 'three/webgpu'
import { uncover } from '@/studio/uncover'

describe('skin that comes out from under clothes', () => {
  const avatar = () => {
    const geometry = new BufferGeometry()
    geometry.setAttribute('reach', new BufferAttribute(new Float32Array([0, 0.05, 0.9, 1]), 2))
    const skin = new Mesh(geometry)
    skin.name = 'Skin'
    return { root: new Group().add(skin), reach: geometry.attributes.reach }
  }
  it('is not black until the shade is worked out again', () => {
    const { root, reach } = avatar()
    expect(uncover(root, [{ id: 'coat' }, { id: 'jeans' }], [{ id: 'jeans' }])).toBe(true)
    expect(Math.min(...reach.array)).toBeGreaterThan(0.6)
    expect(reach.array[2]).toBeCloseTo(0.9)
  })
  it('stays as it is when something is only put on or dyed', () => {
    const { root, reach } = avatar()
    expect(uncover(root, [{ id: 'jeans' }], [{ id: 'jeans' }, { id: 'coat' }])).toBe(false)
    expect(reach.array[0]).toBe(0)
  })
})
