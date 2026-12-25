import { expect, it } from 'vitest'
import { hairToKeep } from '@/studio/hairMesh'
import { strands } from '../project/setup'

it('removed hair comes back when undo puts it on the head again', () => {
  const hair = { 'mesh:a': strands(), 'mesh:b': strands() }
  const removed = new Set(['mesh:a', 'mesh:b'])
  expect(Object.keys(hairToKeep(hair, 'none', new Set()))).toEqual(['mesh:a', 'mesh:b'])
  expect(Object.keys(hairToKeep(hair, 'none', removed))).toEqual([])
  expect(hairToKeep(hair, 'mesh:b', removed)).toEqual({ 'mesh:b': hair['mesh:b'] })
})
